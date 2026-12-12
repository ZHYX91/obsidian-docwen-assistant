import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { linuxOwnerErrorDetails, spawnLinuxOwnedMachine, type LinuxOwner } from "./linux-native-owner";
import { validateBundleFields, validateBundlePages } from "./bundle-metadata";
import { lstat, realpath, stat } from "node:fs/promises";
import * as path from "node:path";
import { clearTimeout as cancelTimeout, setTimeout as scheduleTimeout } from "node:timers";

import packageJson from "../../package.json";
import { isUnconfirmedCleanupFailure, LocalCliError, RemoteMachineError } from "./errors";
import type { DocWenProcessCoordinator } from "./process-coordinator";
import {
  docWenChildEnvironment,
  normalizeDocWenLaunchTarget,
  type DocWenLaunchTarget,
} from "./process-launch";
import { containsMachineProtocolFrame, encodeMachineFrame, isJsonObject, MachineFrameDecoder, type JsonObject } from "./machine-framing";
import { fileIdentity, hashFileAtSize, isSafePortableFilenameSegment, sameFileIdentity } from "./output-integrity";
import {
  spawnWindowsOwnedMachineProcess,
  windowsMachineOwnerDetails,
  WINDOWS_MACHINE_OWNER_FAILURE_EXIT,
  WINDOWS_MACHINE_TARGET_NOT_FOUND_EXIT,
  WINDOWS_MACHINE_TARGET_CREATE_FAILED_EXIT,
  WINDOWS_MACHINE_OWNER_READY,
  WINDOWS_MINIMUM_DOCWEN_VERSION,
} from "./windows-machine-owner";

export type { JsonObject } from "./machine-framing";

const CLIENT_NAME = "DocWen Obsidian Assistant";
const CLIENT_VERSION = packageJson.version;
export const MACHINE_PROTOCOL = Object.freeze({ name: "docwen.machine", major: 2, minor: 0 });
export const ARTIFACT_BUNDLE_SCHEMA = "docwen.artifact_bundle.v3";
export const MINIMUM_DOCWEN_VERSION = "0.17.0";
const DEFAULT_QUERY_TIMEOUT_MS = 30_000;
const STDERR_LIMIT_BYTES = 256 * 1024;
const MAX_QUEUED_MESSAGES = 64;
const CANCELLATION_GRACE_MS = 2_000;
const CLEAN_CLOSE_GRACE_MS = 5_000;
const FORCE_KILL_WAIT_MS = 2_000;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const EXIT_WAIT_EXPIRED = Symbol("exit_wait_expired");

export const ARTIFACT_BUNDLE_LIMITS = Object.freeze({
  artifacts: 1_024,
  entries: 1_024,
  relations: 4_096,
  artifactBytes: 512 * 1024 * 1024,
  totalBytes: 1024 * 1024 * 1024,
});

export type MachineInputHandle = {
  input_id: string;
  locator: { kind: "local_path"; path: string };
  kind: "document" | "resource";
  role:
    | "source"
    | "linked_resource"
    | "bibliography"
    | "citation_style"
    | "neutral_document"
    | "numbering_export_plan";
  logical_path: string;
  media_type: string;
  size_bytes: number;
  sha256: string;
};

export type MachineTaskRequest = {
  capability_id: string;
  inputs: readonly MachineInputHandle[];
  output: {
    staging_root: { kind: "local_path"; path: string };
    staging_policy: "require_empty";
  };
  options: JsonObject;
};

export type MachineQuery = (method: string, params: JsonObject) => Promise<JsonObject>;

export type MachineCapability = {
  capability_id: string;
  operation: string;
  optimization_id?: string;
  input_shape: {
    slots: Array<{
      role:
        | "source"
        | "linked_resource"
        | "bibliography"
        | "citation_style"
        | "neutral_document"
        | "numbering_export_plan";
      kind: "document" | "resource";
      media_types: string[];
      min_items: number;
      max_items?: number;
    }>;
    undeclared_roles: "reject";
  };
  output_media_types: string[];
  output_shape: {
    cardinality: "one" | "many";
    artifact_kinds: Array<"document" | "fragment" | "resource">;
    relation_types: string[];
    atomic_bundle: true;
  };
  options_schema: JsonObject;
  availability: "available" | "limited" | "unavailable";
  dependencies: JsonObject[];
  limitations: JsonObject[];
};

export type ValidatedBundleArtifact = {
  artifact_id: string;
  kind: "document" | "fragment" | "resource";
  locator: string;
  logical_path: string;
  suggested_name: string;
  media_type: string;
  size_bytes: number;
  sha256: string;
  absolutePath: string;
};

export type ValidatedArtifactBundle = {
  schema: "docwen.artifact_bundle.v3";
  bundle_id: string;
  task_id: string;
  producer: {
    name: "DocWen";
    product_version: string;
    machine_protocol: "docwen.machine.v2";
  };
  layout_schema: "docwen.artifact_layout.v1" | "docwen.document_node.v1";
  artifacts: ValidatedBundleArtifact[];
  entries: JsonObject[];
  relations: JsonObject[];
};

export type MachineTaskCompleted = {
  taskId: string;
  plan: JsonObject;
  bundle: ValidatedArtifactBundle;
  diagnostics: JsonObject[];
  metrics: JsonObject;
};

type PendingReader = {
  resolve: (message: JsonObject) => void;
  reject: (error: Error) => void;
};

class MessageQueue {
  private readonly messages: JsonObject[] = [];
  private readonly readers: PendingReader[] = [];
  private failure: Error | null = null;

  push(message: JsonObject): void {
    if (this.failure) return;
    const reader = this.readers.shift();
    if (reader) reader.resolve(message);
    else {
      const previous = this.messages[this.messages.length - 1];
      if (previous && canReplaceProgress(previous, message)) {
        this.messages[this.messages.length - 1] = message;
        return;
      }
      if (this.messages.length >= MAX_QUEUED_MESSAGES) {
        throw outputLimitError("DocWen Machine Protocol queued too many messages.");
      }
      this.messages.push(message);
    }
  }

  fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    this.messages.splice(0);
    for (const reader of this.readers.splice(0)) reader.reject(error);
  }

  next(): Promise<JsonObject> {
    if (this.failure) return Promise.reject(this.failure);
    const message = this.messages.shift();
    if (message) return Promise.resolve(message);
    return new Promise((resolve, reject) => this.readers.push({ resolve, reject }));
  }

  drain(): JsonObject[] {
    if (this.failure) throw this.failure;
    return this.messages.splice(0);
  }

  failureError(): Error | null {
    return this.failure;
  }
}

function canReplaceProgress(previous: JsonObject, current: JsonObject): boolean {
  if (previous.method !== "task/progress" || current.method !== "task/progress") return false;
  // Both frames already belong to the same accepted task and have increasing sequence numbers.
  return (current.params as { completed: number }).completed >= (previous.params as { completed: number }).completed;
}

class MachineSession {
  private readonly queue = new MessageQueue();
  private readonly ownershipQueue = new MessageQueue();
  private windowsOwnerReady = false;
  private readonly decoder = new MachineFrameDecoder();
  private pendingReply?: { id: number; method: string };
  private pendingCancel?: { id: number; taskId: string };
  private activeTaskId?: string;
  private lastSequence = 0;
  private readonly stderr: Buffer[] = [];
  private stderrBytes = 0;
  private nextRequestId = 0;
  private normalClose = false;
  private preferredStdinFailure: Error | null = null;
  private termination: Promise<void> | null = null;
  private childProcessExited = false;
  private readonly closed: Promise<number | null>;
  private readonly processClosed: Promise<number | null>;
  readonly child: ChildProcessWithoutNullStreams;

  static async create(
    rawTarget: string | DocWenLaunchTarget,
    assertStartAllowed: () => void,
  ): Promise<MachineSession> {
    const target = normalizeDocWenLaunchTarget(rawTarget);
    assertStartAllowed();
    if (process.platform === "win32") {
      const child = await spawnWindowsOwnedMachineProcess(target, assertStartAllowed);
      return new MachineSession(target, child, true);
    }
    if (process.platform === "linux") {
      try {
        const { child, ownership } = spawnLinuxOwnedMachine(target.executable, {
          cwd: target.cwd, env: docWenChildEnvironment(), shell: false, windowsHide: true,
        });
        return new MachineSession(target, child, false, ownership);
      } catch (error) {
        if (error instanceof LocalCliError && error.code === "cli_platform_unsupported") throw error;
        throw new LocalCliError("cli_spawn_failed", "Unable to start the Linux Machine lifetime owner.", {
          ownershipState: "linux_supervisor", ...linuxOwnerErrorDetails(error),
        });
      }
    }
    throw new LocalCliError("cli_platform_unsupported", "Machine ownership requires Windows or Linux x64/arm64.", { platform: process.platform, arch: process.arch });
  }

  private constructor(
    target: DocWenLaunchTarget,
    child: ChildProcessWithoutNullStreams,
    private readonly windowsOwned: boolean,
    private readonly linuxOwnership?: LinuxOwner,
  ) {
    this.child = child;
    this.child.once("exit", () => {
      this.childProcessExited = true;
    });
    this.processClosed = new Promise((resolve) => {
      this.child.once("close", resolve);
    });
    this.closed = new Promise((resolve) => {
      this.child.once("close", resolve);
      this.child.once("error", (error) => {
        // Only the ChildProcess "exit" event is direct evidence that a
        // successfully spawned process has exited. Other "error" events are
        // stream/process failures, not ownership release evidence.
        const aliasMissing = target.mode === "automatic" && isErrno(error, "ENOENT");
        const failure = new LocalCliError(
          aliasMissing ? "cli_alias_not_found" : "cli_spawn_failed",
          aliasMissing
            ? "The DocWen application execution alias is unavailable."
            : "DocWen Machine Protocol process failed.", {
          cause: error.message,
          mode: target.mode,
          ...(this.windowsOwned ? windowsMachineOwnerDetails(this.child.pid ? "owner_runtime" : "owner_spawn", error) : {}),
          ...(this.linuxOwnership ? { ownershipState: "linux_supervisor", ...this.linuxOwnership.diagnostics } : {}),
        });
        this.fail(failure);
        resolve(null);
      });
    });
    this.child.stdin.on("error", (error) => {
      this.handleStdinError(error);
    });
    this.child.stdout.on("data", (chunk: Buffer) => {
      try {
        for (const message of this.decoder.feed(chunk)) this.receive(message);
      } catch (error) {
        this.fail(protocolError(error));
        void this.terminate().catch(() => undefined);
      }
    });
    this.child.stderr.on("data", (chunk: Buffer) => {
      const bytes = Buffer.from(chunk);
      this.stderrBytes += bytes.length;
      if (this.stderrBytes <= STDERR_LIMIT_BYTES) this.stderr.push(bytes);
      else {
        this.fail(new LocalCliError("cli_output_limit", "DocWen Machine Protocol stderr exceeded its limit."));
        void this.terminate().catch(() => undefined);
      }
      if (this.windowsOwned && !this.windowsOwnerReady && this.stderrBytes <= STDERR_LIMIT_BYTES
        && Buffer.concat(this.stderr).toString("utf8").split(/\r?\n/u).includes(WINDOWS_MACHINE_OWNER_READY)) {
        this.windowsOwnerReady = true;
        this.ownershipQueue.push({ ready: true });
      }
    });
    this.child.once("close", (code) => {
      this.ownershipQueue.fail(windowsOwnerEarlyExit(target.mode, code, Buffer.concat(this.stderr).toString("utf8")));
      try {
        this.decoder.finish();
      } catch (error) {
        this.fail(protocolError(error));
        return;
      }
      if (!this.normalClose) {
        this.fail(this.windowsOwned
          ? windowsOwnerEarlyExit(target.mode, code, Buffer.concat(this.stderr).toString("utf8"))
          : new LocalCliError("cli_protocol_error", "DocWen exited before the operation completed.", {
              exitCode: code,
            }));
      }
    });
  }

  async initialize(expectedProductVersion?: string): Promise<string> {
    if (this.windowsOwned) await this.ownershipQueue.next();
    const result = await this.rpc("initialize", {
      protocol: { ...MACHINE_PROTOCOL },
      client: { name: CLIENT_NAME, version: CLIENT_VERSION },
      features: { progress: true, cancellation: true },
    });
    const identity = { phase: "initialize", client: { name: CLIENT_NAME, version: CLIENT_VERSION }, server: result.server };
    const protocol = requiredObject(result.protocol, "initialize.protocol");
    if (
      protocol.name !== MACHINE_PROTOCOL.name
      || protocol.major !== MACHINE_PROTOCOL.major
      || protocol.minor !== MACHINE_PROTOCOL.minor
    ) {
      throw new LocalCliError("cli_incompatible_version", "DocWen Machine Protocol is incompatible.", {
        ...identity,
        incompatibility: "machine_protocol",
        sentProtocol: { ...MACHINE_PROTOCOL },
        receivedProtocol: protocolIdentity(protocol),
        client: { name: CLIENT_NAME, version: CLIENT_VERSION },
      });
    }
    if (result.artifact_bundle_schema !== ARTIFACT_BUNDLE_SCHEMA) {
      throw new LocalCliError("cli_incompatible_version", "DocWen Artifact Bundle contract is incompatible.", {
        ...identity,
        incompatibility: "artifact_bundle",
        expectedArtifactBundleSchema: ARTIFACT_BUNDLE_SCHEMA,
        actualArtifactBundleSchema: result.artifact_bundle_schema,
        client: { name: CLIENT_NAME, version: CLIENT_VERSION },
      });
    }
    const server = requiredObject(result.server, "initialize.server");
    const productVersion = requiredString(server.version, "initialize.server.version");
    if (server.name !== "DocWen") {
      throw new LocalCliError("cli_incompatible_version", "The Machine server is not DocWen.", {
        ...identity,
        incompatibility: "server_identity",
      });
    }
    const minimumVersion = this.windowsOwned ? WINDOWS_MINIMUM_DOCWEN_VERSION : MINIMUM_DOCWEN_VERSION;
    if (!meetsMinimumStableVersion(productVersion, minimumVersion)) {
      throw new LocalCliError("cli_incompatible_version", "This DocWen version is older than the supported minimum.", {
        ...identity,
        incompatibility: "product_version",
        minimumProductVersion: minimumVersion,
        actualProductVersion: productVersion,
      });
    }
    if (expectedProductVersion !== undefined && productVersion !== expectedProductVersion) {
      throw new LocalCliError("cli_incompatible_version", "The DocWen product version does not match the expected candidate.", {
        ...identity,
        incompatibility: "product_version",
        expectedProductVersion,
        actualProductVersion: productVersion,
      });
    }
    return productVersion;
  }

  async query(method: string, params: JsonObject): Promise<JsonObject> {
    const timer = scheduleTimeout(() => {
      this.fail(new LocalCliError("cli_timeout", "DocWen Machine query timed out.", { timeoutMs: DEFAULT_QUERY_TIMEOUT_MS }));
      void this.terminate().catch(() => undefined);
    }, DEFAULT_QUERY_TIMEOUT_MS);
    try {
      return await this.rpc(method, params);
    } finally {
      cancelTimeout(timer);
    }
  }

  async rpc(method: string, params: JsonObject): Promise<JsonObject> {
    if (this.pendingReply) throw protocolError("a Machine request is already pending");
    const id = ++this.nextRequestId;
    this.pendingReply = { id, method };
    this.send({ jsonrpc: "2.0", id, method, params });
    const message = await this.queue.next();
    if (isJsonObject(message.error)) {
      const remote = remoteRpcError(message.error);
      if (method === "initialize" && remote.code === "incompatible_protocol") {
        throw new LocalCliError("cli_incompatible_version", "DocWen Machine Protocol is incompatible.", {
          ...remote.details,
          phase: "initialize",
          incompatibility: "machine_protocol",
          sentProtocol: { ...MACHINE_PROTOCOL },
          client: { name: CLIENT_NAME, version: CLIENT_VERSION },
        });
      }
      throw remote;
    }
    return requiredObject(message.result, `${method}.result`);
  }

  private receive(message: JsonObject): void {
    if (message.jsonrpc !== "2.0") throw protocolError("invalid JSON-RPC envelope");
    if ("id" in message) {
      if (!this.receiveResponse(message)) return;
    } else {
      this.receiveNotification(message);
    }
    this.queue.push(message);
  }

  /** Consume a cancellation acknowledgement locally; forward ordinary replies to the RPC caller. */
  private receiveResponse(message: JsonObject): boolean {
    if (Object.keys(message).some(key => !["id", "jsonrpc", "result", "error"].includes(key))
      || ("error" in message) === ("result" in message)) throw protocolError("invalid JSON-RPC response");

    if (this.pendingCancel && message.id === this.pendingCancel.id) {
      const ack = requiredObject(message.result, "task/cancel.result");
      if (ack.task_id !== this.pendingCancel.taskId
        || (ack.state !== "cancellation_requested" && ack.state !== "already_terminal" && ack.state !== "not_found")
        || Object.keys(ack).some(key => key !== "task_id" && key !== "state")) {
        throw protocolError("invalid cancellation acknowledgement");
      }
      this.pendingCancel = undefined;
      return false;
    }
    const request = this.pendingReply;
    if (!request || message.id !== request.id) throw protocolError("unexpected JSON-RPC response");
    this.pendingReply = undefined;
    if (request.method === "task/execute" && isJsonObject(message.result) && message.result.state === "accepted") {
      this.activeTaskId = requiredString(message.result.task_id, "task/execute.task_id");
    }
    return true;
  }

  private receiveNotification(message: JsonObject): void {
    if (!this.activeTaskId || Object.keys(message).some(key => !["jsonrpc", "method", "params"].includes(key))) {
      throw protocolError("unexpected task notification");
    }
    const params = requiredObject(message.params, "notification.params");
    if (params.task_id !== this.activeTaskId) throw protocolError("notification task id does not match acceptance");
    const sequence = requiredInteger(params.sequence, "notification.sequence");
    if (sequence <= this.lastSequence) throw protocolError("notification sequence is not strictly monotonic");
    this.lastSequence = sequence;
    if (message.method === "task/progress") {
      if (params.phase !== "conversion" || params.total !== 100 || params.unit !== "percent"
        || typeof params.completed !== "number" || !Number.isInteger(params.completed) || params.completed < 0 || params.completed > 100
        || (params.message !== undefined && (typeof params.message !== "string" || !/^[\s\S]{1,31}$/u.test(params.message)))
        || Object.keys(params).some(key => !["task_id", "sequence", "phase", "completed", "total", "unit", "message"].includes(key))) {
        throw protocolError("invalid task progress");
      }
      return;
    }
    if (message.method !== "task/failed" && message.method !== "task/cancelled" && message.method !== "task/completed") {
      throw protocolError("unexpected Machine notification");
    }
    this.activeTaskId = undefined;
  }

  nextMessage(): Promise<JsonObject> {
    return this.queue.next();
  }

  requestCancellation(taskId: string, failure: Error): void {
    this.pendingCancel = { id: ++this.nextRequestId, taskId };
    this.send({
      jsonrpc: "2.0",
      id: this.pendingCancel.id,
      method: "task/cancel",
      params: { task_id: taskId },
    }, failure);
  }

  fail(error: Error): void {
    this.queue.fail(error);
    this.ownershipQueue.fail(error);
  }

  throwIfFailed(): void {
    const failure = this.queue.failureError();
    if (failure) throw failure;
  }

  async close(): Promise<void> {
    this.normalClose = true;
    this.child.stdin.end();
    const closeResult = await waitForExit(this.closed, CLEAN_CLOSE_GRACE_MS);
    if (closeResult === EXIT_WAIT_EXPIRED) {
      await this.terminate();
      throw new LocalCliError("cli_cleanup_failed", "DocWen did not exit after its stdin was closed.", { cleanupState: "confirmed" });
    }
    const code = closeResult;
    if (this.linuxOwnership) await this.confirmLinuxOwnership();
    const terminalFailure = this.queue.failureError();
    if (terminalFailure) throw terminalFailure;
    if (this.queue.drain().length > 0) {
      throw protocolError("unexpected messages after the operation completed");
    }
    if (this.windowsOwned && code === WINDOWS_MACHINE_OWNER_FAILURE_EXIT) {
      throw windowsOwnerCleanupUnconfirmed("The Windows Machine lifetime owner failed during normal shutdown.");
    }
    const stderr = Buffer.concat(this.stderr);
    this.stderr.length = 0;
    if (code !== 0) {
      throw new LocalCliError("cli_protocol_error", "DocWen Machine Protocol exited with an error.", {
        exitCode: code,
        stderr: this.windowsOwned
          ? stderr.toString("utf8").replace(/^DOCWEN_PROCESS_OWNER_READY:1\r?\n/mu, "")
          : stderr.toString("utf8"),
      });
    }
    if (containsMachineProtocolFrame(stderr)) {
      throw new LocalCliError("cli_protocol_error", "DocWen Machine Protocol wrote a protocol frame to stderr.");
    }
  }

  terminate(): Promise<void> {
    this.termination ??= this.terminateOnce();
    return this.termination;
  }

  private async terminateOnce(): Promise<void> {
    this.normalClose = true;
    if (this.linuxOwnership) {
      this.linuxOwnership.stop();
      this.child.stdin.destroy();
      await this.confirmLinuxOwnership();
      if (await waitForExit(this.processClosed, FORCE_KILL_WAIT_MS) === EXIT_WAIT_EXPIRED) {
        throw new LocalCliError("cli_cleanup_failed", "Linux Machine owner did not exit after cleanup.", {
          cleanupState: "unconfirmed", ownershipState: "linux_supervisor",
        });
      }
      return;
    }
    if (this.windowsOwned) {
      this.child.stdin.destroy();
      const alreadyExited = this.childProcessExited
        || this.child.exitCode !== null
        || this.child.signalCode !== null;
      if (!alreadyExited) {
        try {
          this.child.kill("SIGKILL");
        } catch {
          // The owner may already be exiting before Node delivers exit/close.
          // A failed signal is not proof that the process remains alive.
        }
      }
      // A process error can settle the transport promise without releasing the
      // Job owner. Require its actual close event within the cleanup deadline.
      const closeResult = await waitForExit(this.processClosed, FORCE_KILL_WAIT_MS);
      if (closeResult === EXIT_WAIT_EXPIRED) {
        throw windowsOwnerCleanupUnconfirmed("Windows Machine lifetime-owner cleanup did not settle.");
      }
      if (closeResult === WINDOWS_MACHINE_OWNER_FAILURE_EXIT) {
        throw windowsOwnerCleanupUnconfirmed("The Windows Machine lifetime owner failed during cleanup.");
      }
      return;
    }
    throw new LocalCliError("cli_cleanup_failed", "Machine lifetime ownership is missing.", { cleanupState: "unconfirmed" });
  }

  private async confirmLinuxOwnership(): Promise<void> {
    let timer: ReturnType<typeof scheduleTimeout> | undefined;
    try {
      await Promise.race([
        this.linuxOwnership!.completion,
        new Promise<never>((_resolve, reject) => {
          timer = scheduleTimeout(() => reject(new Error("Linux owner cleanup deadline exceeded.")), 2_500);
        }),
      ]);
    } catch {
      throw new LocalCliError("cli_cleanup_failed", "Linux Machine lifetime ownership could not be confirmed.", {
        cleanupState: "unconfirmed", ownershipState: "linux_supervisor", ...this.linuxOwnership?.diagnostics,
      });
    } finally {
      if (timer) cancelTimeout(timer);
    }
  }

  private send(message: JsonObject, writeFailure?: Error): void {
    const failure = this.queue.failureError();
    if (failure) throw failure;
    if (
      this.child.stdin.destroyed
      || this.child.stdin.writableEnded
      || this.child.stdin.writableFinished
      || !this.child.stdin.writable
    ) {
      const closedFailure = writeFailure ?? protocolError("DocWen stdin is closed");
      this.fail(closedFailure);
      void this.terminate().catch(() => undefined);
      throw closedFailure;
    }
    const frame = encodeMachineFrame(message);
    if (writeFailure) this.preferredStdinFailure = writeFailure;
    try {
      this.child.stdin.write(frame, (error) => {
        if (error) {
          this.handleStdinError(error, writeFailure);
        } else if (writeFailure && this.preferredStdinFailure === writeFailure) {
          this.preferredStdinFailure = null;
        }
      });
    } catch (error) {
      throw this.handleStdinError(error, writeFailure);
    }
  }

  private handleStdinError(error: unknown, preferredFailure?: Error): Error {
    const failure = preferredFailure ?? this.preferredStdinFailure ?? stdinWriteError(error);
    if (preferredFailure || this.preferredStdinFailure === failure) this.preferredStdinFailure = null;
    this.fail(failure);
    void this.terminate().catch(() => undefined);
    return failure;
  }
}

export type MachineShutdownStatus = "settled" | "cleanup_failed" | "deadline_exceeded";

export class DocWenMachineClient {
  private readonly activeSessions = new Set<MachineSession>();
  private readonly pendingRequests = new Set<Promise<void>>();
  private disposed = false;
  private blockedCleanupError: LocalCliError | null = null;
  private readonly shutdown = new AbortController();

  constructor(
    private readonly resolveBinaryPath: () => string | DocWenLaunchTarget,
    private readonly resolveLocale: () => string,
    private readonly expectedProductVersion?: string,
    private readonly processCoordinator?: DocWenProcessCoordinator,
  ) {}

  locale(): string {
    return this.resolveLocale();
  }

  query(method: string, params: JsonObject, signal?: AbortSignal, timeoutMs = DEFAULT_QUERY_TIMEOUT_MS): Promise<JsonObject> {
    return this.withSession(signal, timeoutMs, async (session) => session.rpc(method, params));
  }

  queryWithProductVersion(
    method: string,
    params: JsonObject,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_QUERY_TIMEOUT_MS,
  ): Promise<{ result: JsonObject; productVersion: string }> {
    return this.withSession(signal, timeoutMs, async (session, _setTaskId, productVersion) => ({
      result: await session.rpc(method, params),
      productVersion,
    }));
  }

  runTask(
    requestOrPrepare: MachineTaskRequest | ((query: MachineQuery) => Promise<MachineTaskRequest>),
    signal?: AbortSignal,
    timeoutMs = 10 * 60_000,
  ): Promise<MachineTaskCompleted> {
    return this.withSession(signal, timeoutMs, async (session, setTaskId, productVersion) => {
      const request = typeof requestOrPrepare === "function"
        ? await requestOrPrepare((method, params) => session.query(method, params))
        : requestOrPrepare;
      const plan = await session.rpc("task/plan", request);
      const planId = requiredString(plan.plan_id, "task/plan.plan_id");
      const acceptance = await session.rpc("task/execute", { plan_id: planId });
      const taskId = requiredString(acceptance.task_id, "task/execute.task_id");
      if (acceptance.state !== "accepted") throw protocolError("task/execute did not accept the task");
      setTaskId(taskId);
      while (true) {
        const message = await session.nextMessage();
        const params = requiredObject(message.params, "notification.params");
        if (message.method === "task/progress") continue;
        if (message.method === "task/failed") throw remoteTaskError(params);
        if (message.method === "task/cancelled") {
          throw new LocalCliError("cli_cancelled", "DocWen task was cancelled.");
        }
        if (message.method !== "task/completed") throw protocolError("unexpected Machine notification");
        if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen task was cancelled.");
        const bundle = await validateArtifactBundle(
          params.bundle,
          request.output.staging_root.path,
          taskId,
          productVersion,
          () => {
            session.throwIfFailed();
            if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen task was cancelled.");
          },
        );
        const diagnostics = jsonObjectArray(params.diagnostics, "terminal.diagnostics");
        const artifactIds = new Set(bundle.artifacts.map(artifact => artifact.artifact_id));
        if (diagnostics.some(item => item.artifact_id !== undefined && !artifactIds.has(requiredString(item.artifact_id, "diagnostic.artifact_id")))) {
          throw protocolError("terminal diagnostic refers to an unknown artifact");
        }
        return {
          taskId,
          plan,
          bundle,
          diagnostics,
          metrics: requiredObject(params.metrics, "terminal.metrics"),
        };
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopSessions();
  }

  shutdownSessions(timeoutMs = 10_000): Promise<MachineShutdownStatus> | null {
    this.stopSessions();
    if (this.pendingRequests.size === 0) {
      return this.blockedCleanupError ? Promise.resolve("cleanup_failed") : null;
    }
    let timer: ReturnType<typeof scheduleTimeout> | undefined;
    const deadline = new Promise<"deadline_exceeded">((resolve) => {
      timer = scheduleTimeout(() => resolve("deadline_exceeded"), timeoutMs);
    });
    const settled = Promise.all(this.pendingRequests).then((): MachineShutdownStatus =>
      this.blockedCleanupError ? "cleanup_failed" : "settled");
    return Promise.race([settled, deadline]).finally(() => cancelTimeout(timer));
  }

  private stopSessions(): void {
    if (this.shutdown.signal.aborted) return;
    this.shutdown.abort();
    for (const session of this.activeSessions) {
      session.fail(new LocalCliError("cli_cancelled", "DocWen operation was cancelled during plugin unload."));
      void session.terminate().catch(() => undefined);
    }
  }

  private async withSession<T>(
    signal: AbortSignal | undefined,
    timeoutMs: number,
    body: (session: MachineSession, setTaskId: (taskId: string) => void, productVersion: string) => Promise<T>,
  ): Promise<T> {
    if (this.disposed) throw new LocalCliError("cli_spawn_failed", "DocWen client has been disposed.");
    if (this.shutdown.signal.aborted) {
      throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled during plugin unload.");
    }
    // Admission owns the request before the queue or spawn can hand it off.
    let finish!: () => void;
    const settled = new Promise<void>((resolve) => { finish = resolve; });
    this.pendingRequests.add(settled);
    const deadline = performance.now() + timeoutMs;
    const run = (): Promise<T> => this.withUncoordinatedSession(signal, timeoutMs, deadline, body);
    try {
      return await (this.processCoordinator ? this.processCoordinator.run(run, [signal, this.shutdown.signal], timeoutMs) : run());
    } catch (error) {
      if (isUnconfirmedCleanupFailure(error)) this.blockedCleanupError ??= error;
      throw error;
    } finally {
      this.pendingRequests.delete(settled);
      finish();
    }
  }

  private async withUncoordinatedSession<T>(
    signal: AbortSignal | undefined,
    timeoutMs: number,
    deadline: number,
    body: (
      session: MachineSession,
      setTaskId: (taskId: string) => void,
      productVersion: string,
    ) => Promise<T>,
  ): Promise<T> {
    if (this.disposed) throw new LocalCliError("cli_spawn_failed", "DocWen client has been disposed.");
    if (this.blockedCleanupError) throw this.blockedCleanupError;
    if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled.");
    const timeoutError = () => new LocalCliError("cli_timeout", "DocWen Machine Protocol timed out.", { timeoutMs });
    const assertStartAllowed = (): void => {
      if (this.blockedCleanupError) throw this.blockedCleanupError;
      if (this.shutdown.signal.aborted) {
        throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled during plugin unload.");
      }
      if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled.");
      if (performance.now() >= deadline) throw timeoutError();
    };
    const session = await MachineSession.create(
      this.resolveBinaryPath(),
      assertStartAllowed,
    );
    this.activeSessions.add(session);
    let taskId: string | null = null;
    let timedOut = false;
    let abortHandled = false;
    let cancellationTimer: ReturnType<typeof scheduleTimeout> | null = null;
    const timer = scheduleTimeout(() => {
      timedOut = true;
      session.fail(timeoutError());
      void session.terminate().catch(() => undefined);
    }, Math.max(0, Math.ceil(deadline - performance.now())));
    const onAbort = (): void => {
      if (abortHandled || timedOut) return;
      abortHandled = true;
      cancelTimeout(timer);
      const cancellation = new LocalCliError("cli_cancelled", "DocWen operation was cancelled.");
      if (taskId) {
        try {
          session.requestCancellation(taskId, cancellation);
        } catch {
          session.fail(cancellation);
          void session.terminate().catch(() => undefined);
          return;
        }
        cancellationTimer = scheduleTimeout(() => {
          session.fail(cancellation);
          void session.terminate().catch(() => undefined);
        }, CANCELLATION_GRACE_MS);
      } else {
        session.fail(cancellation);
        void session.terminate().catch(() => undefined);
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    try {
      assertStartAllowed();
      const productVersion = await session.initialize(this.expectedProductVersion);
      if (this.shutdown.signal.aborted) {
        throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled during plugin unload.");
      }
      if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled.");
      const result = await body(session, (value) => { taskId = value; }, productVersion);
      if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled.");
      await session.close();
      session.throwIfFailed();
      if (this.shutdown.signal.aborted) {
        throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled during plugin unload.");
      }
      if (signal?.aborted) throw new LocalCliError("cli_cancelled", "DocWen operation was cancelled.");
      if (timedOut || performance.now() >= deadline) throw timeoutError();
      return result;
    } catch (error) {
      const primary = timedOut ? timeoutError() : error;
      if (isUnconfirmedCleanupFailure(primary)) this.blockedCleanupError = primary;
      try {
        await session.terminate();
      } catch (cleanupError) {
        this.blockedCleanupError = isUnconfirmedCleanupFailure(cleanupError)
          ? cleanupError : new LocalCliError("cli_cleanup_failed", "Unable to confirm DocWen process cleanup.", { cleanupState: "unconfirmed" });
        if (cleanupError === primary) throw primary;
        if (
          cleanupError instanceof LocalCliError
          && cleanupError.code === "cli_cleanup_failed"
          && cleanupError.details.cleanupState === "unconfirmed"
        ) {
          throw new LocalCliError("cli_cleanup_failed", cleanupError.message, {
            ...cleanupError.details,
            primaryCode: primary instanceof LocalCliError ? primary.code : undefined,
            ...(primary instanceof LocalCliError ? {
              primaryPhase: primary.details.phase,
              primarySystemCode: primary.details.systemCode,
            } : {}),
          });
        }
        throw new LocalCliError("cli_cleanup_failed", "Unable to clean up the DocWen process tree.", {
          primaryCode: primary instanceof LocalCliError ? primary.code : undefined,
          primaryCause: errorMessage(primary),
          cleanupCause: errorMessage(cleanupError),
        });
      }
      throw primary;
    } finally {
      cancelTimeout(timer);
      if (cancellationTimer) cancelTimeout(cancellationTimer);
      signal?.removeEventListener("abort", onAbort);
      this.activeSessions.delete(session);
    }
  }
}

export async function validateArtifactBundle(
  value: unknown,
  stagingRoot: string,
  taskId: string,
  productVersion: string,
  assertActive?: () => void,
): Promise<ValidatedArtifactBundle> {
  assertActive?.();
  const bundle = requiredObject(value, "bundle");
  validateBundleFields(bundle, protocolError);
  if (
    bundle.schema !== "docwen.artifact_bundle.v3"
    || bundle.task_id !== taskId
  ) {
    throw integrityError("Artifact Bundle schema or task identity is invalid.");
  }
  const layoutSchema = bundle.layout_schema;
  if (
    layoutSchema !== "docwen.artifact_layout.v1"
    && layoutSchema !== "docwen.document_node.v1"
  ) {
    throw integrityError("Artifact Bundle layout schema is invalid.");
  }
  const validatedLayoutSchema = layoutSchema;
  const producer = requiredObject(bundle.producer, "bundle.producer");
  if (
    producer.name !== "DocWen"
    || producer.machine_protocol !== "docwen.machine.v2"
    || producer.product_version !== productVersion
  ) {
    throw integrityError("Artifact Bundle producer identity is invalid.");
  }
  const rawArtifacts = objectArray(bundle.artifacts, "bundle.artifacts");
  if (rawArtifacts.length === 0) throw integrityError("Artifact Bundle is empty.");
  if (rawArtifacts.length > ARTIFACT_BUNDLE_LIMITS.artifacts) {
    throw outputLimitError("Artifact Bundle contains too many artifacts.", {
      actual: rawArtifacts.length,
      limit: ARTIFACT_BUNDLE_LIMITS.artifacts,
    });
  }
  let totalArtifactBytes = 0;
  for (const raw of rawArtifacts) {
    const artifactId = requiredString(raw.artifact_id, "artifact.artifact_id");
    const sizeBytes = requiredInteger(raw.size_bytes, "artifact.size_bytes");
    if (sizeBytes > ARTIFACT_BUNDLE_LIMITS.artifactBytes) {
      throw outputLimitError("Artifact exceeds the per-file byte limit.", {
        artifactId,
        actual: sizeBytes,
        limit: ARTIFACT_BUNDLE_LIMITS.artifactBytes,
      });
    }
    if (totalArtifactBytes > ARTIFACT_BUNDLE_LIMITS.totalBytes - sizeBytes) {
      throw outputLimitError("Artifact Bundle exceeds the total byte limit.", {
        limit: ARTIFACT_BUNDLE_LIMITS.totalBytes,
      });
    }
    totalArtifactBytes += sizeBytes;
  }
  validateBundlePages(bundle, integrityError);
  const root = await realpath(stagingRoot);
  const artifactIds = new Set<string>();
  const artifactLocators = new Set<string>();
  const artifacts: ValidatedBundleArtifact[] = [];
  for (const raw of rawArtifacts) {
    assertActive?.();
    const artifactId = requiredString(raw.artifact_id, "artifact.artifact_id");
    if (artifactIds.has(artifactId)) throw integrityError("Artifact Bundle contains duplicate artifact ids.");
    artifactIds.add(artifactId);
    const kind = raw.kind;
    if (kind !== "document" && kind !== "fragment" && kind !== "resource") {
      throw integrityError("Artifact Bundle contains an invalid artifact kind.");
    }
    const locator = safeLocator(raw.locator);
    if (artifactLocators.has(locator)) throw integrityError("Artifact Bundle contains duplicate locators.");
    artifactLocators.add(locator);
    const suggestedName = safeSuggestedName(raw.suggested_name);
    const logicalPath = safeLogicalPath(raw.logical_path);
    const mediaType = requiredString(raw.media_type, "artifact.media_type");
    const sizeBytes = requiredInteger(raw.size_bytes, "artifact.size_bytes");
    const sha256 = requiredString(raw.sha256, "artifact.sha256");
    if (!SHA256_PATTERN.test(sha256)) throw integrityError("Artifact sha256 is invalid.");
    const absolutePath = path.resolve(root, ...locator.split("/"));
    if (!isPathWithin(root, absolutePath)) throw integrityError("Artifact locator escapes staging.");
    const fileInfo = await lstat(absolutePath, { bigint: true });
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) throw integrityError("Artifact is not a regular file.");
    const canonicalPath = await realpath(absolutePath);
    if (!isPathWithin(root, canonicalPath)) throw integrityError("Artifact resolves outside staging.");
    const actual = await stat(canonicalPath, { bigint: true });
    if (actual.size !== BigInt(sizeBytes)) throw integrityError("Artifact size does not match its manifest.");
    const digest = await hashFileAtSize(canonicalPath, sizeBytes, assertActive,
      (change) => integrityError(`Artifact ${change} while it was being hashed.`));
    if (digest !== sha256) throw integrityError("Artifact sha256 does not match its content.");
    const finalInfo = await lstat(absolutePath, { bigint: true });
    const finalCanonicalPath = await realpath(absolutePath);
    if (
      !finalInfo.isFile()
      || finalInfo.isSymbolicLink()
      || !sameFileIdentity(fileIdentity(fileInfo), fileIdentity(finalInfo))
      || !sameCanonicalPath(canonicalPath, finalCanonicalPath)
    ) {
      throw integrityError("Artifact identity changed during validation.");
    }
    artifacts.push({
      artifact_id: artifactId,
      kind,
      locator,
      logical_path: logicalPath,
      suggested_name: suggestedName,
      media_type: mediaType,
      size_bytes: sizeBytes,
      sha256,
      absolutePath: canonicalPath,
    });
  }
  const entries = objectArray(bundle.entries, "bundle.entries");
  if (entries.length === 0) throw integrityError("Artifact Bundle has no entries.");
  if (entries.length > ARTIFACT_BUNDLE_LIMITS.entries) {
    throw outputLimitError("Artifact Bundle contains too many entries.", {
      actual: entries.length,
      limit: ARTIFACT_BUNDLE_LIMITS.entries,
    });
  }
  const preferred = entries.filter((entry) => entry.preferred === true);
  if (preferred.length > 1) throw integrityError("Artifact Bundle has more than one preferred entry.");
  const entryIds = new Set<string>();
  const entryOrdinals = new Set<number>();
  for (const entry of entries) {
    const artifactId = requiredString(entry.artifact_id, "entry.artifact_id");
    if (!artifactIds.has(artifactId)) throw integrityError("Bundle entry references an unknown artifact.");
    const ordinal = requiredInteger(entry.ordinal, "entry.ordinal");
    if (entryIds.has(artifactId) || entryOrdinals.has(ordinal)) {
      throw integrityError("Artifact Bundle contains duplicate entries or entry ordinals.");
    }
    entryIds.add(artifactId);
    entryOrdinals.add(ordinal);
    if (typeof entry.preferred !== "boolean") throw integrityError("Bundle entry preferred flag is invalid.");
    const role = requiredString(entry.role, "entry.role");
    if (!["primary", "supplementary", "ocr_page", "section", "worksheet", "image", "original"].includes(role)) {
      throw integrityError("Bundle entry role is invalid.");
    }
    const artifact = artifacts.find((item) => item.artifact_id === artifactId)!;
    if (role === "ocr_page" && artifact.kind !== "fragment") throw integrityError("ocr_page entry is not a fragment.");
    if (role === "section" && artifact.kind !== "document" && artifact.kind !== "fragment") {
      throw integrityError("section entry is not a document or fragment.");
    }
    if (role === "image" && artifact.kind !== "resource") throw integrityError("image entry is not a resource.");
  }
  const relations = objectArray(bundle.relations, "bundle.relations");
  if (relations.length > ARTIFACT_BUNDLE_LIMITS.relations) {
    throw outputLimitError("Artifact Bundle contains too many relations.", {
      actual: relations.length,
      limit: ARTIFACT_BUNDLE_LIMITS.relations,
    });
  }
  const relationKeys = new Set<string>();
  const structuralOwners = new Set<string>();
  const orderedSlots = new Set<string>();
  const adjacency = new Map(artifacts.map((artifact) => [artifact.artifact_id, new Set<string>()]));
  const directed = new Map(artifacts.map((artifact) => [artifact.artifact_id, new Set<string>()]));
  const relationRoles: Record<string, readonly string[]> = {
    attachment_of: ["attachment"],
    fragment_of: ["ocr_page", "ocr_text", "section", "worksheet"],
    resource_of: ["image", "original", "preview", "worksheet", "manifest"],
    derived_from: ["source", "original"],
  };
  for (const relation of relations) {
    const type = requiredString(relation.type, "relation.type");
    const sourceId = requiredString(relation.source_artifact_id, "relation.source_artifact_id");
    const targetId = requiredString(relation.target_artifact_id, "relation.target_artifact_id");
    const role = requiredString(relation.role, "relation.role");
    if (!["attachment_of", "fragment_of", "resource_of", "derived_from"].includes(type)) {
      throw integrityError("Bundle relation type is invalid.");
    }
    if (!relationRoles[type].includes(role)) throw integrityError("Bundle relation role is invalid.");
    if (!artifactIds.has(sourceId) || !artifactIds.has(targetId) || sourceId === targetId) {
      throw integrityError("Bundle relation graph is invalid.");
    }
    const ordinal = relation.ordinal === undefined
      ? null
      : requiredInteger(relation.ordinal, "relation.ordinal");
    if ((type === "attachment_of" || type === "fragment_of") && ordinal === null) {
      throw integrityError("Ordered Bundle relation is missing an ordinal.");
    }
    const key = `${type}\u0000${sourceId}\u0000${targetId}\u0000${role}\u0000${String(ordinal)}`;
    if (relationKeys.has(key)) throw integrityError("Artifact Bundle contains duplicate relations.");
    relationKeys.add(key);
    const source = artifacts.find((item) => item.artifact_id === sourceId)!;
    const target = artifacts.find((item) => item.artifact_id === targetId)!;
    if (type === "attachment_of" && (source.kind !== "document" || target.kind !== "document")) {
      throw integrityError("attachment_of relation kinds are invalid.");
    }
    if (type === "fragment_of" && (source.kind !== "fragment" || target.kind !== "document")) {
      throw integrityError("fragment_of relation kinds are invalid.");
    }
    const manifestResourceOwner = role === "manifest"
      && source.media_type === "application/vnd.docwen.document-node+json"
      && source.suggested_name === "docwen-node.json"
      && target.kind === "resource"
      && entries.some((entry) => entry.artifact_id === targetId && entry.preferred);
    if (type === "resource_of" && (
      source.kind !== "resource" || (target.kind !== "document" && target.kind !== "fragment" && !manifestResourceOwner)
    )) {
      throw integrityError("resource_of relation kinds are invalid.");
    }
    if (type !== "derived_from") {
      if (structuralOwners.has(sourceId) || entryIds.has(sourceId)) {
        throw integrityError("Artifact has multiple roots or structural owners.");
      }
      structuralOwners.add(sourceId);
    }
    if (ordinal !== null && !(type === "fragment_of" && role === "ocr_page")) {
      const slot = `${type}\u0000${targetId}\u0000${ordinal}`;
      if (orderedSlots.has(slot)) throw integrityError("Bundle relation ordinal is duplicated.");
      orderedSlots.add(slot);
    }
    adjacency.get(sourceId)!.add(targetId);
    adjacency.get(targetId)!.add(sourceId);
    directed.get(sourceId)!.add(targetId);
  }
  const visitedForCycle = new Set<string>();
  const visit = (artifactId: string, active: Set<string>): void => {
    if (active.has(artifactId)) throw integrityError("Artifact Bundle relation graph contains a cycle.");
    if (visitedForCycle.has(artifactId)) return;
    active.add(artifactId);
    for (const targetId of directed.get(artifactId)!) visit(targetId, active);
    active.delete(artifactId);
    visitedForCycle.add(artifactId);
  };
  for (const artifactId of artifactIds) visit(artifactId, new Set());
  const reachable = new Set(entryIds);
  const pending = [...entryIds];
  while (pending.length > 0) {
    const artifactId = pending.pop()!;
    for (const neighbor of adjacency.get(artifactId)!) {
      if (reachable.has(neighbor)) continue;
      reachable.add(neighbor);
      pending.push(neighbor);
    }
  }
  if (reachable.size !== artifacts.length) throw integrityError("Artifact Bundle contains unreachable artifacts.");
  return {
    schema: bundle.schema,
    bundle_id: requiredString(bundle.bundle_id, "bundle.bundle_id"),
    task_id: taskId,
    producer: {
      name: "DocWen",
      product_version: producer.product_version,
      machine_protocol: "docwen.machine.v2",
    },
    layout_schema: validatedLayoutSchema,
    artifacts,
    entries,
    relations,
  };
}

function safeLogicalPath(value: unknown): string {
  const logicalPath = requiredString(value, "artifact.logical_path");
  if (
    logicalPath.includes("\\")
    || logicalPath.startsWith("/")
    || logicalPath.endsWith("/")
    || Buffer.byteLength(logicalPath, "utf8") > 4_096
  ) {
    throw integrityError("Artifact logical_path is not a portable relative path.");
  }
  const segments = logicalPath.split("/");
  if (segments.some((segment) => !isSafePortableFilenameSegment(segment))) {
    throw integrityError("Artifact logical_path contains an unsafe segment.");
  }
  return logicalPath;
}

function safeLocator(value: unknown): string {
  const locator = requiredString(value, "artifact.locator");
  if (
    locator.includes("\\")
    || locator.startsWith("/")
    || locator.endsWith("/")
    || Buffer.byteLength(locator, "utf8") > 4_096
  ) {
    throw integrityError("Artifact locator is not a portable relative path.");
  }
  const segments = locator.split("/");
  if (segments.some((segment) => !isSafePortableFilenameSegment(segment))) {
    throw integrityError("Artifact locator contains an unsafe segment.");
  }
  return locator;
}

function safeSuggestedName(value: unknown): string {
  const filename = requiredString(value, "artifact.suggested_name");
  if (
    path.basename(filename) !== filename
    || filename.includes("\\")
    || filename.includes("/")
    || !isSafePortableFilenameSegment(filename)
  ) {
    throw integrityError("Artifact suggested_name must be a safe portable filename.");
  }
  return filename;
}

function protocolIdentity(value: unknown): JsonObject {
  if (!isJsonObject(value)) return {};
  const identity: JsonObject = {};
  if (typeof value.name === "string" && value.name.length <= 128) identity.name = value.name;
  if (Number.isSafeInteger(value.major)) identity.major = value.major;
  if (Number.isSafeInteger(value.minor)) identity.minor = value.minor;
  return identity;
}

function requiredObject(value: unknown, field: string): JsonObject {
  if (!isJsonObject(value)) throw protocolError(`DocWen response is missing ${field}.`);
  return value;
}

function objectArray(value: unknown, field: string): JsonObject[] {
  if (!Array.isArray(value) || value.some((item) => !isJsonObject(item))) {
    throw protocolError(`DocWen response is missing ${field}.`);
  }
  return value as JsonObject[];
}

function jsonObjectArray(value: unknown, field: string): JsonObject[] {
  return objectArray(value, field);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) throw protocolError(`DocWen response is missing ${field}.`);
  return value;
}

function requiredInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw protocolError(`DocWen response has invalid ${field}.`);
  return value as number;
}

function protocolError(error: unknown): LocalCliError {
  return error instanceof LocalCliError
    ? error
    : new LocalCliError("cli_protocol_error", "DocWen Machine Protocol returned invalid data.", {
      cause: errorMessage(error),
    });
}

function integrityError(message: string): LocalCliError {
  return new LocalCliError("cli_integrity_error", message);
}

function outputLimitError(message: string, details: Record<string, unknown> = {}): LocalCliError {
  return new LocalCliError("cli_output_limit", message, details);
}

function remoteRpcError(error: JsonObject): RemoteMachineError {
  const data = isJsonObject(error.data) ? error.data : {};
  return new RemoteMachineError(
    "protocol",
    typeof data.code === "string" ? data.code : `rpc.${String(error.code)}`,
    typeof data.message === "string"
      ? data.message
      : typeof error.message === "string"
        ? error.message
        : "DocWen request failed.",
    false,
    data,
  );
}

function remoteTaskError(params: JsonObject): RemoteMachineError {
  const error = requiredObject(params.error, "terminal.error");
  return new RemoteMachineError(
    typeof error.category === "string" ? error.category : "conversion_failed",
    typeof error.code === "string" ? error.code : "conversion_failed",
    typeof error.message === "string" ? error.message : "DocWen task failed.",
    error.retryable === true,
    isJsonObject(error.details) ? error.details : {},
  );
}

function waitForExit(
  closed: Promise<number | null>,
  timeoutMs: number,
): Promise<number | null | typeof EXIT_WAIT_EXPIRED> {
  return new Promise((resolve) => {
    const timer = scheduleTimeout(() => resolve(EXIT_WAIT_EXPIRED), timeoutMs);
    void closed.then((code) => {
      cancelTimeout(timer);
      resolve(code);
    });
  });
}


function windowsOwnerEarlyExit(
  mode: DocWenLaunchTarget["mode"],
  exitCode: number | null,
  stderr: string,
): LocalCliError {
  const createError = /^DOCWEN_OWNER_CREATE_ERROR:(0|[1-9]\d{0,9})\r?\n$/u.exec(stderr);
  const systemError = createError && Number(createError[1]) <= 0xffffffff
    ? { phase: "create_process", systemCode: `WIN32_${createError[1]}` }
    : {};
  if (exitCode === WINDOWS_MACHINE_TARGET_NOT_FOUND_EXIT) {
    return new LocalCliError(
      mode === "automatic" ? "cli_alias_not_found" : "cli_spawn_failed",
      mode === "automatic"
        ? "The DocWen application execution alias is unavailable."
        : "The configured DocWen Machine executable could not be started.",
      { exitCode, mode, ...windowsMachineOwnerDetails("owner_runtime"), ...systemError },
    );
  }
  if (exitCode === WINDOWS_MACHINE_OWNER_FAILURE_EXIT || exitCode === WINDOWS_MACHINE_TARGET_CREATE_FAILED_EXIT) {
    return new LocalCliError(
      "cli_spawn_failed",
      "The Windows Machine lifetime owner failed before the operation completed.",
      { exitCode, mode, ...windowsMachineOwnerDetails("owner_runtime"), ...systemError },
    );
  }
  if (!stderr.split(/\r?\n/u).includes(WINDOWS_MACHINE_OWNER_READY)) {
    return new LocalCliError("cli_incompatible_version", "Windows Machine operations require DocWen 0.23.0 or later with managed stdio support.", {
      exitCode, mode, minimumProductVersion: WINDOWS_MINIMUM_DOCWEN_VERSION, incompatibility: "process_ownership",
    });
  }
  return new LocalCliError("cli_protocol_error", "DocWen exited before the operation completed.", {
    exitCode,
    ownershipState: "windows_job",
  });
}

function windowsOwnerCleanupUnconfirmed(message: string): LocalCliError {
  return new LocalCliError("cli_cleanup_failed", message, {
    cleanupState: "unconfirmed",
    ...windowsMachineOwnerDetails("owner_runtime"),
  });
}

function meetsMinimumStableVersion(actual: string, minimum: string): boolean {
  const parse = (value: string): [number, number, number] | null => {
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(value);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  };
  const actualParts = parse(actual);
  const minimumParts = parse(minimum);
  if (!actualParts || !minimumParts) return false;
  for (let index = 0; index < 3; index += 1) {
    if (actualParts[index] > minimumParts[index]) return true;
    if (actualParts[index] < minimumParts[index]) return false;
  }
  return true;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stdinWriteError(error: unknown): LocalCliError {
  const systemCode = systemErrorCode(error);
  return new LocalCliError(
    "cli_protocol_error",
    "DocWen Machine Protocol input stream failed.",
    systemCode ? { systemCode } : {},
  );
}

function systemErrorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function sameCanonicalPath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

function isPathWithin(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative !== ""
    && relative !== ".."
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
}
