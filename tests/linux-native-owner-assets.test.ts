import { EventEmitter } from "node:events";
import { Duplex, PassThrough } from "node:stream";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const effects = vi.hoisted(() => ({ image: vi.fn(), spawn: vi.fn(), readChildren: vi.fn() }));
vi.mock("node:fs", async (original) => ({
  ...await original<typeof import("node:fs")>(),
  mkdtempSync: effects.image,
  openSync: () => 10, closeSync: vi.fn(), writeFileSync: vi.fn(), unlinkSync: vi.fn(), rmdirSync: vi.fn(),
  readFileSync: effects.readChildren,
}));
vi.mock("node:child_process", () => ({ spawn: effects.spawn }));

import { linuxOwnerPayload } from "../src/docwen/linux-native-owner";
import { MachineOwner } from "../src/docwen/machine-owner";
import { DocWenMachineClient } from "../src/docwen/machine-client";

const host = {
  platform: Object.getOwnPropertyDescriptor(process, "platform")!,
  arch: Object.getOwnPropertyDescriptor(process, "arch")!,
};
afterEach(() => {
  Object.defineProperty(process, "platform", host.platform);
  Object.defineProperty(process, "arch", host.arch);
  vi.clearAllMocks();
});

describe("architecture-bound Linux Machine assets", () => {
  it.each([
    ["x64", 62, 81352, "c393a16413522e530da56a4ef3feebd006388401ec8c9b4d739c565474bc7b86"],
    ["arm64", 183, 158416, "493d8a957616ab5b459e7f64f05446878a00cae85b96e22e08f9d8f5412cee3a"],
  ] as const)("selects the exact %s static native payload", (arch, machine, size, sha256) => {
    const payload = linuxOwnerPayload(arch);
    expect(payload.length).toBe(size);
    expect(payload.subarray(0, 6).toString("hex")).toBe("7f454c460201");
    expect(payload.readUInt16LE(18)).toBe(machine);
    expect(createHash("sha256").update(payload).digest("hex")).toBe(sha256);
  });

  it.each([["x64", "ENOENT"], ["arm64", "EACCES"]])(
    "rejects Linux %s without readable procfs task children before any spawn",
    async (arch, code) => {
      Object.defineProperty(process, "platform", { value: "linux", configurable: true });
      Object.defineProperty(process, "arch", { value: arch, configurable: true });
      effects.readChildren.mockImplementationOnce(() => { throw Object.assign(new Error(), { code }); });
      const client = new DocWenMachineClient(() => "/unused/DocWenCLI", () => "en_US");
      try {
        await expect(client.query("health/check", {})).rejects.toMatchObject({
          code: "cli_platform_unsupported", details: { arch, requirement: "procfs_task_children", systemCode: code },
        });
        expect(effects.readChildren).toHaveBeenCalledWith(`/proc/self/task/${process.pid}/children`);
        expect(effects.image).not.toHaveBeenCalled();
        expect(effects.spawn).not.toHaveBeenCalled();
      } finally {
        await client.dispose();
      }
    },
  );

  it.each(["arm", "ia32", "s390x", "riscv64", "__proto__", "constructor"])(
    "rejects Linux %s through the actual client before image writes or business spawn",
    async (arch) => {
      Object.defineProperty(process, "platform", { value: "linux", configurable: true });
      Object.defineProperty(process, "arch", { value: arch, configurable: true });
      const client = new DocWenMachineClient(() => "/unused/DocWenCLI", () => "en_US");
      try {
        await expect(client.query("health/check", {})).rejects.toMatchObject({
          code: "cli_platform_unsupported", details: { platform: "linux", arch },
        });
        expect(effects.image).not.toHaveBeenCalled();
        expect(effects.spawn).not.toHaveBeenCalled();
      } finally {
        await client.dispose();
      }
    },
  );
});

function gatedOwner() {
  Object.defineProperty(process, "platform", { value: "linux", configurable: true });
  Object.defineProperty(process, "arch", { value: "x64", configurable: true });
  effects.image.mockReturnValueOnce("/tmp/fake-image");
  const sent: string[] = [];
  const control = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) { sent.push(chunk.toString()); callback(); },
  });
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), stdio: [null, null, null, control], pid: 100,
  });
  effects.spawn.mockReturnValueOnce(child);
  const controller = new AbortController();
  const owner = MachineOwner.create("/fake/DocWenCLI", () => {}, controller.signal);
  return { sent, owner, control, child, controller };
}

describe("Linux owner startup gate", () => {
  it("waits for a full startup record before announcing readiness", async () => {
    const { owner, control, child, sent } = gatedOwner();
    const ready = vi.fn();
    void owner.ready.then(ready);
    control.emit("data", Buffer.from("DWO1 REA"));
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    control.emit("data", Buffer.from("DY 0\n"));
    await owner.ready;
    expect(sent).toEqual(["A"]);
    control.emit("data", Buffer.from("DWO1 DONE 0\n"));
    child.emit("close", 0, null);
    await expect(owner.confirmStopped(new AbortController().signal)).resolves.toBe(true);
  });

  it("withholds START when cancellation precedes READY and still requires both exit facts", async () => {
    const { owner, control, child, sent, controller } = gatedOwner();
    controller.abort();
    control.emit("data", Buffer.from("DWO1 READY 0\nDWO1 DONE 125\n"));
    await expect(owner.ready).rejects.toMatchObject({ code: "cli_spawn_failed" });
    expect(sent).toEqual([]);
    const stopped = vi.fn();
    const confirmation = owner.confirmStopped(new AbortController().signal).then(stopped);
    await Promise.resolve();
    expect(stopped).not.toHaveBeenCalled();
    child.emit("close", 125, null);
    await confirmation;
    expect(stopped).toHaveBeenCalledWith(true);
  });

  it.each([["", "missing_done"], ["DWO1 UNCONFIRMED 4\n", "unconfirmed_4"], ["private data\n", "invalid_status"]])(
    "rejects missing and failed cleanup evidence with only a safe status (%s)", async (terminal, ownerStatus) => {
      const { owner, control, child, controller } = gatedOwner();
      controller.abort();
      control.emit("data", Buffer.from("DWO1 READY 0\n" + terminal));
      child.emit("close", 125, null);
      await expect(owner.confirmStopped(new AbortController().signal)).rejects.toThrow();
      expect(owner.cleanupFailure(new Error()).details).toEqual({
        ownerStatus, ownershipState: "linux_supervisor", cleanupState: "unconfirmed",
      });
    },
  );
});
