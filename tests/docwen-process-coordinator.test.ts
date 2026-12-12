import { describe, expect, it, vi } from "vitest";

import { DocWenProcessCoordinator } from "../src/docwen/process-coordinator";
import { FileUsers, retainOwner, retained } from "../src/docwen/machine-recovery";
import { LocalCliError } from "../src/docwen/errors";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("DocWen Store process coordination", () => {
  it("prioritizes waiting interactive requests without interrupting the current owner", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const closed = deferred();
    const events: string[] = [];
    const active = coordinator.run(() => closed.promise, [], 1000);
    const background = coordinator.run(async () => { events.push("background"); }, [], 1000);
    const first = coordinator.run(async () => { events.push("first"); }, [], 1000, true);
    const second = coordinator.run(async () => { events.push("second"); }, [], 1000, true);
    expect(events).toEqual([]);
    closed.resolve();
    await Promise.all([active, background, first, second]);
    expect(events).toEqual(["first", "second", "background"]);
  });
  it("rejects queued and future starts after unconfirmed process cleanup", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const failed = deferred();
    const error = new LocalCliError("cli_cleanup_failed", "Process exit is unconfirmed.", { cleanupState: "unconfirmed" });
    const active = coordinator.run(async () => { await failed.promise; throw error; }, [], 1000);
    const launch = vi.fn(async () => undefined);
    const queued = coordinator.run(launch, [], 1000);
    const queuedSecond = coordinator.run(launch, [], 1000);
    const results = Promise.allSettled([active, queued, queuedSecond]);
    failed.resolve();
    expect(await results).toEqual([
      { status: "rejected", reason: error },
      { status: "rejected", reason: error },
      { status: "rejected", reason: error },
    ]);
    await expect(coordinator.run(launch, [], 1000)).rejects.toMatchObject({ code: error.code, details: error.details });
    expect(launch).not.toHaveBeenCalled();
  });

  it("does not lend a recovery handle to queued launches, then reopens after original confirmation", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const stopped = deferred();
    const error = retainOwner(new LocalCliError("cli_cleanup_failed", "Unconfirmed."), stopped.promise.then(() => true), new FileUsers());
    const launch = vi.fn(async () => "recovered");
    const failed = coordinator.run(async () => { throw error; }, [], 1000);
    const queued = coordinator.run(launch, [], 1000).catch(value => value);
    await expect(failed).rejects.toBe(error);
    expect(retained(await queued)).toBe(false);
    expect(launch).not.toHaveBeenCalled();
    stopped.resolve();
    await new Promise(resolve => setImmediate(resolve));
    await expect(coordinator.run(launch, [], 1000)).resolves.toBe("recovered");
    expect(launch).toHaveBeenCalledOnce();
  });

  it("starts the next owner after a failed operation with confirmed process cleanup", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const closing = deferred();
    const error = new LocalCliError("cli_cleanup_failed", "Normal close failed, process exit confirmed.", { cleanupState: "confirmed" });
    const first = coordinator.run(async () => { await closing.promise; throw error; }, [], 1000);
    const launch = vi.fn(async () => "next owner");
    const next = coordinator.run(launch, [], 1000);
    const failed = expect(first).rejects.toBe(error);
    closing.resolve();
    await failed;
    await expect(next).resolves.toBe("next owner");
    expect(launch).toHaveBeenCalledOnce();
  });

  it("queues discovery and capability preload until GUI activation closes", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const closed = deferred();
    const events: string[] = [];
    const gui = coordinator.run(async () => { events.push("gui"); await closed.promise; events.push("closed"); }, [], 1000);
    const doctor = coordinator.run(async () => { events.push("doctor"); }, [], 1000);
    const preload = coordinator.run(async () => { events.push("preload"); }, [], 1000);
    await Promise.resolve();
    expect(events).toEqual(["gui"]);
    closed.resolve();
    await Promise.all([gui, doctor, preload]);
    expect(events).toEqual(["gui", "closed", "doctor", "preload"]);
  });

  it("removes an aborted queued startup without blocking the next caller", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const closed = deferred();
    const active = coordinator.run(() => closed.promise, [], 1000);
    const shutdown = new AbortController();
    const launch = vi.fn(async () => undefined);
    const pending = coordinator.run(launch, [shutdown.signal], 1000);
    const rejected = expect(pending).rejects.toMatchObject({ code: "cli_cancelled" });
    shutdown.abort();
    await rejected;
    closed.resolve();
    await active;
    await coordinator.run(async () => undefined, [], 1000);
    expect(launch).not.toHaveBeenCalled();
  });

  it("bounds a queued startup and releases the lane after operation failure", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const closed = deferred();
    const active = coordinator.run(() => closed.promise, [], 1000);
    const launch = vi.fn(async () => undefined);
    await expect(coordinator.run(launch, [], 10)).rejects.toMatchObject({ code: "cli_timeout" });
    closed.resolve();
    await active;
    await expect(coordinator.run(async () => { throw new Error("failure"); }, [], 1000)).rejects.toThrow("failure");
    await coordinator.run(async () => undefined, [], 1000);
    expect(launch).not.toHaveBeenCalled();
  });
});
