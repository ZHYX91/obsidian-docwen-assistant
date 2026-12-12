import { createHash } from "node:crypto";
import packageJson from "../package.json";
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodeMachineFrame, capability, methods, plan, validateArtifactBundle } from "./machine-fixtures";
import { parseJsonObject } from "@zhyx91/docwen-machine-client";
import { DocWenProcessCoordinator } from "../src/docwen/process-coordinator";

const { spawnMock, serverState } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  serverState: {
    cancelRequested: false,
    cancellationDelayMs: 0,
    corruptHash: false,
    floodHealth: false,
    holdHealth: false,
    holdCatalog: false,
    extraCapabilities: [] as JsonObject[],
    beforePlanReply: undefined as (() => void) | undefined,
    needsConfirmation: false,
    holdTask: false,
    ignoreCancellation: false,
    serverName: "DocWen",
    serverVersion: "0.23.0",
    stderrOverflow: false,
    taskAccepted: false,
    bundleVersion: "0.23.0",
    artifactBundleSchema: "docwen.artifact_bundle.v3",
    protocolMajor: 2,
    protocolMinor: 0,
    rejectInitialize: false,
    initializeErrorData: null as JsonObject | null,
    requests: [] as JsonObject[],
    notificationFault: "",
    progressDelivery: "",
  },
}));

vi.mock("../src/docwen/linux-native-owner", () => ({
  linuxOwnerErrorDetails: () => undefined,
  spawnLinuxOwnedMachine: (binary: string, options: Record<string, unknown>) => {
    const child = spawnMock(binary, ["serve", "--stdio"], { ...options, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    return { child, ownership: { kind: "linux-supervisor", ready: Promise.resolve(), stop: () => child.kill(),
      completion: new Promise<void>((resolve) => child.once("close", () => resolve())) } };
  },
}));

vi.mock("node:child_process", () => ({ spawn: spawnMock }));
vi.mock("node:timers", () => ({
  setTimeout: (callback: () => void, delay: number) => globalThis.setTimeout(callback, delay),
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(timer),
}));

import {
  ARTIFACT_BUNDLE_LIMITS,
  DocWenMachineClient,
  type MachineTaskRequest,
  type JsonObject,
} from "../src/docwen/machine-client";

const temporaryRoots: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), "docwen-machine-test-"));
  temporaryRoots.push(root);
  return root;
}

function artifact(artifactId: string, locator: string, bytes: Buffer, kind = "document"): JsonObject {
  return {
    artifact_id: artifactId,
    kind,
    locator,
    logical_path: locator,
    suggested_name: path.basename(locator),
    media_type: "text/markdown",
    size_bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

function bundle(
  artifacts: JsonObject[],
  entries: JsonObject[],
  relations: JsonObject[] = [],
): JsonObject {
  return {
    schema: "docwen.artifact_bundle.v3",
    bundle_id: "bundle.graph",
    task_id: "task.graph",
    producer: { name: "DocWen", product_version: "0.10.0", machine_protocol: "docwen.machine.v2" },
    layout_schema: "docwen.artifact_layout.v1",
    artifacts,
    entries,
    relations,
  };
}

function taskRequest(root: string, input: string, bytes: Buffer): MachineTaskRequest {
  return {
    capability_id: "transform.markdown.heading_numbering",
    inputs: [{
      input_id: "input.1",
      locator: { kind: "local_path", path: input },
      kind: "document",
      role: "source",
      logical_path: "note.md",
      media_type: "text/markdown",
      size_bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    }],
    output: { staging_root: { kind: "local_path", path: mkdtempSync(path.join(root, "service-")) }, staging_policy: "require_empty" },
    options: {},
  };
}

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  exitCode: number | null = null;
  signalCode: string | null = null;
  private taskPlan: JsonObject | null = null;

  constructor(closeDelayMs = 0, closeCode = 0, managedReady = true) {
    super();
    if (process.platform === "win32" && managedReady) queueMicrotask(() => this.stderr.write("DOCWEN_PROCESS_OWNER_READY:1\n"));
    this.stdin.on("data", (chunk: Buffer) => {
      this.handle(parseJsonObject(chunk.subarray(chunk.indexOf("\r\n\r\n") + 4)));
    });
    this.stdin.on("finish", () => {
      if (closeDelayMs > 0) setTimeout(() => this.emit("close", closeCode), closeDelayMs);
      else queueMicrotask(() => this.emit("close", closeCode));
    });
  }

  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === "close") {
      this.stderr.end();
      this.stdout.end();
      this.exitCode = typeof args[0] === "number" ? args[0] : null;
      super.emit("exit", this.exitCode, this.signalCode);
    }
    return super.emit(event, ...args);
  }

  kill(signal?: string): boolean {
    this.killed = true;
    this.signalCode = signal ?? "SIGTERM";
    queueMicrotask(() => this.emit("close", null));
    return true;
  }

  private handle(message: JsonObject): void {
    const id = message.id;
    serverState.requests.push(message);
    if (message.method === "initialize") {
      if (serverState.rejectInitialize) {
        queueMicrotask(() => this.stdout.write(encodeMachineFrame({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: "Invalid params",
            ...(serverState.initializeErrorData ? { data: serverState.initializeErrorData } : {}),
          },
        })));
        return;
      }
      this.reply(id, {
        protocol: { name: "docwen.machine", major: serverState.protocolMajor, minor: serverState.protocolMinor },
        server: { name: serverState.serverName, version: serverState.serverVersion },
        artifact_bundle_schema: serverState.artifactBundleSchema,
        methods,
        features: { progress: true, cancellation: true },
        max_concurrent_tasks: 1,
      });
      return;
    }
    if (message.method === "health/check") {
      if (serverState.stderrOverflow) {
        this.stderr.write(Buffer.alloc(256 * 1024 + 1, 0x78));
        return;
      }
      if (serverState.floodHealth) {
        for (let index = 0; index < 66; index += 1) {
          this.reply(10_000 + index, { noise: index });
        }
        return;
      }
      if (serverState.holdHealth) return;
      this.reply(id, { all_ok: true, checks: [{ id: "config", kind: "config", label: "Config", status: "ok", reason: null }] });
      return;
    }
    if (message.method === "capability/list" && serverState.holdCatalog) return;
    if (message.method === "capability/list") return this.reply(id, { capabilities: [capability, ...serverState.extraCapabilities] });
    if (message.method === "task/plan") {
      this.taskPlan = message.params as JsonObject;
      serverState.beforePlanReply?.();
      this.reply(id, {
        ...plan,
        requires_confirmation: serverState.needsConfirmation,
        capability_id: this.taskPlan.capability_id,
        effective_options: {},
        output_shape: { cardinality: "one", artifact_kinds: ["document"], relation_types: [], atomic_bundle: true },
        limitations: [],
      });
      return;
    }
    if (message.method === "task/execute") {
      if (serverState.notificationFault === "notification_before_acceptance") {
        this.notify("task/progress", { task_id: "task.1", sequence: 1, phase: "conversion", completed: 0, total: 100, unit: "percent" });
      }
      this.reply(id, { task_id: "task.1", state: "accepted" });
      serverState.taskAccepted = true;
      if (serverState.holdTask) return;
      const output = ((this.taskPlan!.output as JsonObject).staging_root as JsonObject).path as string;
      const artifactPath = path.join(output, "output.md");
      const bytes = Buffer.from("# output\n", "utf8");
      writeFileSync(artifactPath, bytes);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      queueMicrotask(() => this.notify("task/completed", {
        task_id: "task.1",
        bundle: {
          schema: "docwen.artifact_bundle.v3",
          bundle_id: "bundle.1",
          task_id: "task.1",
          producer: {
            name: "DocWen",
            product_version: serverState.bundleVersion,
            machine_protocol: "docwen.machine.v2",
          },
          layout_schema: "docwen.artifact_layout.v1",
          artifacts: [{
            artifact_id: "artifact.1",
            kind: "document",
            locator: "output.md",
            logical_path: "output.md",
            suggested_name: "output.md",
            media_type: "text/markdown",
            size_bytes: bytes.length,
            sha256: serverState.corruptHash ? "0".repeat(64) : sha256,
          }],
          entries: [{ artifact_id: "artifact.1", role: "primary", ordinal: 0, preferred: true }],
          relations: [],
        },
        diagnostics: [],
        metrics: { duration_ms: 1, input_bytes: 1, output_bytes: bytes.length },
        sequence: 1,
      }));
      return;
    }
    if (message.method === "task/cancel") {
      serverState.cancelRequested = true;
      if (!serverState.ignoreCancellation) {
        this.reply(id, { task_id: "task.1", state: "cancellation_requested" });
        const notifyCancelled = () => this.notify("task/cancelled", { task_id: "task.1", sequence: 1, reason: "cancelled", diagnostics: [] });
        if (serverState.cancellationDelayMs > 0) setTimeout(notifyCancelled, serverState.cancellationDelayMs);
        else queueMicrotask(notifyCancelled);
      }
    }
  }

  private reply(id: unknown, result: JsonObject): void {
    queueMicrotask(() => this.stdout.write(encodeMachineFrame({ jsonrpc: "2.0", id, result })));
  }

  private notify(method: string, params: JsonObject): void {
    const fault = serverState.notificationFault;
    const completed = method === "task/completed";
    if (completed && fault === "unknown_response") this.stdout.write(encodeMachineFrame({ jsonrpc: "2.0", id: 987, result: {} }));
    if (completed && fault === "zero_sequence") params.sequence = 0;
    if (completed && fault === "notification_before_acceptance") params.sequence = 2;
    if (completed && fault === "unknown_diagnostic_artifact") {
      const fixture = JSON.parse(readFileSync(new URL("../contracts/docwen/fixtures/invalid/machine.dangling-diagnostic-artifact.trace.json", import.meta.url), "utf8")) as { params: JsonObject }[];
      params.diagnostics = fixture.at(-1)!.params.diagnostics;
    }
    if (completed && fault === "invalid_progress") {
      this.stdout.write(encodeMachineFrame({ jsonrpc: "2.0", method: "task/progress",
        params: { task_id: "task.1", sequence: 1, phase: "conversion", completed: 0, total: 1, unit: "percent" } }));
      params.sequence = 2;
    }
    if (completed && serverState.progressDelivery) {
      const frames = Array.from({ length: 65 }, (_, index) => encodeMachineFrame({
        jsonrpc: "2.0", method: "task/progress", params: {
          task_id: "task.1", sequence: index + 1, phase: "conversion",
          completed: serverState.progressDelivery === "noncoalescing" ? 100 - index : index === 64 ? 100 : index,
          total: 100, unit: "percent",
        },
      }));
      frames.push(encodeMachineFrame({ jsonrpc: "2.0", method, params: { ...params, sequence: 66 } }));
      const bytes = Buffer.concat(frames);
      if (serverState.progressDelivery === "frames") {
        for (const frame of frames) this.stdout.write(frame);
      } else if (serverState.progressDelivery === "bytes") {
        for (const byte of bytes) this.stdout.write(Buffer.from([byte]));
      } else if (serverState.progressDelivery === "random") {
        for (let offset = 0; offset < bytes.length;) {
          const length = 1 + (offset * 17 % 509);
          this.stdout.write(bytes.subarray(offset, offset + length));
          offset += length;
        }
      } else this.stdout.write(bytes);
      return;
    }
    if (completed && (fault === "nonmonotonic" || fault === "wrong_progress_task")) {
      this.stdout.write(encodeMachineFrame({
        jsonrpc: "2.0", method: "task/progress",
        params: { task_id: fault === "wrong_progress_task" ? "task.other" : "task.1", sequence: 2 },
      }));
    }
    const frame = encodeMachineFrame({ jsonrpc: completed && fault === "wrong_jsonrpc" ? "1.0" : "2.0", method, params });
    this.stdout.write(frame);
    if (completed && fault === "duplicate_terminal") this.stdout.write(frame);
    if (completed && fault === "progress_after_terminal") {
      this.stdout.write(encodeMachineFrame({ jsonrpc: "2.0", method: "task/progress", params: { task_id: "task.1", sequence: 2 } }));
    }
    if (completed && fault === "truncated_after_terminal") this.stdout.write(Buffer.from("Content-Length: 2\r\n\r\n{"));
  }
}

describe("DocWenMachineClient", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    // Job mechanics are exercised by Core; this suite models its readiness and framed transport.
    vi.stubEnv("LOCALAPPDATA", "C:\\Users\\Tester\\AppData\\Local");
    spawnMock.mockReset();
    serverState.cancelRequested = false;
    serverState.cancellationDelayMs = 0;
    serverState.corruptHash = false;
    serverState.floodHealth = false;
    serverState.progressDelivery = "";
    serverState.holdHealth = false;
    serverState.holdCatalog = false;
    serverState.extraCapabilities = [];
    serverState.beforePlanReply = undefined;
    serverState.needsConfirmation = false;
    serverState.holdTask = false;
    serverState.ignoreCancellation = false;
    serverState.serverName = "DocWen";
    serverState.serverVersion = "0.23.0";
    serverState.stderrOverflow = false;
    serverState.taskAccepted = false;
    serverState.bundleVersion = "0.23.0";
    serverState.artifactBundleSchema = "docwen.artifact_bundle.v3";
    serverState.protocolMajor = 2;
    serverState.protocolMinor = 0;
    serverState.rejectInitialize = false;
    serverState.initializeErrorData = null;
    serverState.requests = [];
    serverState.notificationFault = "";
    spawnMock.mockImplementation(() => new FakeChild());
  });

  it("keeps the legacy Markdown source declaration for upgrade guidance only", async () => {
    const legacy = {
      ...capability, capability_id: "convert.markdown_source.to_docx", operation: "convert",
      input_shape: { undeclared_roles: "reject", slots: [
        ...capability.input_shape.slots,
        { role: "linked_resource", kind: "resource", media_types: ["image/png", "image/jpeg"], min_items: 0 },
      ] },
      output_media_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      options_schema: { ...capability.options_schema, properties: {
        locale: { type: "string", enum: ["zh_CN", "en_US"], default: "zh_CN" },
      } },
      dependencies: [], limitations: [],
    };
    serverState.extraCapabilities.push(legacy);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.query("capability/list", {})).resolves.toEqual({ capabilities: [capability], markdownWordUpgrade: legacy });
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Test");
    writeFileSync(input, bytes);
    await expect(client.runTask({
      ...taskRequest(root, input, bytes), capability_id: legacy.capability_id,
    })).rejects.toMatchObject({ code: "cli_capability_unavailable" });
    expect(serverState.requests.map(item => item.method)).not.toContain("task/plan");
    serverState.extraCapabilities = [{ ...legacy, availability: "unavailable" }];
    await expect(client.query("capability/list", {})).resolves.toEqual({ capabilities: [capability] });
  });

  it("hides unsupported relation payloads without losing usable sibling routes", async () => {
    serverState.extraCapabilities.push({
      ...capability, capability_id: "convert.markdown.to_xlsx", operation: "convert",
      output_shape: { ...capability.output_shape, relation_payloads: ["page_resource"] },
    });
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.query("capability/list", {})).resolves.toEqual({ capabilities: [capability] });
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Test");
    writeFileSync(input, bytes);
    await expect(client.runTask({
      ...taskRequest(root, input, bytes), capability_id: "convert.markdown.to_xlsx",
    })).rejects.toMatchObject({ code: "cli_capability_unavailable" });
    expect(serverState.requests.map(item => item.method)).toEqual(["initialize", "capability/list", "initialize", "capability/list"]);
  });

  it("drains the owner when cancellation occurs synchronously during process creation", async () => {
    const controller = new AbortController();
    const child = new FakeChild(0, 0, false);
    spawnMock.mockImplementationOnce(() => {
      controller.abort();
      return child;
    });
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.query("health/check", {}, controller.signal)).rejects.toMatchObject({ code: "cli_cancelled" });
    expect(serverState.requests).toEqual([]);
    expect(child.killed).toBe(true);
    expect(child.stdout.readableEnded).toBe(true);
    expect(child.stderr.readableEnded).toBe(true);
  });

  it("initializes Machine v2 and performs a framed query", async () => {
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).resolves.toEqual({
      all_ok: true,
      checks: [{ id: "config", kind: "config", label: "Config", status: "ok", reason: null }],
    });
    expect(spawnMock).toHaveBeenCalledWith(
      "C:\\DocWen\\DocWenCLI.exe",
      process.platform === "win32" ? ["serve", "--stdio", "--managed", "--parent-pid", String(process.pid)] : ["serve", "--stdio"],
      expect.objectContaining({ shell: false, windowsHide: true }),
    );
  });

  it.skipIf(process.platform !== "win32")("waits for the complete managed readiness record before sending any frame", async () => {
    const child = new FakeChild(0, 0, false);
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const pending = client.query("health/check", {});
    await new Promise<void>((resolve) => setImmediate(resolve));
    child.stderr.write("DOCWEN_PROCESS_OWNER_RE");
    expect(serverState.requests).toEqual([]);
    child.stderr.write("ADY:1\n");
    await expect(pending).resolves.toMatchObject({ all_ok: true });
  });

  it.skipIf(process.platform !== "win32")("asks for a Core upgrade when the installed CLI lacks managed stdio", async () => {
    const child = new FakeChild(0, 0, false);
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const pending = client.query("health/check", {});
    setImmediate(() => {
      child.stderr.write("unrecognized arguments: --managed --parent-pid\n");
      child.emit("close", 2);
    });
    await expect(pending).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: { minimumProductVersion: "0.23.0", incompatibility: "process_ownership" },
    });
    expect(serverState.requests).toEqual([]);
  });

  it.skipIf(process.platform !== "win32").each(["timeout", "cancel", "unload"])("settles %s before managed readiness without sending business frames", async (reason) => {
    const child = new FakeChild(0, 0, false);
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const controller = new AbortController();
    const pending = client.query("health/check", {}, controller.signal, 50);
    if (reason === "cancel") setImmediate(() => controller.abort());
    if (reason === "unload") setImmediate(() => client.dispose());
    await expect(pending).rejects.toMatchObject({ code: reason === "timeout" ? "cli_timeout" : "cli_cancelled" });
    expect(child.killed).toBe(true);
    expect(serverState.requests).toEqual([]);
  });

  it.each([
    ["human diagnostics", Buffer.from("\u001b[33mWARNING: 本地诊断\u001b[0m\n")],
    ["a header-like log", Buffer.from("Content-Length: 2\r\n\r\n{}\n")],
    ["a truncated frame example", Buffer.from('Content-Length: 100\r\n\r\n{"jsonrpc":"2.0"}')],
    ["logs at the byte limit", Buffer.alloc(256 * 1024 - (process.platform === "win32" ? Buffer.byteLength("DOCWEN_PROCESS_OWNER_READY:1\n") : 0), 0x78)],
  ] as const)("returns the query result without exposing %s on stderr", async (_description, stderr) => {
    const child = new FakeChild();
    child.stdin.once("finish", () => child.stderr.write(stderr));
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).resolves.toEqual({
      all_ok: true,
      checks: [{ id: "config", kind: "config", label: "Config", status: "ok", reason: null }],
    });
    expect(child.exitCode).toBe(0);
    expect(child.killed).toBe(false);
  });

  it("rejects a canonical JSON-RPC frame split across stderr chunks and surrounded by logs", async () => {
    const child = new FakeChild();
    const frame = encodeMachineFrame({ jsonrpc: "2.0", method: "task/progress", params: { label: "文档" } });
    child.stdin.once("finish", () => {
      child.stderr.write(Buffer.concat([Buffer.from("警告：Content-Length: 9999\r\n\r\n诊断 "), frame.subarray(0, 8)]));
      child.stderr.write(frame.subarray(8, -2));
      child.stderr.write(Buffer.concat([frame.subarray(-2), Buffer.from(" more diagnostic\n")]));
    });
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_protocol_error",
      message: "DocWen Machine Protocol wrote a protocol frame to stderr.",
      details: {},
    });
  });

  it("keeps the nonzero exit failure when stderr contains human diagnostics", async () => {
    const child = new FakeChild(0, 3);
    const stderr = "WARNING: private runtime diagnostics\n";
    child.stdin.once("finish", () => child.stderr.write(stderr));
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_protocol_error",
      details: { exitCode: 3, machineCode: "abnormal_exit" },
    });
  });

  it("rejects incomplete stdout at EOF even when stderr contains ordinary logs", async () => {
    const child = new FakeChild();
    child.stdin.once("finish", () => {
      child.stderr.write("WARNING: diagnostic\n");
      child.stdout.write("Content-Length: 2\r\n\r\n{");
    });
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_protocol_error",
      details: { machineCode: "frame_length_mismatch" },
    });
  });

  it.each(["changed", "occupied", "confirmation"])("blocks %s after plan before execution", async (mode) => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Test");
    writeFileSync(input, bytes);
    const request = taskRequest(root, input, bytes);
    serverState.beforePlanReply = () => {
      if (mode === "changed") writeFileSync(input, "# Edit");
      if (mode === "occupied") writeFileSync(path.join(request.output.staging_root.path, "unexpected"), "foreign");
      serverState.needsConfirmation = mode === "confirmation";
    };
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.runTask(request)).rejects.toMatchObject({
      code: mode === "occupied" ? "cli_integrity_error" : "cli_input_invalid",
    });
    expect(serverState.requests.map(item => item.method)).toEqual(["initialize", "capability/list", "task/plan"]);
  });

  it("keeps verified output independent of the service file", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Test");
    writeFileSync(input, bytes);
    const request = taskRequest(root, input, bytes);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const { bundle } = await client.runTask(request);
    writeFileSync(path.join(request.output.staging_root.path, "output.md"), "changed");
    expect(readFileSync(bundle.artifacts[0].absolutePath, "utf8")).toBe("# output\n");
  });

  it("prepares and validates a task in one process without caching the next operation", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Input\n");
    writeFileSync(input, bytes);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const result = await client.runTask(async (query) => {
      expect(await query("health/check", {})).toMatchObject({ all_ok: true });
      await query("health/check", {});
      return taskRequest(root, input, bytes);
    });
    expect(result.bundle.artifacts[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(serverState.requests.map((request) => request.method)).toEqual(["initialize", "health/check", "health/check", "capability/list", "task/plan", "task/execute"]);
    await client.query("health/check", {});
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  it.each(["bytes", "frames", "random", "merged"])("accepts a legal 67-frame task with %s stdout delivery", async (delivery) => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Input\n");
    writeFileSync(input, bytes);
    serverState.progressDelivery = delivery;
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const result = await client.runTask(taskRequest(root, input, bytes));
    expect(result.taskId).toBe("task.1");
    expect(result.bundle.artifacts).toHaveLength(1);
  });

  it.each(["cancel", "unload", "reject"])("does not plan a task after %s during preparation", async (reason) => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Input\n");
    writeFileSync(input, bytes);
    const controller = new AbortController();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const failure = new Error("preparation rejected");
    const operation = client.runTask(async (query) => {
      await query("health/check", {});
      if (reason === "reject") throw failure;
      if (reason === "cancel") controller.abort();
      else client.dispose();
      return taskRequest(root, input, bytes);
    }, controller.signal);
    if (reason === "reject") await expect(operation).rejects.toBe(failure);
    else await expect(operation).rejects.toMatchObject({ code: "cli_cancelled" });
    expect(serverState.taskAccepted).toBe(false);
    expect(serverState.requests.map((request) => request.method)).toEqual(["initialize", "health/check"]);
    expect((spawnMock.mock.results[0].value as FakeChild).killed).toBe(true);
  });

  it("uses the remaining Machine deadline after waiting for another process", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const coordinator = new DocWenProcessCoordinator();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const owner = coordinator.run(() => held, [], 1_000);
    serverState.holdHealth = true;
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US", undefined, coordinator);
    const failure = vi.fn();
    const query = client.query("health/check", {}, undefined, 1_000).catch(failure);
    await vi.advanceTimersByTimeAsync(900);
    expect(spawnMock).not.toHaveBeenCalled();
    release();
    await owner;
    await vi.advanceTimersByTimeAsync(99);
    expect(serverState.requests.map(request => request.method)).toEqual(["initialize", "health/check"]);
    expect(failure).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      code: "cli_timeout", details: expect.objectContaining({ timeoutMs: 1_000 }),
    }));
    await query;
    expect((spawnMock.mock.results[0].value as FakeChild).killed).toBe(true);
  });

  it("bounds a stalled preparation query by the operation deadline", async () => {
    const root = await temporaryRoot();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    serverState.holdHealth = true;
    await expect(client.runTask(async (query) => {
      await query("health/check", {});
      return taskRequest(root, path.join(root, "unused.md"), Buffer.from("unused"));
    }, undefined, 20)).rejects.toMatchObject({ code: "cli_timeout", details: { timeoutMs: 20 } });
    expect(serverState.taskAccepted).toBe(false);
    expect((spawnMock.mock.results[0].value as FakeChild).killed).toBe(true);
  });

  it.each(["nonmonotonic", "wrong_progress_task", "wrong_jsonrpc", "duplicate_terminal", "progress_after_terminal", "truncated_after_terminal",
    "notification_before_acceptance", "unknown_response", "zero_sequence", "invalid_progress", "unknown_diagnostic_artifact"])("rejects %s without returning a task result", async (fault) => {
    serverState.notificationFault = fault;
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# Input\n");
    writeFileSync(input, bytes);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.runTask(taskRequest(root, input, bytes))).rejects.toMatchObject({ code: fault === "unknown_diagnostic_artifact" ? "cli_integrity_error" : "cli_protocol_error" });
  });

  it.each([[1, 0], [2, 1]])("rejects incompatible negotiated protocol before querying (%s.%s)", async (major, minor) => {
    serverState.protocolMajor = major as number;
    serverState.protocolMinor = minor as number;
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: {
        incompatibility: "machine_protocol",
        sentProtocol: { name: "docwen.machine", major: 2, minor: 0 },
      },
    });
    expect(serverState.requests.map((request) => request.method)).toEqual(["initialize"]);
  });

  it("does not misclassify a generic initialize parameter error as a protocol version mismatch", async () => {
    serverState.rejectInitialize = true;
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "rpc_error",
      category: "protocol",
    });
  });

  it("preserves the protocol actually sent, received, and supported on handshake rejection", async () => {
    serverState.rejectInitialize = true;
    serverState.initializeErrorData = {
      code: "incompatible_protocol", phase: "initialize",
      received_protocol: { name: "docwen.machine", major: 1, minor: 0 },
      supported_protocol: { name: "docwen.machine", major: 2, minor: 0 },
      server: { name: "DocWen", version: "0.12.1" },
    };
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: {
        incompatibility: "machine_protocol",
        sentProtocol: { name: "docwen.machine", major: 2, minor: 0 },
        received_protocol: { name: "docwen.machine", major: 1, minor: 0 },
        supported_protocol: { name: "docwen.machine", major: 2, minor: 0 },
        client: { name: "DocWen Obsidian Assistant", version: packageJson.version },
        server: { name: "DocWen", version: "0.12.1" },
      },
    });
  });

  it.each(["0.12.1", "0.13.0", "0.16.0"])("rejects unsupported DocWen %s before content operations", async (version) => {
    serverState.serverVersion = version;
    serverState.bundleVersion = version;
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: {
        incompatibility: "product_version",
        minimumProductVersion: process.platform === "win32" ? "0.23.0" : "0.17.0",
        actualProductVersion: version,
      },
    });
    expect(serverState.requests.map((request) => request.method)).toEqual(["initialize"]);
  });

  it("waits for a slow normal exit without killing a successful server", async () => {
    const child = new FakeChild(2_500);
    spawnMock.mockReturnValue(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });
    expect(child.killed).toBe(false);
  });

  it("still terminates a server that never closes after stdin ends", async () => {
    const child = new FakeChild();
    child.stdin.removeAllListeners("finish");
    spawnMock.mockReturnValueOnce(child).mockReturnValueOnce(new FakeChild());
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_cleanup_failed", details: { cleanupState: "confirmed" },
    });
    expect(child.killed).toBe(true);
    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });
    expect(spawnMock).toHaveBeenCalledTimes(2);
    expect(client.shutdownSessions()).toBeNull();
  }, 10_000);

  it("bounds cancellation that arrives after normal close has ended stdin", async () => {
    const child = new FakeChild();
    child.stdin.removeAllListeners("finish");
    spawnMock.mockReturnValueOnce(child);
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# input\n", "utf8");
    writeFileSync(input, bytes);
    const controller = new AbortController();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    const pending = client.runTask(taskRequest(root, input, bytes), controller.signal, 10_000);
    await vi.waitFor(() => expect(child.stdin.writableEnded).toBe(true));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: "cli_cancelled" });
    await vi.waitFor(() => expect(serverState.taskAccepted).toBe(true), { interval: 1 });
    expect(serverState.cancelRequested).toBe(false);
    expect(child.killed).toBe(true);
  });

  it("launches the fixed automatic alias with an explicit safe working directory", async () => {
    vi.stubEnv("LOCALAPPDATA", "C:\\Users\\Tester\\AppData\\Local");
    const aliasPath = "C:\\Users\\Tester\\AppData\\Local\\Microsoft\\WindowsApps\\docwen.exe";
    const client = new DocWenMachineClient(
      () => ({ executable: aliasPath, cwd: "C:\\Temp", mode: "automatic" }),
      () => "en_US",
    );

    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });
    expect(spawnMock).toHaveBeenCalledWith(
      aliasPath,
      process.platform === "win32" ? ["serve", "--stdio", "--managed", "--parent-pid", String(process.pid)] : ["serve", "--stdio"],
      expect.objectContaining({ cwd: "C:\\Temp", shell: false }),
    );
    if (process.platform === "win32") {
      expect(spawnMock.mock.calls[0][2].env).not.toHaveProperty("DOCWEN_ASSISTANT_JOB_TARGET");
    }
  });

  it("preserves explicitly supplied DocWen profile directories without forwarding unrelated variables", async () => {
    vi.stubEnv("DOCWEN_CONFIG_DIR", "C:\\Isolated Profile\\config");
    vi.stubEnv("DOCWEN_DATA_DIR", "C:\\Isolated Profile\\data");
    vi.stubEnv("DOCWEN_LOG_DIR", "C:\\Isolated Profile\\logs");
    vi.stubEnv("DOCWEN_LOG_TO_TEMP", "YES");
    vi.stubEnv("DOCWEN_UNRELATED_SECRET", "must-not-cross-boundary");
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });

    const environment = spawnMock.mock.calls[0][2].env as NodeJS.ProcessEnv;
    expect(environment).toMatchObject({
      DOCWEN_CONFIG_DIR: "C:\\Isolated Profile\\config",
      DOCWEN_DATA_DIR: "C:\\Isolated Profile\\data",
      DOCWEN_LOG_DIR: "C:\\Isolated Profile\\logs",
      DOCWEN_LOG_TO_TEMP: "1",
    });
    expect(environment).not.toHaveProperty("DOCWEN_UNRELATED_SECRET");
  });

  it("keeps the parent profile roots when a Machine child uses a different working directory", async () => {
    const profileKeys = process.platform === "win32"
      ? ["USERNAME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOMEDRIVE", "HOMEPATH"]
      : ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"];
    for (const key of profileKeys) vi.stubEnv(key, `profile-${key}`);
    vi.stubEnv("DOCWEN_DATA_DIR", "./selected-profile");
    vi.stubEnv("DOCWEN_CONFIG_DIR", "   ");
    vi.stubEnv("DOCWEN_LOG_TO_TEMP", "false");
    vi.stubEnv("NODE_OPTIONS", "must-not-cross-boundary");
    const client = new DocWenMachineClient(
      () => ({ executable: "C:\\DocWen\\DocWenCLI.exe", cwd: "C:\\Other", mode: "manual" }),
      () => "en_US",
    );

    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });
    const environment = spawnMock.mock.calls[0][2].env as NodeJS.ProcessEnv;
    for (const key of profileKeys) expect(environment[key]).toBe(`profile-${key}`);
    expect(environment.DOCWEN_DATA_DIR).toBe(path.resolve("./selected-profile"));
    expect(environment).not.toHaveProperty("DOCWEN_CONFIG_DIR");
    expect(environment).not.toHaveProperty("DOCWEN_LOG_TO_TEMP");
    expect(environment).not.toHaveProperty("NODE_OPTIONS");
  });

  it("preserves only the Linux desktop session variables needed by Machine GUI control", async () => {
    vi.stubEnv("HOME", "/home/tester");
    vi.stubEnv("XDG_RUNTIME_DIR", "/run/user/1000");
    vi.stubEnv("XDG_CONFIG_HOME", "/home/tester/.config");
    vi.stubEnv("DISPLAY", ":0");
    vi.stubEnv("WAYLAND_DISPLAY", "wayland-0");
    vi.stubEnv("UNRELATED_SECRET", "must-not-cross-boundary");
    const client = new DocWenMachineClient(() => "/opt/DocWen/DocWenCLI", () => "en_US");

    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });

    const environment = spawnMock.mock.calls[0][2].env as NodeJS.ProcessEnv;
    if (process.platform === "linux") {
      expect(environment).toMatchObject({
        HOME: "/home/tester",
        XDG_RUNTIME_DIR: "/run/user/1000",
        XDG_CONFIG_HOME: "/home/tester/.config",
        DISPLAY: ":0",
        WAYLAND_DISPLAY: "wayland-0",
      });
    } else {
      expect(environment).not.toHaveProperty("XDG_RUNTIME_DIR");
      expect(environment).not.toHaveProperty("WAYLAND_DISPLAY");
    }
    expect(environment).not.toHaveProperty("UNRELATED_SECRET");
  });

  it("rejects relative launch targets instead of resolving them through PATH", async () => {
    const client = new DocWenMachineClient(
      () => ({ executable: "docwen.exe", cwd: "C:\\Temp", mode: "automatic" }),
      () => "en_US",
    );

    await expect(client.query("health/check", {})).rejects.toMatchObject({ code: "cli_spawn_failed" });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("reports a missing automatic execution alias as a setup failure", async () => {
    spawnMock.mockImplementationOnce(() => {
      const child = new FakeChild();
      child.stdin.removeAllListeners("data");
      setImmediate(() => {
        if (process.platform === "win32") child.emit("close", 126);
        else child.emit("error", Object.assign(new Error("missing"), { code: "ENOENT" }));
      });
      return child;
    });
    const client = new DocWenMachineClient(
      () => ({
        executable: "C:\\Users\\Tester\\AppData\\Local\\Microsoft\\WindowsApps\\docwen.exe",
        cwd: "C:\\Temp",
        mode: "automatic",
      }),
      () => "en_US",
    );

    await expect(client.query("health/check", {})).rejects.toMatchObject({ code: "cli_alias_not_found" });
  });

  it("preserves asynchronous Windows CLI launch diagnostics without calling it a missing alias", async () => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
    spawnMock.mockImplementationOnce(() => {
      const child = new FakeChild();
      child.stdin.removeAllListeners("data");
      setImmediate(() => child.emit("error", Object.assign(new Error("C:\\private\\DocWenCLI.exe"), { code: "EACCES" })));
      return child;
    });
    const client = new DocWenMachineClient(() => ({ executable: "C:\\Users\\Tester\\AppData\\Local\\Microsoft\\WindowsApps\\docwen.exe", cwd: "C:\\Temp", mode: "automatic" }), () => "en_US");
    try {
      await expect(client.query("health/check", {})).rejects.toMatchObject({
        code: "cli_spawn_failed", details: { ownershipState: "windows_job", phase: "owner_spawn", systemCode: "EACCES", ownerComponent: "DocWenCLI" },
      });
      expect(spawnMock).toHaveBeenCalledTimes(1);
    } finally { client.dispose(); }
  });

  it.each(["DOCWEN_OWNER_CREATE_ERROR:193\n", "private path: DOCWEN_OWNER_CREATE_ERROR:193\n"])(
    "accepts only the exact bounded native startup record: %j", async (stderr) => {
      vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
      spawnMock.mockImplementationOnce(() => {
        const child = new FakeChild(0, 0, false);
        child.stdin.removeAllListeners("data");
        setImmediate(() => { child.stderr.write(stderr); child.emit("close", 125); });
        return child;
      });
      const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
      try {
        await expect(client.query("health/check", {})).rejects.toMatchObject({
          code: "cli_cleanup_failed", details: {
            primaryCode: "cli_spawn_failed",
            primaryPhase: stderr.startsWith("private") ? "owner_runtime" : "create_process",
            primarySystemCode: stderr.startsWith("private") ? undefined : "WIN32_193",
          },
        });
      } finally { client.dispose(); }
    },
  );

  it.skipIf(process.platform !== "win32")("classifies a controller failure during normal close as unconfirmed cleanup", async () => {
    const child = new FakeChild();
    child.stdin.removeAllListeners("finish");
    child.stdin.on("finish", () => queueMicrotask(() => child.emit("close", 125)));
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    try {
      await expect(client.query("health/check", {})).rejects.toMatchObject({
        code: "cli_cleanup_failed",
        details: { cleanupState: "unconfirmed", ownershipState: "windows_job" },
      });
    } finally {
      client.dispose();
    }
  });

  it.skipIf(process.platform !== "win32").each(["false", "throw"] as const)(
    "preserves a pipe failure when an exiting owner reports kill %s before close",
    async (killResult) => {
      const child = new FakeChild();
      serverState.holdHealth = true;
      spawnMock.mockReturnValueOnce(child);
      vi.spyOn(child, "kill").mockImplementation(() => {
        // OS termination is already in flight, but Node has not delivered exit/close.
        setTimeout(() => child.emit("close", 0), 10);
        child.emit("error", Object.assign(new Error("already exiting"), { code: "ESRCH" }));
        if (killResult === "throw") throw new Error("already exiting");
        return false;
      });
      const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
      try {
        const pending = client.query("health/check", {}, undefined, 5_000);
        void pending.catch(() => undefined);
        await vi.waitFor(() => expect(serverState.requests.some((request) => request.method === "health/check")).toBe(true));
        child.stdin.emit("error", Object.assign(new Error("broken pipe"), { code: "EPIPE" }));
        await expect(pending).rejects.toMatchObject({ code: "cli_protocol_error", details: { systemCode: "EPIPE" } });
        expect(child.exitCode).toBe(0);
      } finally {
        client.dispose();
      }
    },
  );

  it.skipIf(process.platform !== "win32")("keeps cleanup unconfirmed when kill fails and no owner exit follows", async () => {
    const child = new FakeChild();
    serverState.holdHealth = true;
    spawnMock.mockReturnValueOnce(child);
    vi.spyOn(child, "kill").mockImplementation(() => {
      child.emit("error", Object.assign(new Error("not terminated"), { code: "EPERM" }));
      return false;
    });
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    try {
      const pending = client.query("health/check", {}, undefined, 5_000);
      void pending.catch(() => undefined);
      await vi.waitFor(() => expect(serverState.requests.some((request) => request.method === "health/check")).toBe(true));
      child.stdin.emit("error", Object.assign(new Error("broken pipe"), { code: "EPIPE" }));
      await expect(pending).rejects.toMatchObject({
        code: "cli_cleanup_failed",
        details: { cleanupState: "unconfirmed", ownershipState: "windows_job" },
      });
      expect(child.exitCode).toBeNull();
    } finally {
      client.dispose();
    }
  });

  it.skipIf(process.platform !== "win32")("keeps cleanup unconfirmed when the owner reports a fatal cleanup exit", async () => {
    const child = new FakeChild();
    serverState.holdHealth = true;
    spawnMock.mockReturnValueOnce(child);
    vi.spyOn(child, "kill").mockImplementation(() => {
      queueMicrotask(() => child.emit("close", 125));
      return false;
    });
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    try {
      const pending = client.query("health/check", {}, undefined, 5_000);
      void pending.catch(() => undefined);
      await vi.waitFor(() => expect(serverState.requests.some((request) => request.method === "health/check")).toBe(true));
      child.stdin.emit("error", Object.assign(new Error("broken pipe"), { code: "EPIPE" }));
      await expect(pending).rejects.toMatchObject({
        code: "cli_cleanup_failed",
        details: { cleanupState: "unconfirmed", ownershipState: "windows_job", primaryCode: "cli_protocol_error" },
      });
    } finally {
      client.dispose();
    }
  });

  it("terminates the owned child on timeout, oversized stderr, and unrequested responses", async () => {
    for (const failure of ["timeout", "stderr", "queue"] as const) {
      const child = new FakeChild();
      spawnMock.mockReturnValueOnce(child);
      serverState.holdHealth = failure === "timeout";
      serverState.stderrOverflow = failure === "stderr";
      serverState.floodHealth = failure === "queue";
      const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

      await expect(client.query("health/check", {}, undefined, 20)).rejects.toMatchObject({
        code: failure === "timeout" ? "cli_timeout" : failure === "stderr" ? "cli_output_limit" : "cli_protocol_error",
      });
      expect(child.killed).toBe(true);
      serverState.holdHealth = false;
      serverState.stderrOverflow = false;
      serverState.floodHealth = false;
    }
  });

  it("reports an oversized task plan before writing it to the child", async () => {
    const root = await temporaryRoot();
    const request = taskRequest(root, path.join(root, "input.md"), Buffer.from("# Input"));
    writeFileSync(request.inputs[0].locator.path, "# Input");
    request.options = { text: "a".repeat(16 * 1024 * 1024) };
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(client.runTask(request)).rejects.toMatchObject({
      code: "cli_machine_frame_too_large",
      details: { limitBytes: 16 * 1024 * 1024 },
    });
    expect(serverState.requests.some(message => message.method === "task/plan")).toBe(false);
    expect((spawnMock.mock.results[0].value as FakeChild).killed).toBe(true);
  });

  it("reports the same 16 MiB limit when the response is too large", async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValueOnce(child);
    serverState.holdHealth = true;
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const failure = expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_machine_frame_too_large",
      details: { limitBytes: 16 * 1024 * 1024 },
    });
    await vi.waitFor(() => expect(serverState.requests.some(message => message.method === "health/check")).toBe(true));
    child.stdout.write(Buffer.from("Content-Length: 16777217\r\n\r\n"));
    await failure;
    expect(child.killed).toBe(true);
  });

  it("consumes progress without accumulating a queue", async () => {
    serverState.progressDelivery = "noncoalescing";
    const root = await temporaryRoot();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const input = path.join(root, "input.md");
    writeFileSync(input, "# Input");
    await expect(client.runTask(taskRequest(root, input, Buffer.from("# Input")))).resolves.toMatchObject({ taskId: "task.1" });
  });

  it("requests task cancellation and then settles the owned child", async () => {
    serverState.holdTask = true;
    const child = new FakeChild();
    spawnMock.mockReturnValueOnce(child);
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# input\n", "utf8");
    writeFileSync(input, bytes);
    const controller = new AbortController();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    const pending = client.runTask(taskRequest(root, input, bytes), controller.signal, 5_000);
    await vi.waitFor(() => expect(serverState.taskAccepted).toBe(true));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: "cli_cancelled" });
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await new Promise<void>((resolve) => setImmediate(resolve));
    expect(serverState.cancelRequested).toBe(true);
    expect(child.killed).toBe(true);
  });

  it("lets a cancellation that starts first outlive the original operation deadline within its own grace", async () => {
    serverState.holdTask = true;
    serverState.cancellationDelayMs = 300;
    const child = new FakeChild();
    spawnMock.mockReturnValueOnce(child);
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# input\n", "utf8");
    writeFileSync(input, bytes);
    const controller = new AbortController();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const onRejected = vi.fn();
    void client.runTask(taskRequest(root, input, bytes), controller.signal, 1_000).catch(onRejected);
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(serverState.taskAccepted).toBe(true), { interval: 1 });
    await vi.advanceTimersByTimeAsync(850);
    controller.abort();

    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await new Promise<void>((resolve) => setImmediate(resolve));
    expect(serverState.cancelRequested).toBe(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(child.killed).toBe(false);
    expect(onRejected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "cli_cancelled" }));
    expect(child.killed).toBe(true);
  });

  it("force-terminates an accepted task when the server ignores cancellation", async () => {
    serverState.holdTask = true;
    serverState.ignoreCancellation = true;
    const child = new FakeChild();
    spawnMock.mockReturnValueOnce(child);
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# input\n", "utf8");
    writeFileSync(input, bytes);
    const controller = new AbortController();
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const onRejected = vi.fn();
    void client.runTask(taskRequest(root, input, bytes), controller.signal, 7_000).catch(onRejected);
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(serverState.taskAccepted).toBe(true), { interval: 1 });
    controller.abort();

    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await new Promise<void>((resolve) => setImmediate(resolve));
    expect(serverState.cancelRequested).toBe(true);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(child.killed).toBe(false);
    expect(onRejected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "cli_cancelled" }));
    expect(child.killed).toBe(true);
  });

  it("settles a pending request when plugin unload disposes the client", async () => {
    serverState.holdHealth = true;
    const child = new FakeChild();
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    const pending = client.query("health/check", {}, undefined, 10_000);
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledOnce());
    client.dispose();

    await expect(pending).rejects.toMatchObject({ code: "cli_cancelled" });
    expect(child.killed).toBe(true);
  });

  it("awaits native close for a background capability projection during shutdown", async () => {
    serverState.holdCatalog = true;
    const child = new FakeChild();
    const kill = vi.spyOn(child, "kill").mockReturnValue(true);
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const background = expect(client.query("capability/list", {})).rejects.toMatchObject({ code: "cli_cancelled" });
    try {
      await vi.waitFor(() => expect(serverState.requests.some(request => request.method === "capability/list")).toBe(true));
      await expect(client.shutdownSessions(1)).resolves.toBe("deadline_exceeded");
      expect(kill).toHaveBeenCalledOnce();
      const finished = vi.fn();
      const settled = client.shutdownSessions()?.then(finished);
      await Promise.resolve();
      expect(finished).not.toHaveBeenCalled();

      child.emit("close", 0);
      await Promise.all([background, settled]);
      expect(finished).toHaveBeenCalledExactlyOnceWith("settled");
      expect(kill).toHaveBeenCalledOnce();
      expect(client.shutdownSessions()).toBeNull();
    } finally {
      child.emit("close", 0);
      client.dispose();
    }
  });

  it("registers a spawning Machine request before quit can see the native child", async () => {
    const child = new FakeChild();
    const kill = vi.spyOn(child, "kill").mockReturnValue(true);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    const finished = vi.fn();
    let settled: Promise<void> | undefined;
    spawnMock.mockImplementationOnce(() => {
      settled = client.shutdownSessions()?.then(finished);
      return child;
    });
    const pending = expect(client.query("capability/list", {})).rejects.toMatchObject({ code: "cli_cancelled" });
    try {
      await vi.waitFor(() => expect(kill).toHaveBeenCalledOnce());
      expect(settled).toBeInstanceOf(Promise);
      expect(finished).not.toHaveBeenCalled();
      expect(serverState.requests).toEqual([]);
      child.emit("close", 0);
      await Promise.all([pending, settled]);
      expect(finished).toHaveBeenCalledExactlyOnceWith("settled");
    } finally {
      child.emit("close", 0);
      client.dispose();
    }
  });

  it("settles queued Machine requests on shutdown without waiting on the preceding owner", async () => {
    const coordinator = new DocWenProcessCoordinator();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const preceding = coordinator.run(() => held, [], 5_000);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US", undefined, coordinator);
    const pending = expect(client.query("capability/list", {})).rejects.toMatchObject({ code: "cli_cancelled" });
    try {
      await expect(client.shutdownSessions()).resolves.toBe("settled");
      await pending;
      expect(spawnMock).not.toHaveBeenCalled();
    } finally {
      release();
      await preceding;
      client.dispose();
    }
  });

  it.each(["cancel", "timeout"])("reports %s while host work is stuck and releases only after the callback stops", async reason => {
    serverState.protocolMinor = 1;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    let done!: () => void;
    const held = new Promise<void>(resolve => { done = resolve; });
    const controller = new AbortController();
    const operation = client.runMarkdownExport(async () => {
      if (reason === "cancel") controller.abort();
      await held;
    }, controller.signal);
    try {
      const failed = expect(operation).rejects.toMatchObject({
        code: "cli_cleanup_failed", details: { primaryCode: reason === "cancel" ? "cli_cancelled" : "cli_timeout", callbacksPending: true },
      });
      await vi.advanceTimersByTimeAsync(reason === "cancel" ? 500 : 601_000);
      await failed;
      await expect(client.query("health/check", {})).rejects.toMatchObject({ code: "cli_cleanup_failed" });
      expect(spawnMock).toHaveBeenCalledOnce();
    } finally {
      done();
      vi.useRealTimers();
    }
    await new Promise(resolve => setImmediate(resolve));
    serverState.protocolMinor = 0;
    await expect(client.query("health/check", {})).resolves.toMatchObject({ all_ok: true });
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  it("reports native cleanup failure after the bounded owner-close wait", async () => {
    serverState.holdCatalog = true;
    const child = new FakeChild();
    vi.spyOn(child, "kill").mockReturnValue(true);
    spawnMock.mockReturnValueOnce(child);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const failure = vi.fn();
    void client.query("capability/list", {}).catch(failure);
    await vi.advanceTimersByTimeAsync(0);
    const closing = client.shutdownSessions();
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(closing).resolves.toBe("cleanup_failed");
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      code: "cli_cleanup_failed", details: expect.objectContaining({ cleanupState: "unconfirmed" }),
    }));
    await expect(client.shutdownSessions()).resolves.toBe("cleanup_failed");
    child.emit("close", 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.shutdownSessions()).toBeNull();
    client.dispose();
  });

  it("requires the supported product line while exact identity remains package-acceptance-only", async () => {
    serverState.serverName = "NotDocWen";
    const wrongName = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");
    await expect(wrongName.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: expect.objectContaining({ incompatibility: "server_identity" }),
    });

    serverState.serverName = "DocWen";
    serverState.serverVersion = "0.12.1";
    const oldProductWithCurrentProtocol = new DocWenMachineClient(
      () => "C:\\DocWen\\DocWenCLI.exe",
      () => "en_US",
    );
    await expect(oldProductWithCurrentProtocol.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: expect.objectContaining({
        incompatibility: "product_version",
        minimumProductVersion: process.platform === "win32" ? "0.23.0" : "0.17.0",
        actualProductVersion: "0.12.1",
      }),
    });

    serverState.serverVersion = "0.24.0";
    serverState.bundleVersion = "0.24.0";
    const futureProductWithCurrentProtocol = new DocWenMachineClient(
      () => "C:\\DocWen\\DocWenCLI.exe",
      () => "en_US",
    );
    await expect(futureProductWithCurrentProtocol.query("health/check", {})).resolves.toMatchObject({ all_ok: true });

    const exactCandidate = new DocWenMachineClient(
      () => "C:\\DocWen\\DocWenCLI.exe",
      () => "en_US",
      "0.23.0",
    );
    await expect(exactCandidate.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
      details: expect.objectContaining({ expectedProductVersion: "0.23.0", actualProductVersion: "0.24.0" }),
    });

    const matchingCandidate = new DocWenMachineClient(
      () => "C:\\DocWen\\DocWenCLI.exe",
      () => "en_US",
      "0.24.0",
    );
    await expect(matchingCandidate.query("health/check", {})).resolves.toMatchObject({ all_ok: true });
  });

  it("fails closed when the Machine server does not declare Bundle v3", async () => {
    serverState.artifactBundleSchema = "docwen.artifact_bundle.v1";
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.query("health/check", {})).rejects.toMatchObject({
      code: "cli_incompatible_version",
    });
  });

  it("validates every artifact before returning a completed task", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    writeFileSync(input, "# input\n", "utf8");
    const bytes = Buffer.from("# input\n", "utf8");
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    const result = await client.runTask({
      capability_id: "transform.markdown.heading_numbering",
      inputs: [{
        input_id: "input.1",
        locator: { kind: "local_path", path: input },
        kind: "document",
        role: "source",
        logical_path: "note.md",
        media_type: "text/markdown",
        size_bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }],
      output: { staging_root: { kind: "local_path", path: mkdtempSync(path.join(root, "service-")) }, staging_policy: "require_empty" },
      options: {},
    });

    expect(result.bundle.artifacts[0]).toMatchObject({ kind: "document", sha256: expect.stringMatching(/^[0-9a-f]{64}$/u) });
  });

  it("fails closed when bundle integrity does not match disk", async () => {
    serverState.corruptHash = true;
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    writeFileSync(input, "# input\n", "utf8");
    const bytes = Buffer.from("# input\n", "utf8");
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.runTask({
      capability_id: "transform.markdown.heading_numbering",
      inputs: [{
        input_id: "input.1",
        locator: { kind: "local_path", path: input },
        kind: "document",
        role: "source",
        logical_path: "note.md",
        media_type: "text/markdown",
        size_bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }],
      output: { staging_root: { kind: "local_path", path: mkdtempSync(path.join(root, "service-")) }, staging_policy: "require_empty" },
      options: {},
    })).rejects.toMatchObject({ code: "cli_integrity_error" });
  });

  it("binds every Bundle producer version to the initialized Machine server", async () => {
    serverState.bundleVersion = "0.13.1";
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    const bytes = Buffer.from("# input\n", "utf8");
    writeFileSync(input, bytes);
    const client = new DocWenMachineClient(() => "C:\\DocWen\\DocWenCLI.exe", () => "en_US");

    await expect(client.runTask({
      capability_id: "transform.markdown.heading_numbering",
      inputs: [{
        input_id: "input.1",
        locator: { kind: "local_path", path: input },
        kind: "document",
        role: "source",
        logical_path: "note.md",
        media_type: "text/markdown",
        size_bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }],
      output: { staging_root: { kind: "local_path", path: mkdtempSync(path.join(root, "service-")) }, staging_policy: "require_empty" },
      options: {},
    })).rejects.toMatchObject({ code: "cli_integrity_error" });
  });

  it("rejects traversal and duplicate artifact locators", async () => {
    const root = await temporaryRoot();
    const bytes = Buffer.from("# output\n", "utf8");
    writeFileSync(path.join(root, "output.md"), bytes);
    const entry = { artifact_id: "artifact.1", role: "primary", ordinal: 0, preferred: true };

    await expect(validateArtifactBundle(
      bundle([artifact("artifact.1", "../output.md", bytes)], [entry]),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });

    await expect(validateArtifactBundle(
      bundle(
        [artifact("artifact.1", "output.md", bytes), artifact("artifact.2", "output.md", bytes)],
        [entry],
      ),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });

    if (process.platform !== "win32") {
      const parent = await temporaryRoot();
      const caseRoot = path.join(parent, "Stage");
      const caseSibling = path.join(parent, "stage");
      await mkdir(caseRoot);
      await mkdir(caseSibling);
      writeFileSync(path.join(caseSibling, "outside.md"), bytes);
      await symlink(caseSibling, path.join(caseRoot, "nested"), "dir");
      await expect(validateArtifactBundle(
        bundle([artifact("artifact.1", "nested/outside.md", bytes)], [entry]),
        caseRoot,
        "task.graph",
        "0.10.0",
      )).rejects.toMatchObject({ code: "cli_integrity_error" });
    }
  });

  it("accepts Artifact Bundle v3 logical paths and rejects unsafe paths", async () => {
    const root = await temporaryRoot();
    const bytes = Buffer.from("# output\n", "utf8");
    writeFileSync(path.join(root, "output.md"), bytes);
    const entry = { artifact_id: "artifact.1", role: "primary", ordinal: 0, preferred: true };
    const validArtifact = { ...artifact("artifact.1", "output.md", bytes), logical_path: "output/output.md" };

    await expect(validateArtifactBundle(
      bundle([validArtifact], [entry]),
      root,
      "task.graph",
      "0.10.0",
    )).resolves.toMatchObject({
      schema: "docwen.artifact_bundle.v3",
      layout_schema: "docwen.artifact_layout.v1",
      artifacts: [{ logical_path: "output/output.md" }],
    });

    await expect(validateArtifactBundle(
      bundle([{ ...validArtifact, logical_path: "../output.md" }], [entry]),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });
  });

  it("accepts the v2 document-node manifest relation and rejects Bundle v1", async () => {
    const root = await temporaryRoot();
    const documentBytes = Buffer.from("# output\n", "utf8");
    const manifestBytes = Buffer.from("{}\n", "utf8");
    writeFileSync(path.join(root, "output.md"), documentBytes);
    writeFileSync(path.join(root, "docwen-node.json"), manifestBytes);
    const document = { ...artifact("artifact.document", "output.md", documentBytes), logical_path: "output/output.md" };
    const manifest = {
      ...artifact("artifact.manifest", "docwen-node.json", manifestBytes),
      kind: "resource",
      logical_path: "output/docwen-node.json",
    };
    const entry = { artifact_id: "artifact.document", role: "primary", ordinal: 0, preferred: true };
    const relation = {
      type: "resource_of",
      source_artifact_id: "artifact.manifest",
      target_artifact_id: "artifact.document",
      role: "manifest",
      ordinal: 0,
    };

    await expect(validateArtifactBundle(
      bundle([document, manifest], [entry], [relation]),
      root,
      "task.graph",
      "0.10.0",
    )).resolves.toMatchObject({ schema: "docwen.artifact_bundle.v3" });

    await expect(validateArtifactBundle(
      { ...bundle([document, manifest], [entry], [relation]), schema: "docwen.artifact_bundle.v1" },
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });
  });

  it("allows only typed layout manifests to belong to preferred resource entries", async () => {
    const root = await temporaryRoot();
    const csv = Buffer.from("name\nvalue\n");
    const json = Buffer.from("{}");
    writeFileSync(path.join(root, "table.csv"), csv);
    writeFileSync(path.join(root, "docwen-node.json"), json);
    const table = { ...artifact("table", "table.csv", csv, "resource"), media_type: "text/csv", logical_path: "result/table.csv" };
    const manifest = { ...artifact("manifest", "docwen-node.json", json, "resource"), media_type: "application/vnd.docwen.document-node+json", logical_path: "result/docwen-node.json" };
    const entry = { artifact_id: "table", role: "supplementary", ordinal: 0, preferred: true };
    const relation = { type: "resource_of", source_artifact_id: "manifest", target_artifact_id: "table", role: "manifest", ordinal: 0 };
    const value = { ...bundle([table, manifest], [entry], [relation]), layout_schema: "docwen.document_node.v1" };
    await expect(validateArtifactBundle(value, root, "task.graph", "0.10.0")).resolves.toMatchObject({ entries: [entry] });
    for (const invalid of [
      { ...value, artifacts: [table, { ...manifest, media_type: "application/json" }] },
      { ...value, artifacts: [table, { ...manifest, suggested_name: "other.json" }] },
      { ...value, entries: [{ ...entry, preferred: false }] },
      { ...value, relations: [{ ...relation, role: "image" }] },
    ]) {
      await expect(validateArtifactBundle(invalid, root, "task.graph", "0.10.0")).rejects.toMatchObject({ code: "cli_integrity_error" });
    }
  });

  it.each(["COM¹.md", "lpt².notes.md", "COM³", "NUL .md", "CONIN$", "conout$.txt", "bad?.md", "bad|name.md", "line\nbreak.md", "note\ud800.md", "note\udfff.md"])(
    "rejects a nonportable suggested artifact name before using it: %j", async (name) => {
      const root = await temporaryRoot();
      const bytes = Buffer.from("# Output");
      writeFileSync(path.join(root, "output.md"), bytes);
      const output = { ...artifact("one", "output.md", bytes), suggested_name: name };
      const entry = { artifact_id: "one", role: "primary", ordinal: 0, preferred: true };
      await expect(validateArtifactBundle(bundle([output], [entry]), root, "task.graph", "0.10.0"))
        .rejects.toMatchObject({ code: "cli_integrity_error" });
    },
  );

  it.each(["COM10.md", "计划².md", "表😀.md", "note\ufffd.md", "report.v2.md"])("accepts portable name %s", async name => {
    const root = await temporaryRoot();
    const bytes = Buffer.from("# Output");
    writeFileSync(path.join(root, name), bytes);
    const entry = { artifact_id: "one", role: "primary", ordinal: 0, preferred: true };
    await expect(validateArtifactBundle(bundle([artifact("one", name, bytes)], [entry]), root, "task.graph", "0.10.0"))
      .resolves.toMatchObject({ artifacts: [{ suggested_name: name }] });
  });

  it("enforces finite Bundle counts, byte budgets, and portable suggested names", async () => {
    const root = await temporaryRoot();
    const bytes = Buffer.from("# output\n", "utf8");
    writeFileSync(path.join(root, "output.md"), bytes);
    const validArtifact = artifact("artifact.1", "output.md", bytes);
    const validEntry = { artifact_id: "artifact.1", role: "primary", ordinal: 0, preferred: true };

    await expect(validateArtifactBundle(
      bundle([{ ...validArtifact, suggested_name: ".." }], [validEntry]),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });

    await expect(validateArtifactBundle(
      bundle(Array.from({ length: ARTIFACT_BUNDLE_LIMITS.artifacts + 1 }, () => validArtifact), [validEntry]),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_output_limit" });

    const oneThirdOver = Math.floor(ARTIFACT_BUNDLE_LIMITS.totalBytes / 3) + 1;
    await expect(validateArtifactBundle(
      bundle([0, 1, 2].map((index) => ({
        ...validArtifact,
        artifact_id: `artifact.${index}`,
        logical_path: "missing-" + index + ".md",
        locator: `missing-${index}.md`,
        suggested_name: `missing-${index}.md`,
        size_bytes: oneThirdOver,
      })), [validEntry]),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_output_limit" });

    await expect(validateArtifactBundle(
      bundle([validArtifact], Array.from({ length: ARTIFACT_BUNDLE_LIMITS.entries + 1 }, () => validEntry)),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_output_limit" });

    await expect(validateArtifactBundle(
      bundle(
        [validArtifact],
        [validEntry],
        Array.from({ length: ARTIFACT_BUNDLE_LIMITS.relations + 1 }, () => ({
          type: "derived_from",
          source_artifact_id: "artifact.1",
          target_artifact_id: "artifact.1",
          role: "source",
        })),
      ),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_output_limit" });
  });

  it("accepts peer entries without a preferred hint and rejects multiple hints", async () => {
    const root = await temporaryRoot();
    const bytes = Buffer.from("# peer\n", "utf8");
    writeFileSync(path.join(root, "peer.md"), bytes);
    const peerArtifact = artifact("artifact.peer", "peer.md", bytes);

    await expect(validateArtifactBundle(
      bundle(
        [peerArtifact],
        [{ artifact_id: "artifact.peer", role: "section", ordinal: 0, preferred: false }],
      ),
      root,
      "task.graph",
      "0.10.0",
    )).resolves.toMatchObject({ bundle_id: "bundle.graph" });

    await expect(validateArtifactBundle(
      bundle(
        [peerArtifact],
        [
          { artifact_id: "artifact.peer", role: "primary", ordinal: 0, preferred: true },
          { artifact_id: "artifact.peer", role: "section", ordinal: 1, preferred: true },
        ],
      ),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });
  });

  it("rejects relation cycles and artifacts that are both entries and owned children", async () => {
    const root = await temporaryRoot();
    const bytesA = Buffer.from("# A\n", "utf8");
    const bytesB = Buffer.from("# B\n", "utf8");
    writeFileSync(path.join(root, "a.md"), bytesA);
    writeFileSync(path.join(root, "b.md"), bytesB);
    const artifacts = [artifact("artifact.a", "a.md", bytesA), artifact("artifact.b", "b.md", bytesB)];

    await expect(validateArtifactBundle(
      bundle(
        artifacts,
        [{ artifact_id: "artifact.a", role: "primary", ordinal: 0, preferred: true }],
        [
          { type: "derived_from", source_artifact_id: "artifact.a", target_artifact_id: "artifact.b", role: "source" },
          { type: "derived_from", source_artifact_id: "artifact.b", target_artifact_id: "artifact.a", role: "source" },
        ],
      ),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });

    await expect(validateArtifactBundle(
      bundle(
        artifacts,
        [
          { artifact_id: "artifact.a", role: "primary", ordinal: 0, preferred: true },
          { artifact_id: "artifact.b", role: "supplementary", ordinal: 1, preferred: false },
        ],
        [{
          type: "attachment_of",
          source_artifact_id: "artifact.b",
          target_artifact_id: "artifact.a",
          role: "attachment",
          ordinal: 0,
        }],
      ),
      root,
      "task.graph",
      "0.10.0",
    )).rejects.toMatchObject({ code: "cli_integrity_error" });
  });
});
