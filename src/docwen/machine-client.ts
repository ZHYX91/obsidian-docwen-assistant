/*! @zhyx91/docwen-machine-client
MIT License

Copyright (c) 2026 ZhengYX

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { MAX_MESSAGE_BYTES, MachineError, supportsCapability, withMachine, type Capability, type InputHandle,
  type JsonObject as WireObject, type Params, type ReadMethod, type Session } from "@zhyx91/docwen-machine-client";
import { clearTimeout as cancelTimeout, setTimeout as scheduleTimeout } from "node:timers";
import packageJson from "../../package.json";
import { FileUsers, MachineReservations, retainOwner } from "./machine-recovery";
import { LocalCliError, RemoteMachineError } from "./errors";
import type { DocWenProcessCoordinator } from "./process-coordinator";
import type { DocWenLaunchTarget } from "./process-launch";
import { MachineOwner } from "./machine-owner";
import { MachineStage, verifyInput } from "./machine-stage";
import { WINDOWS_MINIMUM_DOCWEN_VERSION } from "./windows-machine-owner";

export type JsonObject = Record<string, unknown>;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const CLIENT_NAME = "DocWen Obsidian Assistant";
const CLIENT_VERSION = packageJson.version;
export const MACHINE_PROTOCOL = Object.freeze({ name: "docwen.machine", major: 2, minor: 0 });
export const ARTIFACT_BUNDLE_SCHEMA = "docwen.artifact_bundle.v3";
export const MINIMUM_DOCWEN_VERSION = "0.17.0";
const DEFAULT_QUERY_TIMEOUT_MS = 30_000;
const STDERR_LIMIT_BYTES = 256 * 1024;
const CANCELLATION_GRACE_MS = 2_000;
const CLEAN_CLOSE_GRACE_MS = 5_000;
const FORCE_KILL_WAIT_MS = 2_000;

export const ARTIFACT_BUNDLE_LIMITS = Object.freeze({
  artifacts: 1_024,
  entries: 1_024,
  relations: 4_096,
  artifactBytes: 512 * 1024 * 1024,
  totalBytes: 1024 * 1024 * 1024,
});

export type MachineInputHandle = InputHandle;

export type MachineTaskRequest = {
  capability_id: string;
  inputs: readonly MachineInputHandle[];
  output: {
    staging_root: { kind: "local_path"; path: string };
    staging_policy: "require_empty";
  };
  options: JsonObject;
};

export type MachineQuery = (method: ReadMethod, params: JsonObject) => Promise<JsonObject>;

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

export type MachineShutdownStatus = "settled" | "cleanup_failed" | "deadline_exceeded";

/** Filter before projection drops wire-only fields. Recheck in the actual planning session. */
export async function supportedCatalog(session: Session, params: Params<"capability/list"> = {}): Promise<Capability[]> {
  return (await session.query("capability/list", params)).capabilities.filter(supportsCapability);
}

async function readSession(session: Session, method: ReadMethod, params: JsonObject): Promise<JsonObject> {
  if (method !== "capability/list") return session.query(method, params as Params<ReadMethod>);
  const declared = (await session.query(method, params as Params<"capability/list">)).capabilities;
  const capabilities = declared.filter(supportsCapability);
  // Historical Core advertises an incompatible locale default. Preserve discovery
  // evidence for the upgrade prompt only. Task planning uses supportedCatalog.
  const markdownWordUpgrade = declared.find((item) => {
    if (item.capability_id !== "convert.markdown_source.to_docx" || item.availability === "unavailable"
      || capabilities.includes(item)) return false;
    const properties = item.options_schema.properties;
    return isJsonObject(properties) && isJsonObject(properties.locale)
      && properties.locale.default === "zh_CN" && !("proofread" in properties);
  });
  return markdownWordUpgrade ? { capabilities, markdownWordUpgrade } : { capabilities };
}

export class DocWenMachineClient {
  private readonly pendingRequests = new Set<Promise<void>>();
  private disposed = false;
  private readonly reservations = new MachineReservations();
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

  query(method: ReadMethod, params: JsonObject, signal?: AbortSignal, timeoutMs = DEFAULT_QUERY_TIMEOUT_MS): Promise<JsonObject> {
    return this.withSession(signal, timeoutMs, (session) => readSession(session, method, params));
  }

  queryWithProductVersion(
    method: ReadMethod,
    params: JsonObject,
    signal?: AbortSignal,
    timeoutMs = DEFAULT_QUERY_TIMEOUT_MS,
  ): Promise<{ result: JsonObject; productVersion: string }> {
    return this.withSession(signal, timeoutMs, async (session) => ({
      result: await readSession(session, method, params),
      productVersion: session.server.version,
    }));
  }

  runTask(
    requestOrPrepare: MachineTaskRequest | ((query: MachineQuery) => Promise<MachineTaskRequest>),
    signal?: AbortSignal,
    timeoutMs = 10 * 60_000,
  ): Promise<MachineTaskCompleted> {
    return this.withSession(signal, timeoutMs, async (session, active, lengths, files) => {
      let catalog: readonly Capability[] | undefined;
      const query: MachineQuery = async (method, params) => {
        if (method === "capability/list") {
          catalog = await supportedCatalog(session, params as Params<"capability/list">);
          return { capabilities: catalog };
        }
        return session.query(method, params as Params<ReadMethod>);
      };
      const request = typeof requestOrPrepare === "function" ? await requestOrPrepare(query) : requestOrPrepare;
      active.throwIfAborted();
      catalog ??= await supportedCatalog(session);
      const capability = catalog.find((item) => item.capability_id === request.capability_id);
      if (!capability || capability.availability === "unavailable") {
        throw new LocalCliError("cli_capability_unavailable", "Requested DocWen capability is unavailable.");
      }
      for (const input of request.inputs) {
        if (input.media_type === "text/markdown") lengths.set(input.input_id, await verifyInput(input, active));
      }
      const stage = new MachineStage(request.output.staging_root.path, files);
      const plan = await session.plan({ capability, inputs: request.inputs, options: request.options as WireObject }, stage);
      // A host command authorizes this operation only. Never auto-confirm a new service requirement.
      if (plan.requires_confirmation) throw new LocalCliError("cli_input_invalid", "The DocWen plan requires confirmation.");
      const result = await session.execute(plan, "authorized");
      return {
        taskId: result.bundle.task_id, plan, metrics: result.metrics,
        bundle: stage.result(result), diagnostics: [...result.diagnostics],
      };
    });
  }

  queryMarkdown<T>(work: (session: Session) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.withSession(signal, DEFAULT_QUERY_TIMEOUT_MS, work, "2.1");
  }

  runMarkdownExport<T>(work: Work<T>, signal?: AbortSignal): Promise<T> {
    return this.withSession(signal, 10 * 60_000, work, "2.1");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopSessions();
  }

  shutdownSessions(timeoutMs = 10_000): Promise<MachineShutdownStatus> | null {
    this.stopSessions();
    if (this.pendingRequests.size === 0) {
      return this.reservations.held ? Promise.resolve("cleanup_failed") : null;
    }
    let timer: ReturnType<typeof scheduleTimeout> | undefined;
    const deadline = new Promise<"deadline_exceeded">((resolve) => {
      timer = scheduleTimeout(() => resolve("deadline_exceeded"), timeoutMs);
    });
    const settled = Promise.all(this.pendingRequests).then((): MachineShutdownStatus =>
      this.reservations.held ? "cleanup_failed" : "settled");
    return Promise.race([settled, deadline]).finally(() => cancelTimeout(timer));
  }

  private stopSessions(): void {
    this.shutdown.abort();
  }

  private async withSession<T>(
    signal: AbortSignal | undefined,
    timeoutMs: number,
    body: Work<T>,
    view: "2.0" | "2.1" = "2.0",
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
    const run = (): Promise<T> => this.withUncoordinatedSession(signal, timeoutMs, deadline, body, view);
    try {
      return await (this.processCoordinator ? this.processCoordinator.run(run, [signal, this.shutdown.signal], timeoutMs) : run());
    } catch (error) {
      this.reservations.hold(error);
      throw error;
    } finally {
      this.pendingRequests.delete(settled);
      finish();
    }
  }

  private async withUncoordinatedSession<T>(
    signal: AbortSignal | undefined, timeoutMs: number, deadline: number, body: Work<T>, view: "2.0" | "2.1",
  ): Promise<T> {
    this.reservations.assertAvailable();
    const active = signal ? AbortSignal.any([signal, this.shutdown.signal]) : this.shutdown.signal;
    const client = { name: CLIENT_NAME, version: CLIENT_VERSION };
    const minimumProductVersion = process.platform === "win32" ? WINDOWS_MINIMUM_DOCWEN_VERSION : MINIMUM_DOCWEN_VERSION;
    const expectedProductVersion = this.expectedProductVersion;
    let actualProductVersion: string | undefined;
    let owner: MachineOwner | undefined;
    let hostFailure: unknown;
    let lifetime!: AbortSignal;
    const files = new FileUsers();
    const lengths = new Map<string, number>();
    try {
      return await withMachine({
        view, client, signal: active, now: () => performance.now(), deadline,
        queryTimeoutMs: DEFAULT_QUERY_TIMEOUT_MS, cancelGraceMs: CANCELLATION_GRACE_MS,
        closeTimeoutMs: CLEAN_CLOSE_GRACE_MS, terminateTimeoutMs: FORCE_KILL_WAIT_MS,
        stderrBytes: STDERR_LIMIT_BYTES, limits: ARTIFACT_BUNDLE_LIMITS,
        start: (startup) => {
          lifetime = startup;
          try {
            owner = MachineOwner.create(this.resolveBinaryPath(), () => {
              startup.throwIfAborted();
              if (performance.now() >= deadline) throw new LocalCliError("cli_timeout", "DocWen startup timed out.");
            }, startup);
            return owner;
          } catch (error) {
            hostFailure = error;
            throw error;
          }
        },
        acceptsVersion: (version) => {
          actualProductVersion = version;
          return meetsMinimumStableVersion(version, minimumProductVersion)
            && (expectedProductVersion === undefined || version === expectedProductVersion);
        },
        sourceLength: (input) => lengths.get(input.input_id) ?? NaN,
        recheck: async ({ inputs }, check) => {
          try {
            for (const input of inputs) await files.track(verifyInput(input, check));
          } catch {
            hostFailure = new LocalCliError("cli_input_invalid", "Unable to revalidate DocWen inputs.");
            throw hostFailure;
          }
        },
      }, async (session) => {
        try {
          return await files.track(body(session, lifetime, lengths, files));
        }
        catch (error) {
          if (!(error instanceof MachineError)) hostFailure = error;
          throw error;
        }
      });
    } catch (error) {
      if (!(error instanceof MachineError)) throw error;
      const primary = (["cancelled", "timeout"].includes(error.category) ? undefined : owner?.failure) ?? (hostFailure instanceof Error && ["startup", "host"].includes(error.category)
        ? hostFailure : translate(error, timeoutMs, { client, sentProtocol: { ...MACHINE_PROTOCOL, minor: view === "2.1" ? 1 : 0 }, minimumProductVersion, expectedProductVersion, actualProductVersion }));
      // A host stream can fail while the client installs observers, before a close report exists.
      if (owner) {
        const stopped = error.close?.stopped ?? await owner.releaseBeforeHandoff(FORCE_KILL_WAIT_MS);
        if (stopped) await files.settleBriefly();
        if (!stopped || files.busy) {
          const failure = owner.cleanupFailure(primary);
          if (files.busy) failure.details.callbacksPending = true;
          const proof = stopped ? Promise.resolve(true) : owner.confirmStopped(new AbortController().signal);
          throw retainOwner(failure, proof, files);
        }
      }
      if (error.code === "abnormal_exit" && primary instanceof LocalCliError) primary.details.exitCode = owner?.status?.code;
      throw primary;
    }
  }
}

type Work<T> = (session: Session, active: AbortSignal, lengths: Map<string, number>, files: FileUsers) => Promise<T>;

function translate(error: MachineError, timeoutMs: number, identity: JsonObject): Error {
  const { code, category, phase, negotiation } = error;
  if (category === "negotiation") {
    return new LocalCliError("cli_incompatible_version", "Incompatible DocWen Machine server.", {
      ...identity, phase, incompatibility: code === "unsupported_version" ? "product_version"
        : code === "unexpected_server" ? "server_identity"
        : code === "unexpected_bundle_schema" ? "artifact_bundle" : "machine_protocol",
      ...negotiation,
    });
  }
  if (category === "task" || category === "rpc") {
    return new RemoteMachineError(error.remoteCategory ?? "protocol", code, "DocWen rejected the operation.", error.retryable, { phase }, error.segmentEvidence);
  }
  if (code === "stderr_frame") return new LocalCliError("cli_protocol_error", "DocWen Machine Protocol wrote a protocol frame to stderr.");
  if (code === "frame_too_large") return new LocalCliError("cli_machine_frame_too_large", "Machine frame exceeds 16 MiB.", { limitBytes: MAX_MESSAGE_BYTES });
  if (category === "timeout" && phase === "close") {
    return new LocalCliError("cli_cleanup_failed", "DocWen did not exit after stdin closed.", { cleanupState: "confirmed" });
  }
  const local = category === "limit" ? "cli_output_limit"
    : category === "timeout" ? "cli_timeout"
    : category === "cancelled" ? "cli_cancelled"
    : category === "startup" ? "cli_spawn_failed"
    : category === "integrity" || category === "host" ? "cli_integrity_error"
    : "cli_protocol_error";
  return new LocalCliError(local, "DocWen Machine operation failed.", { phase, machineCode: code, timeoutMs });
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
