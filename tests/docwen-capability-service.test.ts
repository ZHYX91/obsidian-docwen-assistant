import { describe, expect, it, vi } from "vitest";

import { DocWenCapabilityService, DocWenClient } from "../src/docwen";
import type { MachineCapability } from "../src/docwen";
import { LocalCliError } from "../src/docwen/errors";
import { getFailureWarnings, recordFailureWarning, type OperationWarning } from "../src/docwen/operation-outcome";
import { DocWenProcessCoordinator } from "../src/docwen/process-coordinator";
import { OperationCoordinator } from "../src/runtime/operation-coordinator";

function inspection(overrides: Record<string, unknown> = {}) {
  return {
    filePath: "D:\\note.md",
    contentSha256: "a".repeat(64),
    sizeBytes: 8,
    decision: "allow",
    supportedActions: ["inspect", "convert", "validate", "number markdown"],
    declaredFormat: "markdown",
    detectedFormat: "markdown",
    workflowCategory: "markdown",
    warningCode: "",
    reasonCode: "",
    mediaType: "text/markdown",
    ...overrides,
  };
}

function capability(
  capabilityId: string,
  operation: string,
  outputMediaType: string,
  properties: Record<string, unknown> = {},
): MachineCapability {
  return {
    capability_id: capabilityId,
    operation,
    input_shape: {
      slots: [
        { role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1 },
        { role: "linked_resource", kind: "resource", media_types: ["image/png"], min_items: 0 },
      ],
      undeclared_roles: "reject",
    },
    output_media_types: [outputMediaType],
    output_shape: {
      cardinality: "one",
      artifact_kinds: [outputMediaType === "application/json" ? "resource" : "document"],
      relation_types: [],
      atomic_bundle: true,
    },
    options_schema: { type: "object", properties, additionalProperties: false },
    availability: "available",
    dependencies: [],
    limitations: [],
  };
}

function sourceMarkdownDocxCapability(): MachineCapability {
  return {
    capability_id: "convert.markdown_source.to_docx",
    operation: "convert",
    input_shape: {
      slots: [
        {
          role: "source",
          kind: "document",
          media_types: ["text/markdown"],
          min_items: 1,
          max_items: 1,
        },
        {
          role: "linked_resource",
          kind: "resource",
          media_types: ["image/png", "image/jpeg"],
          min_items: 0,
        },
      ],
      undeclared_roles: "reject",
    },
    output_media_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    output_shape: {
      cardinality: "one",
      artifact_kinds: ["document"],
      relation_types: [],
      atomic_bundle: true,
    },
    options_schema: {
      type: "object",
      properties: {
        template_name: {},
        remove_numbering: {},
        add_numbering: {},
        numbering_scheme: {},
        heading_numbering_render_mode: {},
      },
      additionalProperties: false,
    },
    availability: "available",
    dependencies: [],
    limitations: [],
  };
}

function resolvedMarkdownDocxCapability(): MachineCapability {
  return {
    capability_id: "convert.markdown.to_docx",
    operation: "convert",
    input_shape: {
      slots: [
        {
          role: "neutral_document",
          kind: "document",
          media_types: ["application/vnd.docwen.resolved-document+json"],
          min_items: 1,
          max_items: 1,
        },
        {
          role: "numbering_export_plan",
          kind: "resource",
          media_types: ["application/vnd.docwen.numbering-export-plan+json"],
          min_items: 1,
          max_items: 1,
        },
      ],
      undeclared_roles: "reject",
    },
    output_media_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    output_shape: {
      cardinality: "one",
      artifact_kinds: ["document"],
      relation_types: [],
      atomic_bundle: true,
    },
    options_schema: { type: "object", properties: { template_name: {} }, additionalProperties: false },
    availability: "available",
    dependencies: [],
    limitations: [],
  };
}

function projection() {
  return {
    contractId: "docwen.machine.v2" as const,
    capabilities: [
      resolvedMarkdownDocxCapability(),
      sourceMarkdownDocxCapability(),
      capability("validate.markdown", "validate", "application/json"),
      capability("transform.markdown.heading_numbering", "transform", "text/markdown"),
    ],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function inspectionWithHeldCleanup() {
  const cleanupStarted = deferred<void>();
  const cleanup = deferred<void>();
  const cancellation = new LocalCliError("cli_cancelled", "Inspection cancelled.");
  const warning: OperationWarning = { code: "input_cleanup_failed", phase: "cleanup" };
  const inspect = vi.fn(async (_input: unknown, signal: AbortSignal) => {
    try {
      await new Promise<never>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(cancellation), { once: true }));
    } finally {
      cleanupStarted.resolve();
      await cleanup.promise;
      recordFailureWarning(cancellation, warning);
    }
  });
  return { inspect, cleanupStarted, cleanup, warning };
}

describe("DocWenCapabilityService", () => {
  it("exposes guidance for old Word exports without constructing a route", async () => {
    const discovery = new DocWenClient({
      query: vi.fn().mockResolvedValue({ capabilities: [], markdownWordUpgrade: sourceMarkdownDocxCapability() }),
    } as never);
    const projected = await discovery.runtimeCapabilities();
    expect(projected.markdownWordUpgrade).not.toHaveProperty("options_schema");
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projected),
    } as unknown as DocWenClient);
    const file = await service.forFile("note.md");
    expect(file.markdownWordUpgrade).toBe(true);
    expect(file.machineCapabilities).toEqual([]);
    expect(service.supportsAction(file, "convert")).toBe(false);
    expect(service.findConversionRoute(file, "docx")).toBeNull();
    const upgrade = {
      code: "cli_incompatible_version",
      details: { sentProtocol: { name: "docwen.machine", major: 2, minor: 1 } },
    };
    await expect(service.requireAction("note.md", "convert")).rejects.toMatchObject(upgrade);
    expect(() => service.requireConversionRoute(file, "docx")).toThrow(expect.objectContaining(upgrade));
    expect(() => service.requireConversionRoute(file, "xlsx")).toThrow(expect.objectContaining({ code: "cli_capability_unavailable" }));
  });

  it("offers the Markdown route for a plain paragraph in a Markdown file", async () => {
    const inspected = inspection({
      detectedFormat: "txt", mediaType: "text/plain", decision: "allow_with_warning",
      warningCode: "FILE_FORMAT_COMPATIBLE_TEXT",
    });
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspected), runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const discovered = await service.forFile("note.md");
    expect(service.requireConversionRoute(discovered, "docx").capabilityId).toBe("convert.markdown_source.to_docx");
    expect(discovered.inspection).toBe(inspected);
    expect(service.supportsAction(discovered, "validate")).toBe(true);
  });

  it("hides ordinary and optimized exports when the inspected file only supports other actions", async () => {
    const ordinary = capability("ordinary", "convert", "text/markdown");
    const optimized = { ...capability("optimized", "transform", "text/markdown"), optimization_id: "gongwen" };
    const runtime = projection();
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspection({ supportedActions: ["inspect", "validate"] })),
      runtimeCapabilities: vi.fn().mockResolvedValue({
        ...runtime, capabilities: [...runtime.capabilities, ordinary, optimized],
      }),
    } as unknown as DocWenClient);
    const file = await service.forFile("note.md");

    expect(service.supportsAction(file, "validate")).toBe(true);
    expect(service.findConversionRoute(file, "docx")).toBeNull();
    expect(service.findConversionRoute(file, "md")).toBeNull();
    expect(service.optimizationActionIds(file, "md")).toEqual([]);
  });

  it("bounds a burst of different-file background inspections to one active request", async () => {
    let active = 0;
    let peak = 0;
    const inspect = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return inspection();
    });
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    await Promise.all(Array.from({ length: 40 }, (_, index) => service.preload(`D:\\file-${index}.md`)));
    expect(inspect).toHaveBeenCalledTimes(40);
    expect(peak).toBe(1);
  });
  it("joins optimizer resources by declared identity and keeps ordinary conversion separate", async () => {
    const ordinary = capability("ordinary", "convert", "text/markdown");
    const optimized = { ...capability("opaque-capability", "transform", "text/markdown", { recognize_text: { type: "boolean" } }), optimization_id: "gongwen" };
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue({ contractId: "docwen.machine.v2", capabilities: [optimized, ordinary] }),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);
    const file = await service.forFile("D:\\note.md");
    const resources = [{ id: "gongwen", name: "Gongwen", scopes: ["opaque"] }, { id: "another", name: "Another", scopes: [] }];
    expect(service.findConversionRoute(file, "md")?.capabilityId).toBe("ordinary");
    expect(service.optimizationActionIds(file, "md")).toEqual(["gongwen"]);
    expect(service.findApplicableOptimizations(file, resources, "md")).toEqual([resources[0]]);
    expect(service.requireConversionRoute(file, "md", "gongwen")).toMatchObject({ capabilityId: "opaque-capability", capability: optimized, options: ["recognize_text"] });
    expect(() => service.requireConversionRoute(file, "md", "unknown")).toThrowError(expect.objectContaining({
      code: "cli_capability_unavailable", details: { source: "markdown", target: "md", optimizationId: "unknown" },
    }));
  });

  it.each(["unavailable", "ambiguous", "wrong-operation", "wrong-input"])("does not offer %s optimization", async (reason) => {
    const ordinary = capability("ordinary", "convert", "text/markdown");
    const optimized = { ...capability("opaque", "transform", "text/markdown"), optimization_id: "gongwen" };
    if (reason === "unavailable") optimized.availability = "unavailable";
    if (reason === "wrong-operation") optimized.operation = "convert";
    if (reason === "wrong-input") optimized.input_shape.slots[0].media_types = ["application/pdf"];
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue({ contractId: "docwen.machine.v2", capabilities: [ordinary, optimized, ...(reason === "ambiguous" ? [{ ...optimized, capability_id: "duplicate" }] : [])] }),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);
    const file = await service.forFile("D:\\note.md");
    expect(service.optimizationActionIds(file, "md")).toEqual([]);
    expect(service.findConversionRoute(file, "md", "gongwen")).toBeNull();
    expect(service.findConversionRoute(file, "md")?.capabilityId).toBe("ordinary");
  });

  it("prefers source-native Markdown Word conversion over the resolved-provider route", async () => {
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const file = await service.requireAction("D:\\note.md", "convert");
    expect(service.findConversionRoute(file, "docx")).toMatchObject({
      capabilityId: "convert.markdown_source.to_docx",
      options: [
        "template_name",
        "remove_numbering",
        "add_numbering",
        "numbering_scheme",
        "heading_numbering_render_mode",
      ],
      inputShape: {
        slots: [
          { role: "source" },
          { role: "linked_resource" },
        ],
      },
    });
    expect(service.findConversionRoute(file, "xlsx")).toBeNull();
    expect(() => service.requireConversionRoute(file, "xlsx")).toThrowError(expect.objectContaining({
      code: "cli_capability_unavailable", details: expect.objectContaining({ target: "xlsx" }),
    }));
    await expect(service.requireAction("D:\\note.md", "validate")).resolves.toMatchObject({
      source: { id: "markdown" },
    });
  });

  it("does not confuse a malformed raw route with either current Word capability", async () => {
    const retired = capability(
      "convert.markdown.to_docx",
      "convert",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      { template_name: {} },
    );
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection({ supportedActions: ["inspect", "validate"] })),
      runtimeCapabilities: vi.fn().mockResolvedValue({
        contractId: "docwen.machine.v2",
        capabilities: [retired, capability("validate.markdown", "validate", "application/json")],
      }),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const file = await service.forFile("D:\\note.md");
    expect(service.findConversionRoute(file, "docx")).toBeNull();
  });

  it.each(["inspection", "machine", "unavailable"])("keeps menu support and execution aligned when validation is missing from %s", async (reason) => {
    const advertised = projection();
    if (reason === "machine") {
      advertised.capabilities = advertised.capabilities.filter((item) => item.capability_id !== "validate.markdown");
    } else if (reason === "unavailable") {
      advertised.capabilities.find((item) => item.capability_id === "validate.markdown")!.availability = "unavailable";
    }
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection(reason === "inspection" ? { supportedActions: ["convert"] } : {})),
      runtimeCapabilities: vi.fn().mockResolvedValue(advertised),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);
    const file = await service.forFile("D:\\note.md");
    expect(service.supportsAction(file, "validate")).toBe(false);
    await expect(service.requireAction("D:\\note.md", "validate")).rejects.toMatchObject({
      code: "cli_capability_unavailable", details: { action: "validate", mediaType: "text/markdown" },
    });
  });

  it.each(["inspect", "runtimeCapabilities"] as const)("preserves %s failure without classifying it as unsupported", async (method) => {
    const failure = new LocalCliError("cli_invalid_envelope", "Malformed Machine response.");
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    vi.mocked(client[method]).mockRejectedValue(failure);
    const service = new DocWenCapabilityService(client);

    await expect(service.forFile("D:\\note.md")).rejects.toBe(failure);
    await expect(service.requireAction("D:\\note.md", "validate")).rejects.toBe(failure);
  });

  it.each(["unadvertised", "unavailable"])("discovers %s media with no actions and rejects execution", async (reason) => {
    const advertised = projection();
    if (reason === "unavailable") {
      for (const item of advertised.capabilities) item.availability = "unavailable";
    }
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection({
        mediaType: reason === "unadvertised" ? "text/plain" : "text/markdown",
      })),
      runtimeCapabilities: vi.fn().mockResolvedValue(advertised),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const path = "D:\\note.txt";
    const signal = new AbortController().signal;
    const empty = { machineCapabilities: [], source: { available: false, routes: [] } };
    await expect(service.forFile(path)).resolves.toMatchObject(empty);
    await service.preload(path);
    const preview = await service.previewFile(path, signal, false);
    expect(preview).toBe(service.peek(path));
    expect(preview).toMatchObject(empty);
    expect(service.findConversionRoute(preview, "md")).toBeNull();
    await expect(service.requireAction(path, "convert")).rejects.toMatchObject({
      code: "cli_capability_unavailable",
      details: { mediaType: preview.admittedFormat.mediaType },
    });
  });

  it("requires both inspection action support and a matching Machine capability", async () => {
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection({ supportedActions: ["inspect", "convert"] })),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    await expect(service.requireAction("D:\\note.md", "validate")).rejects.toMatchObject({
      code: "cli_capability_unavailable",
    });
  });

  it("keeps route-specific optimizers out until Machine promotes them", async () => {
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);
    const file = await service.forFile("D:\\note.md");
    const resources = [{ id: "gongwen", name: "Gongwen", scopes: ["markdown"] }];

    expect(service.optimizationActionIds(file, "docx")).toEqual([]);
    expect(service.findApplicableOptimizations(file, resources, "docx")).toEqual([]);
  });

  it("does not let one action abort the shared capability discovery", async () => {
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);
    const controller = new AbortController();

    await service.forFile("D:\\note.md", controller.signal);
    const sharedSignal = vi.mocked(client.runtimeCapabilities).mock.calls[0]?.[0];
    expect(sharedSignal).toBeInstanceOf(AbortSignal);
    expect(sharedSignal).not.toBe(controller.signal);
    expect(sharedSignal?.aborted).toBe(false);
  });

  it("reuses successful navigation inspections until invalidated, and retries failures", async () => {
    const inspect = vi.fn().mockRejectedValueOnce(new Error("temporary")).mockResolvedValue(inspection());
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    await service.preload("A.md", "if-needed");
    expect(service.peek("A.md")).toBeInstanceOf(Error);
    for (let index = 0; index < 20; index++) {
      await service.preload(index % 2 === 0 ? "A.md" : "B.md", "if-needed");
    }
    expect(inspect).toHaveBeenCalledTimes(3);
    await service.preload("A.md");
    expect(inspect).toHaveBeenCalledTimes(4);
    service.invalidate("A.md");
    await service.preload("A.md", "if-needed");
    await service.preload("B.md", "if-needed");
    expect(inspect).toHaveBeenCalledTimes(5);
    service.reset();
    await service.preload("B.md", "if-needed");
    expect(inspect).toHaveBeenCalledTimes(6);
  });

  it("bounds retained file inspections and keeps a frequently visited file warm", async () => {
    const inspect = vi.fn().mockResolvedValue(inspection());
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    await service.preload("active.md");
    await service.preload("oldest.md");
    for (let i = 0; i < 127; i++) {
      await service.preload("active.md", "if-needed");
      await service.preload(`other-${i}.md`);
    }
    expect(service.peek("active.md")).toHaveProperty("inspection");
    expect(service.peek("oldest.md")).toBeNull();
    expect(inspect).toHaveBeenCalledTimes(129);
  });

  it("shares a pending file menu lookup while the selected command inspects fresh content", async () => {
    const loading = deferred<ReturnType<typeof inspection>>();
    const inspect = vi.fn().mockReturnValueOnce(loading.promise)
      .mockResolvedValueOnce(inspection({ contentSha256: "b".repeat(64) }));
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const signal = new AbortController().signal;
    const opened = service.preload("A.md");
    const clicked = service.previewFile("A.md", signal, false);
    loading.resolve(inspection());
    await opened;
    expect(await clicked).toBe(service.peek("A.md"));
    expect(inspect).toHaveBeenCalledOnce();
    const command = await service.requireAction("A.md", "convert", signal);
    expect(command.inspection.contentSha256).toBe("b".repeat(64));
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("shares a sidebar preview with navigation, keeps refresh live and propagates failures", async () => {
    const unavailable = new Error("cannot inspect");
    const inspect = vi.fn().mockResolvedValue(inspection());
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const signal = new AbortController().signal;
    const navigation = service.preload("A.md");
    const [preview] = await Promise.all([service.previewFile("A.md", signal, true), navigation]);
    expect(preview).toBe(service.peek("A.md"));
    await service.previewFile("A.md", signal, false);
    expect(inspect).toHaveBeenCalledTimes(1);
    await service.previewFile("A.md", signal, true);
    expect(inspect).toHaveBeenCalledTimes(2);
    inspect.mockRejectedValueOnce(unavailable);
    void service.preload("A.md");
    await expect(service.previewFile("A.md", signal, false)).rejects.toBe(unavailable);
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("closing the sidebar releases its waiter while navigation is still inspecting", async () => {
    const pending = deferred<ReturnType<typeof inspection>>();
    const inspect = vi.fn(() => pending.promise);
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const controller = new AbortController();
    const navigation = service.preload("A.md");
    const failure = vi.fn();
    const preview = service.previewFile("A.md", controller.signal, false).catch(failure);
    controller.abort();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(failure).toHaveBeenCalledExactlyOnceWith(controller.signal.reason);
    expect(service.peek("A.md")).toBeNull();
    pending.resolve(inspection());
    await Promise.all([preview, navigation]);
    expect(service.peek("A.md")).toHaveProperty("inspection");
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("omits superseded queued navigation but keeps visible previews and explicit menu requests", async () => {
    const first = deferred<ReturnType<typeof inspection>>();
    const inspect = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(inspection());
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const pending = ["A.md", "B.md", "C.md", "D.md", "E.md"].map(path => service.preload(path, "if-needed"));
    const closed = new AbortController();
    const obsolete = service.previewFile("B.md", closed.signal, false);
    closed.abort();
    await expect(obsolete).rejects.toMatchObject({ name: "AbortError" });
    const popout = service.previewFile("C.md", new AbortController().signal, false);
    expect(service.preload("D.md")).toBe(pending[3]);
    first.resolve(inspection());
    await Promise.all(pending);
    expect(await popout).toBe(service.peek("C.md"));
    expect(service.peek("B.md")).toBeNull();
    expect(inspect.mock.calls.map(call => call[0])).toEqual(["A.md", "C.md", "D.md", "E.md"]);
  });

  it("discards an edited navigation without interrupting the running owner or caching stale data", async () => {
    const first = deferred<ReturnType<typeof inspection>>();
    const inspect = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(inspection({ contentSha256: "b".repeat(64) }));
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const original = service.preload("A.md", "if-needed");
    const stale = expect(service.previewFile("A.md", new AbortController().signal, true)).rejects.toMatchObject({ name: "AbortError" });
    service.invalidate("A.md", "edit");
    const replacement = service.preload("A.md", "if-needed");
    expect(inspect.mock.calls[0][1].aborted).toBe(false);
    expect(inspect).toHaveBeenCalledOnce();
    first.resolve(inspection());
    await Promise.all([original, stale, replacement]);
    expect(service.peek("A.md")).toMatchObject({ inspection: { contentSha256: "b".repeat(64) } });
  });

  it.each(["dispose", "delete"])("still cancels an edited navigation on %s", async reason => {
    const first = deferred<ReturnType<typeof inspection>>();
    const inspect = vi.fn().mockReturnValueOnce(first.promise);
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const navigation = service.preload("A.md", "if-needed");
    service.invalidate("A.md", "edit");
    if (reason === "dispose") service.dispose();
    else service.invalidate("A.md");
    expect(inspect.mock.calls[0][1].aborted).toBe(true);
    first.resolve(inspection());
    await navigation;
    expect(service.peek("A.md")).toBeNull();
  });

  it("de-duplicates a pending preload for the same path", async () => {
    const pendingInspection = deferred<ReturnType<typeof inspection>>();
    const client = {
      inspect: vi.fn(() => pendingInspection.promise),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const first = service.preload("D:\\note.md");
    const second = service.preload("D:\\note.md");

    expect(second).toBe(first);
    expect(client.inspect).toHaveBeenCalledOnce();
    pendingInspection.resolve(inspection());
    await first;
    expect(service.peek("D:\\note.md")).toMatchObject({ source: { id: "markdown" } });
  });

  it("retries a preload after a cached failure", async () => {
    const failure = new Error("temporarily unavailable");
    const client = {
      inspect: vi.fn()
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    await service.preload("D:\\note.md");
    expect(service.peek("D:\\note.md")).toBe(failure);
    await service.preload("D:\\note.md");

    expect(client.inspect).toHaveBeenCalledTimes(2);
    expect(service.peek("D:\\note.md")).toMatchObject({ source: { id: "markdown" } });
  });

  it("does not let a reset preload overwrite the replacement cache", async () => {
    const oldInspection = deferred<ReturnType<typeof inspection>>();
    const client = {
      inspect: vi.fn()
        .mockImplementationOnce(() => oldInspection.promise)
        .mockResolvedValueOnce(inspection({ reasonCode: "replacement" })),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const oldPreload = service.preload("D:\\note.md");
    service.reset();
    const replacementPreload = service.preload("D:\\note.md");
    expect(client.inspect).toHaveBeenCalledOnce();
    oldInspection.resolve(inspection({ reasonCode: "stale" }));
    await oldPreload;
    await replacementPreload;

    expect(service.peek("D:\\note.md")).toMatchObject({
      inspection: { reasonCode: "replacement" },
    });
  });

  it.each([false, true])("keeps the replacement preload after invalidation (whole cache=%s)", async (all) => {
    const stale = deferred<ReturnType<typeof inspection>>();
    const replacement = deferred<ReturnType<typeof inspection>>();
    const inspect = vi.fn()
      .mockImplementationOnce(() => stale.promise)
      .mockImplementationOnce(() => replacement.promise);
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const path = "D:\\note.md";
    const old = service.preload(path);
    service.invalidate(all ? undefined : path);
    const current = service.preload(path);
    stale.resolve(inspection({ reasonCode: "stale" }));
    await old;
    expect(service.peek(path)).toBeNull();
    expect(service.preload(path)).toBe(current);
    expect(inspect).toHaveBeenCalledTimes(2);
    replacement.resolve(inspection({ reasonCode: "replacement" }));
    await current;
    expect(service.peek(path)).toMatchObject({ inspection: { reasonCode: "replacement" } });
  });

  it.each([false, true])("ignores a superseded preload error (whole cache=%s)", async (all) => {
    const stale = deferred<ReturnType<typeof inspection>>();
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockImplementationOnce(() => stale.promise)
        .mockResolvedValueOnce(inspection({ reasonCode: "replacement" })),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const path = "D:\\note.md";
    const old = service.preload(path);
    service.invalidate(all ? undefined : path);
    const replacementPreload = service.preload(path);
    stale.reject(new Error("late failure from the removed source"));
    await old;
    await replacementPreload;
    expect(service.peek(path)).toMatchObject({ inspection: { reasonCode: "replacement" } });
  });

  it("does not let an old projection rejection clear its replacement", async () => {
    const oldProjection = deferred<ReturnType<typeof projection>>();
    const replacementProjection = deferred<ReturnType<typeof projection>>();
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn()
        .mockImplementationOnce(() => oldProjection.promise)
        .mockImplementationOnce(() => replacementProjection.promise),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const oldRequest = service.forFile("D:\\old.md");
    const oldExpectation = expect(oldRequest).rejects.toThrow("stale projection");
    const oldSignal = vi.mocked(client.runtimeCapabilities).mock.calls[0][0];
    service.reset();
    expect(oldSignal?.aborted).toBe(true);
    const replacement = service.forFile("D:\\replacement.md");
    oldProjection.reject(new Error("stale projection"));
    await oldExpectation;
    const sharedReplacement = service.forFile("D:\\shared.md");
    replacementProjection.resolve(projection());
    await Promise.all([replacement, sharedReplacement]);

    expect(client.runtimeCapabilities).toHaveBeenCalledTimes(2);
  });

  it("keeps superseded sidebar queries out of the process queue after repeated refreshes", async () => {
    const coordinator = new DocWenProcessCoordinator();
    const foreground = deferred<void>();
    const occupied = coordinator.run(() => foreground.promise, [], 30_000);
    const started: number[] = [];
    const supersededCount = 4;
    const refreshedProjection = projection();
    refreshedProjection.capabilities.push(
      capability("convert.markdown.to_xlsx", "convert", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    );
    let requestCount = 0;
    const runtimeCapabilities = vi.fn((signal?: AbortSignal) => {
      const index = requestCount++;
      return coordinator.run(async () => {
        started.push(index);
        return index === supersededCount ? refreshedProjection : projection();
      }, [signal], 30_000);
    });
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspection()), runtimeCapabilities,
    } as unknown as DocWenClient);
    const signal = new AbortController().signal;
    const superseded = Array.from({ length: supersededCount }, () => {
      const result = expect(service.previewFile("Note.md", signal, true)).rejects.toMatchObject({ code: "cli_cancelled" });
      service.refresh();
      return result;
    });
    const latest = service.previewFile("Note.md", signal, true);
    const abortedWhileQueued = runtimeCapabilities.mock.calls.map(([requestSignal]) => requestSignal?.aborted);

    foreground.resolve();
    await Promise.all([occupied, ...superseded]);
    expect(abortedWhileQueued).toEqual([true, true, true, true, false]);
    expect(service.findConversionRoute(await latest, "xlsx")).not.toBeNull();
    expect(started).toEqual([supersededCount]);
  });

  it.each(["preview", "action"])("releases the process queue when its only %s is cancelled", async kind => {
    const coordinator = new DocWenProcessCoordinator();
    const started = deferred<void>();
    let requests = 0;
    const runtimeCapabilities = vi.fn((signal?: AbortSignal) => {
      const index = requests++;
      return coordinator.run(async () => {
        if (index === 0) {
          await new Promise<never>((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
            started.resolve();
          });
        }
        return projection();
      }, [signal], 30_000);
    });
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspection()), runtimeCapabilities,
    } as unknown as DocWenClient);
    const caller = new AbortController();
    const first = kind === "preview" ? service.previewFile("Note.md", caller.signal, false)
      : service.requireAction("Note.md", "convert", caller.signal);
    try {
      await started.promise;
      const nextCommand = coordinator.run(async () => "ready", [], 30_000);
      caller.abort();
      await expect(first).rejects.toBe(caller.signal.reason);
      expect(runtimeCapabilities.mock.calls[0][0]?.aborted).toBe(true);
      await expect(nextCommand).resolves.toBe("ready");

      const next = await service.previewFile("Other.md", new AbortController().signal, false);
      expect(service.findConversionRoute(next, "docx")).not.toBeNull();
      expect(runtimeCapabilities).toHaveBeenCalledTimes(2);
    } finally {
      service.reset();
    }
  });

  it("keeps a shared query for another preview and caches its successful result", async () => {
    const pending = deferred<ReturnType<typeof projection>>();
    const runtimeCapabilities = vi.fn((_signal?: AbortSignal) => pending.promise);
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspection()), runtimeCapabilities,
    } as unknown as DocWenClient);
    const first = new AbortController();
    const other = new AbortController();
    const closing = service.previewFile("First.md", first.signal, false);
    const open = service.previewFile("Other.md", other.signal, false);
    first.abort();
    await expect(closing).rejects.toBe(first.signal.reason);
    expect(runtimeCapabilities.mock.calls[0][0]?.aborted).toBe(false);

    pending.resolve(projection());
    expect(service.findConversionRoute(await open, "docx")).not.toBeNull();
    await service.requireAction("Third.md", "convert");
    expect(runtimeCapabilities).toHaveBeenCalledOnce();
  });

  it.each(["cancellation", "capability failure"])("holds the chooser lease through inspection cleanup after %s", async outcome => {
    const pendingProjection = deferred<ReturnType<typeof projection>>();
    const { inspect, cleanupStarted, cleanup, warning } = inspectionWithHeldCleanup();
    const runtimeCapabilities = vi.fn((_signal?: AbortSignal) => pendingProjection.promise);
    const service = new DocWenCapabilityService({ inspect, runtimeCapabilities } as unknown as DocWenClient);
    const operations = new OperationCoordinator();
    const lease = operations.begin({ key: "file-menu:Note.md", kind: "choose-action" });
    const active = service.forFile("Note.md", lease.signal).finally(() => lease.finish());
    const failure = new Error("Capability discovery failed.");
    try {
      if (outcome === "cancellation") operations.cancelGeneration(lease.generation);
      else pendingProjection.reject(failure);
      const expected = outcome === "cancellation" ? lease.signal.reason : failure;
      const finished = expect(active).rejects.toBe(expected);
      await cleanupStarted.promise;
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(operations.hasPendingWork).toBe(true);
      if (outcome === "cancellation") expect(runtimeCapabilities.mock.calls[0][0]?.aborted).toBe(true);

      const settledOnQuit = vi.fn();
      const shutdown = operations.shutdown().then(settledOnQuit);
      await Promise.resolve();
      expect(settledOnQuit).not.toHaveBeenCalled();
      cleanup.resolve();
      await finished;
      await shutdown;
      expect(getFailureWarnings(expected)).toEqual([warning]);
      expect(settledOnQuit).toHaveBeenCalledExactlyOnceWith(true);
      expect(operations.hasPendingWork).toBe(false);
    } finally {
      cleanup.resolve();
      pendingProjection.resolve(projection());
      operations.dispose();
      service.reset();
    }
  });

  it.each(["confirmed", "unconfirmed"])("reports the right failure when inspection cleanup is %s", async state => {
    const pendingProjection = deferred<ReturnType<typeof projection>>();
    const pendingInspection = deferred<ReturnType<typeof inspection>>();
    const cancellation = deferred<void>();
    const service = new DocWenCapabilityService({
      inspect: vi.fn((_input: unknown, signal: AbortSignal) => {
        signal.addEventListener("abort", () => cancellation.resolve(), { once: true });
        return pendingInspection.promise;
      }),
      runtimeCapabilities: vi.fn(() => pendingProjection.promise),
    } as unknown as DocWenClient);
    const discoveryFailure = new LocalCliError("cli_invalid_response", "Malformed capability list.");
    const cleanupFailure = new LocalCliError("cli_cleanup_failed", "Inspection cleanup failed.", { cleanupState: state });
    const warning: OperationWarning = { code: "input_cleanup_failed", phase: "cleanup", detailCode: "EPERM" };
    recordFailureWarning(cleanupFailure, warning);
    const expected = state === "confirmed" ? discoveryFailure : cleanupFailure;
    const settled = expect(service.forFile("Note.md")).rejects.toBe(expected);
    pendingProjection.reject(discoveryFailure);
    await cancellation.promise;
    pendingInspection.reject(cleanupFailure);
    await settled;
    expect(getFailureWarnings(expected)).toEqual([warning]);
  });

  it.each(["sidebar preview", "preload"])("waits for inspection cleanup when capability discovery fails during %s", async consumer => {
    const pendingProjection = deferred<ReturnType<typeof projection>>();
    const held = inspectionWithHeldCleanup();
    const inspect = vi.fn().mockImplementationOnce(held.inspect).mockResolvedValue(inspection());
    const service = new DocWenCapabilityService({
      inspect,
      runtimeCapabilities: vi.fn().mockReturnValueOnce(pendingProjection.promise).mockResolvedValue(projection()),
    } as unknown as DocWenClient);
    const failure = new LocalCliError("cli_invalid_envelope", "Malformed capability list.");
    const first = consumer === "sidebar preview"
      ? service.previewFile("First.md", new AbortController().signal, false)
      : service.preload("First.md");
    const next = consumer === "preload" ? service.preload("Next.md") : undefined;
    const finished = vi.fn();
    void first.then(finished, finished);
    pendingProjection.reject(failure);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(held.inspect.mock.calls[0][1].aborted).toBe(true);
      await held.cleanupStarted.promise;
      expect(finished).not.toHaveBeenCalled();
      expect(inspect).toHaveBeenCalledOnce();
      expect(service.peek("First.md")).toBeNull();

      held.cleanup.resolve();
      if (consumer === "sidebar preview") {
        await expect(first).rejects.toBe(failure);
      } else {
        await first;
        expect(service.peek("First.md")).toBe(failure);
        await next;
        expect(inspect).toHaveBeenCalledTimes(2);
        expect(service.peek("Next.md")).toHaveProperty("inspection");
      }
      expect(getFailureWarnings(failure)).toEqual([held.warning]);
    } finally {
      held.cleanup.resolve();
      service.reset();
    }
  });

  it.each(["cancel", "inspection failure"])("releases a superseded projection when an action ends by %s", async outcome => {
    const oldProjection = deferred<ReturnType<typeof projection>>();
    const inspectionRequest = deferred<ReturnType<typeof inspection>>();
    const runtimeCapabilities = vi.fn((_signal?: AbortSignal) => oldProjection.promise);
    const service = new DocWenCapabilityService({
      inspect: vi.fn((_input: unknown, signal: AbortSignal) => {
        signal.addEventListener("abort", () => inspectionRequest.reject(signal.reason), { once: true });
        return inspectionRequest.promise;
      }),
      runtimeCapabilities,
    } as unknown as DocWenClient);
    const caller = new AbortController();
    const failure = new Error("The source could not be inspected.");
    const active = service.requireAction("Action.md", "convert", caller.signal);
    const retained = runtimeCapabilities.mock.calls[0][0];
    service.refresh();
    expect(retained?.aborted).toBe(false);

    if (outcome === "cancel") caller.abort(failure);
    else inspectionRequest.reject(failure);
    await expect(active).rejects.toBe(failure);
    expect(retained?.aborted).toBe(true);
    oldProjection.resolve(projection());
  });

  it.each(["validate", "number markdown", "convert"])("refreshes the cached routes while a live %s action finishes", async action => {
    const oldProjection = deferred<ReturnType<typeof projection>>();
    const refreshedProjection = projection();
    const word = sourceMarkdownDocxCapability();
    word.options_schema = { ...word.options_schema, properties: { proofread: { type: "object" } } };
    refreshedProjection.capabilities = [
      word,
      capability("convert.markdown.to_xlsx", "convert", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ];
    const runtimeCapabilities = vi.fn()
      .mockReturnValueOnce(oldProjection.promise)
      .mockResolvedValueOnce(refreshedProjection);
    const service = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue(inspection()), runtimeCapabilities,
    } as unknown as DocWenClient);
    const signal = new AbortController().signal;
    const active = service.requireAction("Action.md", action, signal);
    const oldPreload = service.preload("Old.md");
    const oldPreview = expect(service.previewFile("Old.md", signal, false)).rejects.toMatchObject({ name: "AbortError" });
    service.refresh();
    expect(runtimeCapabilities.mock.calls[0][0].aborted).toBe(false);

    const afterRefresh = await service.previewFile("Note.md", signal, true);
    expect(service.findConversionRoute(afterRefresh, "xlsx")).not.toBeNull();
    expect(service.findConversionRoute(afterRefresh, "docx")?.options).toEqual(["proofread"]);
    oldProjection.resolve(projection());
    const acquired = await active;
    expect(service.supportsAction(acquired, action)).toBe(true);
    expect(service.findConversionRoute(acquired, "xlsx")).toBeNull();
    await Promise.all([oldPreload, oldPreview]);
    expect(service.peek("Old.md")).toBeNull();
    await service.preload("Note.md");
    const cached = await service.previewFile("Note.md", signal, false);
    expect(cached).toBe(service.peek("Note.md"));
    expect(service.findConversionRoute(cached, "docx")?.options).toEqual(["proofread"]);
    expect(runtimeCapabilities).toHaveBeenCalledTimes(2);
  });

  it("invalidates only the selected preload", async () => {
    const firstInspection = deferred<ReturnType<typeof inspection>>();
    const secondInspection = deferred<ReturnType<typeof inspection>>();
    const client = {
      inspect: vi.fn((input: string) => input.endsWith("first.md")
        ? firstInspection.promise
        : secondInspection.promise),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);

    const first = service.preload("D:\\first.md");
    const second = service.preload("D:\\second.md");
    service.invalidate("D:\\first.md");
    firstInspection.resolve(inspection({ filePath: "D:\\first.md" }));
    secondInspection.resolve(inspection({ filePath: "D:\\second.md" }));
    await Promise.all([first, second]);

    expect(service.peek("D:\\first.md")).toBeNull();
    expect(service.peek("D:\\second.md")).toMatchObject({
      inspection: { filePath: "D:\\second.md" },
    });
  });

  it("rejects an undeclared typed input role before task planning", async () => {
    const client = {
      inspect: vi.fn().mockResolvedValue(inspection()),
      runtimeCapabilities: vi.fn().mockResolvedValue(projection()),
    } as unknown as DocWenClient;
    const service = new DocWenCapabilityService(client);
    const file = await service.requireAction("D:\\note.md", "convert");
    const route = service.requireConversionRoute(file, "docx");

    expect(() => service.requireTaskInputs(route, [
      {
        path: "D:\\note.md",
        kind: "document",
        role: "source",
        logicalPath: "note.md",
        mediaType: "text/markdown",
      },
      {
        path: "D:\\refs.bib",
        kind: "resource",
        role: "bibliography",
        logicalPath: "refs/a.bib",
        mediaType: "application/x-bibtex",
      },
    ])).toThrow(/undeclared/i);
  });
});
