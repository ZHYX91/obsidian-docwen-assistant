import { isJsonObject } from "./machine-client";
import { isUnconfirmedCleanupFailure, LocalCliError, requireMarkdownUpgrade } from "./errors";
import { admittedSourceFormat, CONVERSION_MEDIA_TYPES, type AdmittedSourceFormat, type ConvertTarget, type FileInspection } from "./formats";
import type {
  DocWenClient,
  OptimizationItem,
  RuntimeCapabilityProjection,
  RuntimeRoute,
  RuntimeSource,
  TaskInput,
} from "./client";
import type { MachineCapability } from "./machine-client";
import { getFailureWarnings, recordFailureWarning } from "./operation-outcome";

const MAX_CACHED_FILES = 128;
const MARKDOWN_TO_DOCX_CAPABILITY_ID = "convert.markdown.to_docx";
const MARKDOWN_SOURCE_TO_DOCX_CAPABILITY_ID = "convert.markdown_source.to_docx";

export interface FileCapability {
  readonly inspection: FileInspection;
  readonly admittedFormat: AdmittedSourceFormat;
  readonly source: RuntimeSource;
  readonly markdownWordUpgrade?: true;
  readonly machineCapabilities: readonly MachineCapability[];
}

/** Bind the admitted format to this snapshot and the selected capability's source slot. */
export function bindAcceptedDetectedSource(
  source: TaskInput,
  contentSha256: string,
  inspection: FileInspection,
  route: RuntimeRoute,
): TaskInput {
  const slots = route.inputShape.slots.filter((slot) =>
    slot.role === source.role && slot.role === "source" && slot.media_types.includes(inspection.mediaType));
  if (
    admittedSourceFormat(inspection, source.mediaType).binding === "original"
    || route.capabilityId !== route.capability.capability_id
    || route.inputShape !== route.capability.input_shape
    || inspection.filePath !== source.path
    || inspection.contentSha256 !== contentSha256
    || slots.length !== 1
  ) {
    throw new LocalCliError("cli_input_invalid", "The accepted inspection does not match the current source and capability.");
  }
  return { ...source, kind: slots[0].kind, mediaType: inspection.mediaType };
}

type PreloadRequest = {
  readonly filePath: string;
  navigation: boolean;
  waiters: number;
  readonly controller: AbortController;
  readonly generation: number;
  readonly promise: Promise<void>;
};

type ProjectionRequest = {
  readonly controller: AbortController;
  readonly promise: Promise<RuntimeCapabilityProjection>;
  activeActions: number;
  watchers: number;
};

/** Consumer-owned projection of Machine capabilities for one inspected file. */
export class DocWenCapabilityService {
  private generation = 0;
  private projectionRequest: ProjectionRequest | null = null;
  private readonly inFlightProjections = new Set<ProjectionRequest>();
  private readonly fileCache = new Map<string, FileCapability | Error>();
  private readonly preloadRequests = new Map<string, PreloadRequest>();
  private latestNavigation?: string;
  private running?: PreloadRequest;
  private preloadTail: Promise<void> | null = null;

  constructor(private readonly client: DocWenClient) {}

  forFile(input: TaskInput | string, signal?: AbortSignal): Promise<FileCapability> {
    return this.discoverFile(input, signal, "activeActions");
  }

  private async discoverFile(
    input: TaskInput | string,
    signal: AbortSignal | undefined,
    consumer: "activeActions" | "watchers",
  ): Promise<FileCapability> {
    signal?.throwIfAborted();
    const generation = this.generation;
    const inspectionController = new AbortController();
    const inspectionSignal = signal
      ? AbortSignal.any([signal, inspectionController.signal]) : inspectionController.signal;
    const inspectionRequest = this.client.inspect(input, inspectionSignal);
    const request = this.projection();
    request[consumer]++;
    const [inspection, projection] = await waitForDiscovery(
      Promise.all([inspectionRequest, request.promise]), signal,
    ).finally(() => {
      request[consumer]--;
      this.abortUnusedProjection(request);
    }).catch(async (error: unknown) => {
      // Release shared discovery first, then finish cleanup of this caller's inspection.
      inspectionController.abort(error);
      await inspectionRequest.catch((failure: unknown) => {
        if (failure === error) return;
        // Unconfirmed process ownership takes priority over a discovery error.
        if (failure !== inspectionSignal.reason && isUnconfirmedCleanupFailure(failure)) throw failure;
        for (const warning of getFailureWarnings(failure)) recordFailureWarning(error, warning);
      });
      throw error;
    });
    if (generation !== this.generation || (consumer === "watchers" && this.projectionRequest !== request)) {
      throw new LocalCliError("cli_cancelled", "DocWen capabilities changed during discovery.");
    }
    const admittedFormat = admittedSourceFormat(inspection, typeof input === "string" ? undefined : input.mediaType);
    const { mediaType } = admittedFormat;
    const machineCapabilities = projection.capabilities.filter((capability) =>
      capabilitySupportsSourceMediaType(capability, mediaType)
      && capability.availability !== "unavailable");
    const routes = machineCapabilities.map(toRuntimeRoute).filter((route): route is RuntimeRoute => route !== null);
    const advisory = projection.markdownWordUpgrade;
    const markdownWordUpgrade = advisory?.capability_id === MARKDOWN_SOURCE_TO_DOCX_CAPABILITY_ID
      && inspection.supportedActions.includes("convert") && mediaType === CONVERSION_MEDIA_TYPES.md
      && isCurrentSourceMarkdownToDocxCapability(advisory);
    return {
      ...(markdownWordUpgrade ? { markdownWordUpgrade: true } : {}),
      inspection,
      admittedFormat,
      machineCapabilities,
      source: {
        id: inspection.detectedFormat,
        category: inspection.workflowCategory,
        available: routes.length > 0,
        routes,
      },
    };
  }

  async requireAction(input: TaskInput | string, action: string, signal?: AbortSignal): Promise<FileCapability> {
    const capability = await this.forFile(input, signal);
    if (!this.supportsAction(capability, action)) {
      if (action === "convert" && capability.markdownWordUpgrade) requireMarkdownUpgrade();
      throw new LocalCliError(
        "cli_capability_unavailable",
        `DocWen does not advertise ${action} for this file through Machine v2.`,
        { action, mediaType: capability.admittedFormat.mediaType, supportedActions: capability.inspection.supportedActions },
      );
    }
    return capability;
  }

  supportsAction(capability: FileCapability, action: string): boolean {
    return capability.inspection.supportedActions.includes(action)
      && capability.source.routes.some((route) => route.available && (action === "convert"
        ? route.operation === "conversion"
        : route.action === action));
  }

  findConversionRoute(capability: FileCapability, target: ConvertTarget, optimizationId?: string): RuntimeRoute | null {
    if (!this.supportsAction(capability, "convert")) return null;
    const matches = capability.source.routes.filter((route) =>
      route.target === target && route.available && (optimizationId === undefined
        ? route.operation === "conversion" && route.optimizationId === undefined
        : route.optimizationId === optimizationId));
    if (
      target === "docx"
      && optimizationId === undefined
      && capability.source.category === "markdown"
    ) {
      const sourceNative = matches.filter((route) =>
        route.capabilityId === MARKDOWN_SOURCE_TO_DOCX_CAPABILITY_ID);
      return sourceNative.length === 1 ? sourceNative[0] : null;
    }
    return matches.length === 1 ? matches[0] : null;
  }

  requireConversionRoute(capability: FileCapability, target: ConvertTarget, optimizationId?: string): RuntimeRoute {
    const route = this.findConversionRoute(capability, target, optimizationId);
    if (!route) {
      if (target === "docx" && optimizationId === undefined && capability.markdownWordUpgrade) requireMarkdownUpgrade();
      throw new LocalCliError(
        "cli_capability_unavailable",
        `DocWen does not advertise a usable Machine conversion capability to ${target} for this file.`,
        { source: capability.source.id, target, optimizationId },
      );
    }
    return route;
  }

  async combinedWord(signal: AbortSignal) {
    const { items, capability } = await this.client.combinedWordTemplates(signal);
    const route = toRuntimeRoute(capability);
    if (!route?.available || route.target !== "docx" || route.source !== CONVERSION_MEDIA_TYPES.md
      || !route.options.includes("template_name") || !route.options.includes("source_segments")
      || !route.options.includes("resource_bindings")) requireMarkdownUpgrade();
    return { items, route };
  }

  requireTaskInputs(route: RuntimeRoute, inputs: readonly TaskInput[]): void {
    const logicalPaths = new Set<string>();
    for (const input of inputs) {
      if (logicalPaths.has(input.logicalPath)) {
        throw new LocalCliError("cli_input_invalid", "DocWen task logical_path values must be unique.", {
          logicalPath: input.logicalPath,
        });
      }
      logicalPaths.add(input.logicalPath);
    }
    for (const slot of route.inputShape.slots) {
      const matching = inputs.filter((input) => input.role === slot.role);
      if (matching.length < slot.min_items || (slot.max_items !== undefined && matching.length > slot.max_items)) {
        throw new LocalCliError("cli_input_invalid", "DocWen task inputs do not satisfy the capability input shape.", {
          role: slot.role,
        });
      }
      for (const input of matching) {
        const mediaType = input.mediaType ?? "";
        if (input.kind !== slot.kind || !slot.media_types.includes(mediaType)) {
          throw new LocalCliError("cli_input_invalid", "DocWen task input does not satisfy the capability input shape.", {
            role: input.role,
            kind: input.kind,
            mediaType,
          });
        }
      }
    }
    for (const input of inputs) {
      if (!route.inputShape.slots.some((slot) => slot.role === input.role)) {
        throw new LocalCliError("cli_input_invalid", "DocWen capability rejects an undeclared input role.", {
          role: input.role,
          capabilityId: route.capabilityId,
        });
      }
    }
  }

  findApplicableOptimizations(
    capability: FileCapability,
    resources: readonly OptimizationItem[],
    target: ConvertTarget,
  ): OptimizationItem[] {
    const actionIds = new Set(this.optimizationActionIds(capability, target));
    return resources.filter((resource) => actionIds.has(resource.id));
  }

  optimizationActionIds(capability: FileCapability, target: ConvertTarget): string[] {
    const ids = capability.source.routes.flatMap((route) =>
      route.optimizationId !== undefined && route.target === target && route.available ? [route.optimizationId] : []);
    return [...new Set(ids)].filter((id) => this.findConversionRoute(capability, target, id) !== null);
  }

  peek(filePath: string): FileCapability | Error | null {
    const cached = this.fileCache.get(filePath);
    if (!cached) return null;
    this.fileCache.delete(filePath);
    this.fileCache.set(filePath, cached);
    return cached;
  }

  /** Sidebar and file-menu previews may share discovery. Commands always inspect their own input. */
  async previewFile(filePath: string, signal: AbortSignal, refresh: boolean): Promise<FileCapability> {
    signal.throwIfAborted();
    const pending = this.preloadRequests.get(filePath);
    if (pending) {
      // Closing a preview releases this caller. The preload still owns inspection and its cache entry.
      pending.waiters++;
      try {
        await waitForDiscovery(pending.promise, signal);
      } finally {
        pending.waiters--;
      }
      signal.throwIfAborted();
      pending.controller.signal.throwIfAborted();
    }
    const cached = this.peek(filePath);
    if (pending && cached instanceof Error) throw cached;
    if ((!refresh || pending) && cached && !(cached instanceof Error)) return cached;
    return this.discoverFile(filePath, signal, "watchers");
  }

  preload(filePath: string, mode: "refresh" | "if-needed" = "refresh"): Promise<void> {
    const navigation = mode === "if-needed";
    if (navigation) this.latestNavigation = filePath;
    const existing = this.preloadRequests.get(filePath);
    if (existing && this.isCurrentPreload(filePath, existing)) {
      if (!navigation) existing.navigation = false;
      return existing.promise;
    }
    if (mode === "if-needed") {
      const cached = this.peek(filePath);
      if (cached && !(cached instanceof Error)) return Promise.resolve();
    }

    const controller = new AbortController();
    const generation = this.generation;
    const request: PreloadRequest = {
      filePath, controller, generation, navigation, waiters: 0,
      get promise() { return promise; },
    };
    const inspect = async (): Promise<FileCapability> => {
      // Skip obsolete navigation before opening a process. Visible previews and
      // explicit menu requests still own their place in the serial queue.
      if (request.navigation && !request.waiters && this.latestNavigation !== filePath) controller.abort();
      if (controller.signal.aborted || generation !== this.generation) {
        throw new LocalCliError("cli_cancelled", "Superseded background inspection.");
      }
      this.running = request;
      try {
        return await this.discoverFile(filePath, controller.signal, "watchers");
      } finally {
        this.running = undefined;
        if (this.preloadRequests.get(filePath) !== request) controller.abort();
      }
    };
    const promise = (this.preloadTail ? this.preloadTail.then(inspect) : inspect()).then(
      (capability) => {
        if (this.isCurrentPreload(filePath, request)) this.remember(filePath, capability);
      },
      (error: unknown) => {
        if (this.isCurrentPreload(filePath, request)) {
          this.remember(filePath, error instanceof Error ? error : new Error(String(error)));
        }
      },
    ).finally(() => {
      if (this.preloadRequests.get(filePath) === request) this.preloadRequests.delete(filePath);
      if (this.preloadTail === promise) this.preloadTail = null;
    });
    this.preloadRequests.set(filePath, request);
    this.preloadTail = promise;
    return promise;
  }

  invalidate(filePath?: string, reason?: "edit"): void {
    if (filePath) {
      const request = this.preloadRequests.get(filePath);
      this.preloadRequests.delete(filePath);
      this.fileCache.delete(filePath);
      // Edits invalidate the result immediately. Let a running read-only navigation
      // finish normally instead of force-stopping the owner on every save.
      if (reason !== "edit" || !request?.navigation || this.running !== request) request?.controller.abort();
      if (reason !== "edit" && this.running?.filePath === filePath) this.running.controller.abort();
      return;
    }
    this.latestNavigation = undefined;
    const requests = [...this.preloadRequests.values()];
    this.preloadRequests.clear();
    this.fileCache.clear();
    this.running?.controller.abort();
    for (const request of requests) request.controller.abort();
  }

  reset(): void {
    ++this.generation;
    for (const request of this.inFlightProjections) request.controller.abort();
    this.refresh();
  }

  /** Reload discovery while active file actions retain their acquired projection. */
  refresh(): void {
    const previous = this.projectionRequest;
    this.projectionRequest = null;
    this.invalidate();
    if (previous) this.abortUnusedProjection(previous);
  }

  dispose(): void {
    this.reset();
  }

  private projection(): ProjectionRequest {
    if (this.projectionRequest) return this.projectionRequest;
    const controller = new AbortController();
    const request: ProjectionRequest = {
      controller,
      activeActions: 0,
      watchers: 0,
      promise: this.client.runtimeCapabilities(controller.signal).catch((error) => {
        if (this.projectionRequest === request) this.projectionRequest = null;
        throw error;
      }).finally(() => { this.inFlightProjections.delete(request); }),
    };
    this.inFlightProjections.add(request);
    this.projectionRequest = request;
    return request;
  }

  private abortUnusedProjection(request: ProjectionRequest): void {
    const isCurrent = this.projectionRequest === request;
    if (request.activeActions || (isCurrent && request.watchers) || !this.inFlightProjections.has(request)) return;
    if (isCurrent) this.projectionRequest = null;
    request.controller.abort();
  }

  private remember(filePath: string, result: FileCapability | Error): void {
    this.fileCache.delete(filePath);
    this.fileCache.set(filePath, result);
    if (this.fileCache.size > MAX_CACHED_FILES) {
      const oldest = this.fileCache.keys().next();
      if (!oldest.done) this.fileCache.delete(oldest.value);
    }
  }

  private isCurrentPreload(filePath: string, request: PreloadRequest): boolean {
    return this.preloadRequests.get(filePath) === request
      && request.generation === this.generation
      && !request.controller.signal.aborted;
  }
}

async function waitForDiscovery<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason instanceof Error ? signal.reason
      : new LocalCliError("cli_cancelled", "Capability discovery was cancelled."));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([pending, cancelled]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

function toRuntimeRoute(capability: MachineCapability): RuntimeRoute | null {
  const action = capability.capability_id === "validate.markdown"
    ? "validate"
    : capability.capability_id === "transform.markdown.heading_numbering"
      ? "number markdown"
      : null;
  const optimizationId = capability.optimization_id;
  if (optimizationId !== undefined && capability.operation !== "transform") return null;
  if (!action && optimizationId === undefined && !["convert", "render"].includes(capability.operation)) return null;
  const target = action ? "md" : targetForMediaTypes(capability.output_media_types);
  if (!target) return null;
  const properties = isJsonObject(capability.options_schema.properties)
    ? Object.keys(capability.options_schema.properties)
    : [];
  return {
    source: capability.input_shape.slots.find((slot) =>
      slot.role === "source" || slot.role === "neutral_document")?.media_types[0] || "",
    target,
    operation: action || optimizationId !== undefined ? "action" : "conversion",
    action,
    available: capability.availability !== "unavailable",
    state: capability.availability,
    options: properties,
    capabilityId: capability.capability_id,
    ...(optimizationId === undefined ? {} : { optimizationId }),
    capability,
    inputShape: capability.input_shape,
  };
}

function capabilitySupportsSourceMediaType(capability: MachineCapability, mediaType: string): boolean {
  if (capability.capability_id === MARKDOWN_TO_DOCX_CAPABILITY_ID) {
    return false;
  }
  if (capability.capability_id === MARKDOWN_SOURCE_TO_DOCX_CAPABILITY_ID) {
    return mediaType === CONVERSION_MEDIA_TYPES.md && isCurrentSourceMarkdownToDocxCapability(capability);
  }
  return capability.input_shape.slots.some((slot) =>
    slot.role === "source" && slot.media_types.includes(mediaType));
}

function isCurrentSourceMarkdownToDocxCapability(
  capability: NonNullable<RuntimeCapabilityProjection["markdownWordUpgrade"]>,
): boolean {
  if (
    capability.operation !== "convert"
    || capability.input_shape.undeclared_roles !== "reject"
    || capability.output_media_types.length !== 1
    || capability.output_media_types[0] !== CONVERSION_MEDIA_TYPES.docx
  ) return false;
  const slots = new Map(capability.input_shape.slots.map((slot) => [slot.role, slot]));
  const source = slots.get("source");
  const resources = slots.get("linked_resource");
  return capability.input_shape.slots.length === 2
    && exactInputSlot(source, "document", CONVERSION_MEDIA_TYPES.md)
    && resources?.kind === "resource"
    && resources.min_items === 0
    && resources.max_items === undefined
    && resources.media_types.length > 0;
}


function exactInputSlot(
  slot: MachineCapability["input_shape"]["slots"][number] | undefined,
  kind: "document" | "resource",
  mediaType: string,
): boolean {
  return slot?.kind === kind
    && slot.min_items === 1
    && slot.max_items === 1
    && slot.media_types.length === 1
    && slot.media_types[0] === mediaType;
}

function targetForMediaTypes(mediaTypes: readonly string[]): ConvertTarget | null {
  return (["md", "docx", "xlsx"] as const).find((target) => mediaTypes.includes(CONVERSION_MEDIA_TYPES[target])) ?? null;
}
