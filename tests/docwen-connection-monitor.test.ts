import { describe, expect, it, vi } from "vitest";

import { DocWenConnectionMonitor } from "../src/docwen/connection-monitor";
import type { HealthReport } from "../src/docwen/client";
import { LocalCliError } from "../src/docwen/errors";

describe("DocWen connection monitor", () => {
  it("records the verified product version and connection source", async () => {
    const monitor = new DocWenConnectionMonitor(
      () => "automatic",
      vi.fn().mockResolvedValue({ allOk: true, productVersion: "0.10.2", checks: [] }),
    );

    await monitor.check();

    expect(monitor.getStatus()).toEqual({
      state: "connected",
      mode: "automatic",
      productVersion: "0.10.2",
    });
  });

  it("keeps typed setup and health failures for the settings UI", async () => {
    const aliasMissing = new DocWenConnectionMonitor(
      () => "automatic",
      vi.fn().mockRejectedValue(new LocalCliError("cli_alias_not_found", "missing")),
    );
    await expect(aliasMissing.check()).rejects.toMatchObject({ code: "cli_alias_not_found" });
    expect(aliasMissing.getStatus()).toMatchObject({ state: "error", code: "cli_alias_not_found" });

    const unhealthy = new DocWenConnectionMonitor(
      () => "manual",
      vi.fn().mockResolvedValue({ allOk: false, productVersion: "0.10.0", checks: [] }),
    );
    await expect(unhealthy.check()).rejects.toMatchObject({ code: "cli_health_failed" });
    expect(unhealthy.getStatus()).toMatchObject({ state: "error", mode: "manual" });
  });

  it("retains bounded compatibility evidence for the settings row", async () => {
    const details = {
      incompatibility: "machine_protocol",
      sentProtocol: { name: "docwen.machine", major: 1, minor: 0 },
      supported_protocol: { name: "docwen.machine", major: 2, minor: 0 },
    };
    const monitor = new DocWenConnectionMonitor(
      () => "manual",
      vi.fn().mockRejectedValue(new LocalCliError(
        "cli_incompatible_version",
        "incompatible",
        details,
      )),
    );

    await expect(monitor.check()).rejects.toMatchObject({ code: "cli_incompatible_version" });
    expect(monitor.getStatus()).toEqual({
      state: "error",
      mode: "manual",
      code: "cli_incompatible_version",
      details,
    });
  });

  it("invalidates an in-flight result when the connection setting changes", async () => {
    let release!: (value: { allOk: true; productVersion: string; checks: [] }) => void;
    let requestSignal: AbortSignal | undefined;
    const monitor = new DocWenConnectionMonitor(
      () => "automatic",
      (signal) => {
        requestSignal = signal;
        return new Promise((resolve) => { release = resolve; });
      },
    );
    const pending = monitor.check();
    monitor.reset();
    expect(requestSignal?.aborted).toBe(true);
    release({ allOk: true, productVersion: "0.10.0", checks: [] });
    await expect(pending).rejects.toMatchObject({ code: "cli_cancelled" });

    expect(monitor.getStatus()).toEqual({ state: "unchecked" });
  });

  it("de-duplicates concurrent checks", async () => {
    let release!: (value: HealthReport) => void;
    const checkHealth = vi.fn(() => new Promise<HealthReport>((resolve) => { release = resolve; }));
    const monitor = new DocWenConnectionMonitor(() => "automatic", checkHealth);

    const first = monitor.check();
    const second = monitor.check();

    expect(second).toBe(first);
    expect(checkHealth).toHaveBeenCalledOnce();
    release({ allOk: true, productVersion: "0.10.0", checks: [] });
    await expect(first).resolves.toMatchObject({ productVersion: "0.10.0" });
  });

  it("retries after a failed check and replaces the error state", async () => {
    const checkHealth = vi.fn()
      .mockRejectedValueOnce(new LocalCliError("cli_alias_not_found", "missing"))
      .mockResolvedValueOnce({ allOk: true, productVersion: "0.10.3", checks: [] });
    const monitor = new DocWenConnectionMonitor(() => "automatic", checkHealth);

    await expect(monitor.check()).rejects.toMatchObject({ code: "cli_alias_not_found" });
    expect(monitor.getStatus()).toMatchObject({ state: "error" });
    await expect(monitor.check()).resolves.toMatchObject({ productVersion: "0.10.3" });
    expect(monitor.getStatus()).toEqual({
      state: "connected",
      mode: "automatic",
      productVersion: "0.10.3",
    });
  });

  it("cancels an active check during disposal without retaining an error", async () => {
    let requestSignal: AbortSignal | undefined;
    const monitor = new DocWenConnectionMonitor(
      () => "automatic",
      (signal) => {
        requestSignal = signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new LocalCliError("cli_cancelled", "cancelled")));
        });
      },
    );

    const pending = monitor.check();
    monitor.dispose();

    expect(requestSignal?.aborted).toBe(true);
    await expect(pending).rejects.toMatchObject({ code: "cli_cancelled" });
    expect(monitor.getStatus()).toEqual({ state: "unchecked" });
  });

  it("remembers a completed unconfirmed cleanup across resets and newer successful checks", async () => {
    const failure = new LocalCliError("cli_cleanup_failed", "Previous status process did not close.");
    const checkHealth = vi.fn().mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ allOk: true, productVersion: "0.24.1", checks: [] });
    const monitor = new DocWenConnectionMonitor(() => "manual", checkHealth);

    await expect(monitor.check()).rejects.toBe(failure);
    monitor.reset();
    await monitor.check();
    expect(monitor.getStatus()).toMatchObject({ state: "connected" });
    await expect(monitor.shutdown()).resolves.toBe(false);
    expect(checkHealth).toHaveBeenCalledTimes(2);
  });

  it("does not let an old completion clear a replacement check", async () => {
    const releases: Array<(value: { allOk: true; productVersion: string; checks: [] }) => void> = [];
    const checkHealth = vi.fn(() => new Promise<{ allOk: true; productVersion: string; checks: [] }>(
      (resolve) => releases.push(resolve),
    ));
    const monitor = new DocWenConnectionMonitor(() => "automatic", checkHealth);

    const old = monitor.check();
    monitor.reset();
    const replacement = monitor.check();
    releases[0]?.({ allOk: true, productVersion: "0.10.1", checks: [] });
    await expect(old).rejects.toMatchObject({ code: "cli_cancelled" });
    const sharedReplacement = monitor.check();

    expect(sharedReplacement).toBe(replacement);
    expect(checkHealth).toHaveBeenCalledTimes(2);
    releases[1]?.({ allOk: true, productVersion: "0.10.2", checks: [] });
    await expect(replacement).resolves.toMatchObject({ productVersion: "0.10.2" });
  });

  it.each([
    ["cli_cancelled", {}, true],
    ["cli_cleanup_failed", {}, false],
    ["cli_cleanup_failed", { cleanupState: "confirmed" }, true],
  ] as const)("waits at quit for active and superseded checks (%s, %j)", async (code, details, expected) => {
    const requests: { signal?: AbortSignal; close: (error: LocalCliError) => void }[] = [];
    const monitor = new DocWenConnectionMonitor(
      () => "automatic",
      (signal) => new Promise((_resolve, reject) => { requests.push({ signal, close: reject }); }),
    );
    const previous = monitor.check().catch((error: unknown) => error);
    monitor.reset();
    const active = monitor.check().catch((error: unknown) => error);

    const shutdown = monitor.shutdown();
    expect(shutdown).not.toBeNull();
    const finished = vi.fn();
    void shutdown?.then(finished);
    expect(requests.map(({ signal }) => signal?.aborted)).toEqual([true, true]);
    requests[1]!.close(new LocalCliError("cli_cancelled", "Active check closed"));
    await active;
    expect(finished).not.toHaveBeenCalled();

    requests[0]!.close(new LocalCliError(code, "Superseded check finished", details));
    await previous;
    await expect(shutdown).resolves.toBe(expected);
    await expect(monitor.check()).rejects.toMatchObject({ code: "cli_cancelled" });
  });
});
