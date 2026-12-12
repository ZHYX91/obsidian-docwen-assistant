import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OperationWarning } from "../src/docwen/operation-outcome";
import { DEFAULT_SETTINGS } from "../src/settings-model";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const state = vi.hoisted(() => ({
  notices: [] as string[],
  pickerItems: [] as Array<{ id: string }>,
  choose: undefined as ((item: { id: string } | null) => void) | undefined,
  openDialog: vi.fn(),
  getDeclaredMarkdownInputs: vi.fn(),
  contentSha256: "a".repeat(64),
  afterSnapshot: vi.fn<() => OperationWarning[]>(),
}));

vi.mock("obsidian", () => ({ TFile: class TFile {}, Modal: class Modal {} }));
vi.mock("../src/i18n", () => ({
  t: (key: string, values?: { count?: string; filename?: string }) => {
    if (values?.filename) return `${key}:${values.filename}`;
    if (values?.count) return `${key}:${values.count}`;
    return key;
  },
}));
vi.mock("../src/host/notices", () => ({ showNotice: (message: string) => state.notices.push(message) }));
vi.mock("../src/host/file-system", () => ({ pathExists: () => false }));
vi.mock("../src/host/export-target-snapshot", () => ({
  captureExportTarget: async () => ({
    publish: async <T>(_root: string, commit: () => Promise<T>): Promise<T> => commit(),
  }),
}));
vi.mock("../src/host/vault-files", () => ({ resolveAbsoluteFilePath: () => "D:\\Vault\\note.bin" }));
vi.mock("../src/host/confirm", () => ({ confirmDetectedFormat: vi.fn().mockResolvedValue(true) }));
vi.mock("../src/host/export-review", () => ({ confirmExport: vi.fn().mockResolvedValue(true) }));
vi.mock("../src/host/electron-dialogs", () => ({
  getElectronOpenDialog: () => ({
    showOpenDialog: state.openDialog,
  }),
}));
vi.mock("../src/host/vault-read-snapshot", () => ({
  VaultReadSnapshot: class VaultReadSnapshot {
    async run<T>(
      _file: unknown,
      _signal: AbortSignal,
      work: (snapshot: {
        inputPath: string;
        contentSha256: string;
        publish: <U>(commit: () => Promise<U>) => Promise<U>;
        sourceInput: unknown;
        inputs: unknown[];
        getDeclaredMarkdownInputs: () => Promise<{ inputs: unknown[] }>;
      }) => Promise<T>,
    ): Promise<{ value: T; warnings: OperationWarning[] }> {
      const sourceInput = {
        path: "D:\\Temp\\input.bin",
        kind: "document",
        role: "source",
        logicalPath: "note.md",
        mediaType: "text/markdown",
      };
      const declaredInputs = [
        sourceInput,
        {
          path: "D:\\Temp\\linked-1.png",
          kind: "resource",
          role: "linked_resource",
          logicalPath: "assets/chart.png",
          mediaType: "image/png",
        },
      ];
      const contentSha256 = state.contentSha256;
      state.getDeclaredMarkdownInputs.mockResolvedValue({ inputs: declaredInputs, resourceBindings: { authored_sha256: contentSha256, images: [{ authored_token: "![[chart.png]]", logical_path: "assets/chart.png" }] } });
      const value = await work({
        inputPath: "D:\\Temp\\input.bin",
        contentSha256,
        publish: async (commit) => commit(),
        sourceInput,
        inputs: [sourceInput],
        getDeclaredMarkdownInputs: state.getDeclaredMarkdownInputs,
      });
      return { value, warnings: state.afterSnapshot() };
    }
  },
}));
vi.mock("../src/utils/suggest-modal", () => ({
  pickItem: (_app: unknown, items: Array<{ id: string }>, _placeholder: string, signal: AbortSignal) =>
    new Promise((resolve) => {
      state.pickerItems = items;
      const cancel = () => resolve(null);
      signal.addEventListener("abort", cancel, { once: true });
      state.choose = (item) => {
        signal.removeEventListener("abort", cancel);
        resolve(item);
      };
    }),
}));

describe("ExportActions optimization discovery", () => {
  beforeEach(() => {
    resetState();
  });

  it("does not query optimization resources when Core advertises no action route", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const signal = new AbortController().signal;
    const runner = {
      presentCompletion: (summary: string) => state.notices.push(summary),
      presentWarnings: vi.fn(),
      run: async (_key: string, _message: string, action: (context: unknown) => Promise<void>) =>
        action({ signal, isCurrent: () => true }),
      presentFailure: vi.fn(),
    };
    const capability = {
      inspection: { decision: "allow" },
      admittedFormat: { mediaType: "application/octet-stream", binding: "original" },
      source: { id: "binary", category: "binary", routes: [] },
    };
    const capabilities = {
      requireAction: vi.fn().mockResolvedValue(capability),
      requireConversionRoute: vi.fn().mockReturnValue({ options: [] }),
      requireTaskInputs: vi.fn(),
      optimizationActionIds: vi.fn().mockReturnValue([]),
      findApplicableOptimizations: vi.fn().mockReturnValue([]),
    };
    const docwen = {
      optimizations: vi.fn(),
      convert: vi.fn().mockResolvedValue({ output: "D:\\Vault\\note.docx", outputs: [], bundleId: "bundle.1", warnings: [] }),
    };
    const actions = new ExportActions(
      {} as never,
      docwen as never,
      capabilities as never,
      () => ({} as never),
      runner as never,
    );

    await actions.toDocx({ path: "note.bin", name: "note.bin" } as never);

    expect(docwen.optimizations).not.toHaveBeenCalled();
    expect(state.getDeclaredMarkdownInputs).not.toHaveBeenCalled();
    expect(docwen.convert).toHaveBeenCalledOnce();
    expect(state.notices).toEqual(["noticeExportSuccess:note.docx"]);
  });

  it("offers only resources returned by the exact route-action to resource-id join", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const signal = new AbortController().signal;
    const runner = {
      presentCompletion: (summary: string) => state.notices.push(summary),
      presentWarnings: vi.fn(),
      run: async (_key: string, _message: string, action: (context: unknown) => Promise<void>) =>
        action({ signal, isCurrent: () => true }),
      presentFailure: vi.fn(),
    };
    const joined = { id: "gongwen", name: "Gongwen", scopes: ["opaque"] };
    const capability = {
      inspection: { decision: "allow" },
      admittedFormat: { mediaType: DOCX, binding: "original" },
      source: { id: "docx", category: "document", routes: [] },
    };
    const capabilities = {
      requireAction: vi.fn().mockResolvedValue(capability),
      requireConversionRoute: vi.fn().mockReturnValue({ options: [] }),
      requireTaskInputs: vi.fn(),
      optimizationActionIds: vi.fn().mockReturnValue(["gongwen"]),
      findApplicableOptimizations: vi.fn().mockReturnValue([joined]),
    };
    const docwen = {
      optimizations: vi.fn().mockResolvedValue([
        joined,
        { id: "unrelated", name: "Unrelated", scopes: [] },
      ]),
    };
    const actions = new ExportActions(
      {} as never,
      docwen as never,
      capabilities as never,
      () => ({} as never),
      runner as never,
    );

    const pending = actions.toMarkdown({ path: "note.docx", name: "note.docx" } as never);
    await vi.waitFor(() => expect(state.choose).toBeDefined());

    expect(docwen.optimizations).toHaveBeenCalledWith(signal);
    expect(capabilities.findApplicableOptimizations).toHaveBeenCalledWith(
      capability,
      [joined, { id: "unrelated", name: "Unrelated", scopes: [] }],
      "md",
    );
    expect(state.pickerItems.map((item) => item.id)).toEqual(["__none__", "gongwen"]);
    state.choose!(null);
    await pending;
  });

  it.each([false, true])("executes the selected optimizer and rejects a vanished route (unavailable=%s)", async (unavailable) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const signal = new AbortController().signal;
    const runner = advisoryRunner(signal);
    const selectedCapability = { capability_id: "opaque.gongwen", operation: "transform", optimization_id: "gongwen" };
    const capability = {
      inspection: { decision: "allow" },
      admittedFormat: { mediaType: DOCX, binding: "original" },
      source: { id: "docx", category: "document", routes: [] },
    };
    const resources = [{ id: "gongwen", name: "Gongwen", scopes: [] }];
    const capabilities = {
      requireAction: vi.fn().mockResolvedValue(capability),
      requireConversionRoute: vi.fn((_file, _target, optimization?: string) => {
        if (optimization === "gongwen" && unavailable) throw new Error("Optimizer unavailable");
        return optimization === "gongwen"
          ? { capabilityId: "opaque.gongwen", capability: selectedCapability, options: ["recognize_text"] }
          : { capabilityId: "ordinary", options: [] };
      }),
      requireTaskInputs: vi.fn(), optimizationActionIds: vi.fn().mockReturnValue(["gongwen"]),
      findApplicableOptimizations: vi.fn().mockReturnValue(resources),
    };
    const docwen = { optimizations: vi.fn().mockResolvedValue(resources), convert: vi.fn().mockResolvedValue({ output: "letter.md", outputs: [], bundleId: "bundle.1", warnings: [] }) };
    const actions = new ExportActions({} as never, docwen as never, capabilities as never, () => DEFAULT_SETTINGS, runner as never);
    const pending = actions.toMarkdown({ path: "letter.docx", name: "letter.docx" } as never);
    await vi.waitFor(() => expect(state.choose).toBeDefined());
    state.choose!({ id: "gongwen" });
    if (unavailable) {
      await expect(pending).rejects.toThrow("Optimizer unavailable");
      expect(docwen.convert).not.toHaveBeenCalled();
    } else {
      await pending;
      const { confirmExport } = await import("../src/host/export-review");
      expect(confirmExport).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining([
        { label: "exportReviewOptimization", value: "Gongwen" },
      ]), signal);
      expect(docwen.optimizations).toHaveBeenCalledOnce();
      expect(docwen.convert).toHaveBeenCalledWith(expect.objectContaining({ optimization: "gongwen", capabilityId: "opaque.gongwen", selectedCapability, supportedOptions: ["recognize_text"] }), signal);
    }
    expect(capabilities.requireConversionRoute).toHaveBeenLastCalledWith(capability, "md", "gongwen");
  });

  it("carries the exact route option set into Markdown conversion", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { confirmExport } = await import("../src/host/export-review");
    const signal = new AbortController().signal;
    const runner = advisoryRunner(signal);
    const capability = {
      inspection: { decision: "allow" },
      admittedFormat: { mediaType: DOCX, binding: "original" },
      source: { id: "docx", category: "document", routes: [] },
    };
    const supportedOptions = [
      "recognize_text",
      "preserve_resources",
      "render_dpi",
      "remove_numbering",
      "add_numbering",
      "numbering_scheme",
    ];
    const capabilities = {
      requireAction: vi.fn().mockResolvedValue(capability),
      requireConversionRoute: vi.fn().mockReturnValue({
        capabilityId: "convert.docx.to_markdown",
        options: supportedOptions,
        inputShape: { slots: [], undeclared_roles: "reject" },
      }),
      requireTaskInputs: vi.fn(),
      optimizationActionIds: vi.fn().mockReturnValue([]),
      findApplicableOptimizations: vi.fn().mockReturnValue([]),
    };
    const docwen = {
      optimizations: vi.fn(),
      numberingSchemes: vi.fn().mockResolvedValue([{ id: "legal", name: "Legal numbering" }]),
      convert: vi.fn().mockResolvedValue({
        output: "D:\\Vault\\note.md",
        outputs: [],
        bundleId: "bundle.1", warnings: [],
      }),
    };
    const actions = new ExportActions(
      {} as never,
      docwen as never,
      capabilities as never,
      () => ({
        ...DEFAULT_SETTINGS,
        renderDpi: 300,
        docToMdCleanNumbering: "remove",
        docToMdAddNumbering: "legal",
      }),
      runner as never,
    );

    const lookup = new AbortController();
    vi.mocked(confirmExport).mockImplementationOnce(async (_app, rows) => {
      const scheme = rows.find((row) => row.label === "settingsAddNumbering")!;
      expect(scheme.value).toBe("legal");
      expect(docwen.numberingSchemes).not.toHaveBeenCalled();
      await expect(scheme.resolveValue?.(lookup.signal)).resolves.toBe("Legal numbering");
      return true;
    });
    await actions.toMarkdown({ path: "note.docx", name: "note.docx" } as never);

    expect(docwen.numberingSchemes).toHaveBeenCalledExactlyOnceWith(lookup.signal);
    expect(docwen.convert).toHaveBeenCalledWith(expect.objectContaining({
      capabilityId: "convert.docx.to_markdown",
      supportedOptions,
      renderDpi: 300,
      cleanNumbering: "remove",
      addNumbering: "legal",
    }), signal);
  });
});

describe("ExportActions document proofreading", () => {
  beforeEach(() => {
    resetState();
  });

  it.each(["all", "partial", "none", "disabled"])("passes %s checks to document conversion without validating Markdown", async (mode) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { confirmExport } = await import("../src/host/export-review");
    const signal = new AbortController().signal;
    const docwen = {
      validate: vi.fn(),
      convert: vi.fn().mockResolvedValue({ output: "note.docx", warnings: [] }),
    };
    const settings = {
      ...markdownSettings(mode !== "disabled"),
      proofreadTypo: mode !== "none", proofreadSymbol: mode === "all",
      proofreadPunct: mode === "all", proofreadSensitive: mode === "all",
    };
    const actions = new ExportActions({} as never, docwen as never,
      advisoryCapabilities(markdownCapability()) as never, () => settings as never, advisoryRunner(signal) as never);
    await actions.toDocx({ path: "note.md", name: "note.md" } as never);
    expect(docwen.validate).not.toHaveBeenCalled();
    const request = docwen.convert.mock.calls[0][0];
    expect(request.checks).toEqual(mode === "disabled" ? undefined : mode === "all" ? ["all"] : mode === "none" ? ["none"] : ["typo"]);
    expect(vi.mocked(confirmExport).mock.lastCall?.[1].at(-1)?.label).toBe("settingsProofreadOnConvert");
    expect(state.notices).toEqual(["noticeExportSuccess:note.docx"]);
  });

  it.each([new Error("document proofreading failed"), new DOMException("cancelled", "AbortError")])("propagates conversion failure or cancellation without a success notice", async (error) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const docwen = { validate: vi.fn(), convert: vi.fn().mockRejectedValue(error) };
    const actions = new ExportActions({} as never, docwen as never, advisoryCapabilities(markdownCapability()) as never,
      () => markdownSettings(true) as never, advisoryRunner(new AbortController().signal) as never);
    await expect(actions.toDocx({ path: "note.md", name: "note.md" } as never)).rejects.toBe(error);
    expect(docwen.validate).not.toHaveBeenCalled();
    expect(state.notices).toEqual([]);
  });

  it.each([true, false])("handles an older backend explicitly (enabled=%s)", async (enabled) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { confirmExport } = await import("../src/host/export-review");
    vi.mocked(confirmExport).mockClear();
    const capabilities = advisoryCapabilities(markdownCapability());
    capabilities.requireConversionRoute.mockReturnValue({ options: [] } as never);
    const docwen = { validate: vi.fn(), convert: vi.fn().mockResolvedValue({ output: "note.docx", warnings: [] }) };
    const actions = new ExportActions({} as never, docwen as never, capabilities as never,
      () => markdownSettings(enabled) as never, advisoryRunner(new AbortController().signal) as never);
    const pending = actions.toDocx({ path: "note.md", name: "note.md" } as never);
    if (enabled) {
      await expect(pending).rejects.toMatchObject({ code: "cli_document_proofread_unavailable" });
      expect(confirmExport).not.toHaveBeenCalled();
      expect(docwen.convert).not.toHaveBeenCalled();
      expect(state.notices).toEqual([]);
    } else {
      await pending;
      expect(docwen.convert).toHaveBeenCalledOnce();
    }
    expect(docwen.validate).not.toHaveBeenCalled();
  });

  it("delegates Markdown source plus declared resources without consulting Number Suite projection", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const signal = new AbortController().signal;
    const runner = advisoryRunner(signal);
    const capability = markdownCapability();
    const capabilities = advisoryCapabilities(capability);
    const selectedCapability = { capability_id: "convert.markdown_source.to_docx" };
    capabilities.requireConversionRoute.mockReturnValue({
      capabilityId: "convert.markdown_source.to_docx",
      capability: selectedCapability,
      options: [
        "remove_numbering",
        "add_numbering",
        "numbering_scheme",
        "heading_numbering_render_mode",
        "heading_merge_mode",
        "markdown_extensions",
      ],
    });
    const docwen = {
      optimizations: vi.fn(),
      validate: vi.fn(),
      convert: vi.fn().mockResolvedValue({
        output: "D:\\Vault\\note.docx",
        outputs: ["D:\\Vault\\note.docx"],
        bundleId: "bundle.1", warnings: [],
      }),
    };
    const actions = new ExportActions(
      {} as never,
      docwen as never,
      capabilities as never,
      () => ({
        ...markdownSettings(false),
        mdToDocCleanNumbering: "remove",
        mdToDocAddNumbering: "legal",
        headingNumberingRenderMode: "word_native",
      }) as never,
      runner as never,
    );

    await actions.toDocx({ path: "note.md", name: "note.md" } as never);

    expect(state.getDeclaredMarkdownInputs).toHaveBeenCalledOnce();
    expect(docwen.convert).toHaveBeenCalledWith(expect.objectContaining({
      inputs: [
        expect.objectContaining({ role: "source", mediaType: "text/markdown" }),
        expect.objectContaining({ role: "linked_resource", mediaType: "image/png" }),
      ],
      capabilityId: "convert.markdown_source.to_docx",
      selectedCapability,
      cleanNumbering: "remove",
      markdownResourceBindings: expect.objectContaining({
        images: [{ authored_token: "![[chart.png]]", logical_path: "assets/chart.png" }],
      }),
      addNumbering: "legal",
      headingNumberingRenderMode: "word_native",
      outputDirectory: resolve("D:\\Vault"),
    }), signal);
    expect(docwen.convert.mock.calls[0][0]).not.toHaveProperty("markdownExtensions");
    expect(state.notices).toEqual(["noticeExportSuccess:note.docx"]);
    expect(runner.presentFailure).not.toHaveBeenCalled();
  });
});

function resetState(): void {
  state.contentSha256 = "a".repeat(64);
  state.afterSnapshot.mockReset().mockReturnValue([]);
  state.notices.length = 0;
  state.pickerItems = [];
  state.choose = undefined;
  state.openDialog.mockReset().mockResolvedValue({ canceled: false, filePaths: ["D:\\Vault"] });
  state.getDeclaredMarkdownInputs.mockReset();
}

describe("export review before content operations", () => {
  beforeEach(resetState);

  it("starts neither proofreading nor conversion after cancelling review", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { confirmExport } = await import("../src/host/export-review");
    vi.mocked(confirmExport).mockResolvedValueOnce(false);
    const docwen = { optimizations: vi.fn(), validate: vi.fn(), convert: vi.fn() };
    const actions = new ExportActions(
      {} as never, docwen as never, advisoryCapabilities(markdownCapability()) as never,
      () => markdownSettings(true) as never, advisoryRunner(new AbortController().signal) as never,
    );
    await actions.toDocx({ path: "note.md", name: "note.md" } as never);
    expect(docwen.validate).not.toHaveBeenCalled();
    expect(docwen.convert).not.toHaveBeenCalled();
    expect(state.notices).toEqual([]);
  });

  it("uses the settings shown for review even if live settings change while it is open", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { confirmExport } = await import("../src/host/export-review");
    const settings = { ...DEFAULT_SETTINGS, proofreadOnConvert: true, mdToDocCleanNumbering: "remove" as const };
    vi.mocked(confirmExport).mockImplementationOnce(async () => {
      settings.proofreadOnConvert = false;
      settings.proofreadTypo = false;
      settings.headingMergeMode = "never";
      return true;
    });
    const docwen = {
      optimizations: vi.fn(),
      validate: vi.fn().mockResolvedValue({ issues: [], warnings: [] }),
      convert: vi.fn().mockResolvedValue({ output: "/results/note.docx", warnings: [] }),
    };
    const actions = new ExportActions(
      {} as never, docwen as never, advisoryCapabilities(markdownCapability()) as never,
      () => settings, advisoryRunner(new AbortController().signal) as never,
    );
    await actions.toDocx({ path: "note.md", name: "note.md" } as never);
    expect(docwen.validate).not.toHaveBeenCalled();
    expect(docwen.convert).toHaveBeenCalledWith(expect.objectContaining({ checks: ["all"] }), expect.anything());
    expect(docwen.convert).toHaveBeenCalledWith(expect.objectContaining({ cleanNumbering: "remove" }), expect.anything());
    expect(docwen.convert.mock.calls[0][0]).not.toHaveProperty("headingMergeMode");
  });
});

function advisoryRunner(signal: AbortSignal) {
  return {
    presentCompletion: (summary: string) => state.notices.push(summary),
    presentWarnings: vi.fn(),
    run: async (_key: string, _message: string, action: (context: unknown) => Promise<void>) =>
      action({ signal, isCurrent: () => !signal.aborted }),
    presentFailure: vi.fn(),
  };
}

function markdownCapability() {
  return {
    inspection: { decision: "allow" },
    admittedFormat: { mediaType: "text/markdown", binding: "original" },
    source: { id: "markdown", category: "markdown", routes: [] },
  };
}

function advisoryCapabilities(capability: ReturnType<typeof markdownCapability>) {
  return {
    requireAction: vi.fn().mockResolvedValue(capability),
    requireConversionRoute: vi.fn().mockReturnValue({ options: ["proofread"], capability: {
      capability_id: "convert.markdown_source.to_docx",
      options_schema: { properties: { proofread: { type: "object", additionalProperties: false, properties: {
        enable_symbol_pairing: { type: "boolean" }, enable_symbol_correction: { type: "boolean" },
        enable_typos_rule: { type: "boolean" }, enable_sensitive_word: { type: "boolean" },
      } } } },
    } }),
    requireTaskInputs: vi.fn(),
    optimizationActionIds: vi.fn().mockReturnValue([]),
    findApplicableOptimizations: vi.fn().mockReturnValue([]),
  };
}

function markdownSettings(proofreadOnConvert: boolean) {
  return {
    proofreadOnConvert,
    proofreadTypo: true,
    proofreadSymbol: true,
    proofreadPunct: true,
    proofreadSensitive: true,
    headingMergeMode: "punct_required",
    mdToDocCleanNumbering: "default",
    mdToDocAddNumbering: "default",
    headingNumberingRenderMode: "default",
  };
}

describe("Excel template choice", () => {
  beforeEach(resetState);

  it.each(["direct", "template", "empty"])("exports with the %s choice", async (choice) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { confirmExport } = await import("../src/host/export-review");
    vi.mocked(confirmExport).mockClear();
    const templateId = `template.xlsx.${"a".repeat(64)}`;
    const capabilities = advisoryCapabilities(markdownCapability());
    capabilities.requireConversionRoute.mockReturnValue({ options: ["template_name"] });
    const docwen = {
      templates: vi.fn().mockResolvedValue(choice === "empty" ? [] : [{ id: templateId, name: "Sheet template", origin: "builtin" }]),
      convert: vi.fn().mockResolvedValue({ output: "note.xlsx", outputs: [], bundleId: "bundle.1", warnings: [] }),
    };
    const actions = new ExportActions(
      {} as never, docwen as never, capabilities as never,
      () => DEFAULT_SETTINGS, advisoryRunner(new AbortController().signal) as never,
    );
    const pending = actions.toXlsx({ path: "note.md", name: "note.md" } as never);
    if (choice !== "empty") {
      await vi.waitFor(() => expect(state.choose).toBeDefined());
      expect(docwen.convert).not.toHaveBeenCalled();
      expect(state.pickerItems.map((item) => item.id)).toEqual(["", templateId]);
      state.choose!(state.pickerItems[choice === "direct" ? 0 : 1]);
    }
    await pending;
    expect(docwen.convert).toHaveBeenCalledOnce();
    const options = docwen.convert.mock.calls[0][0];
    const rows = vi.mocked(confirmExport).mock.calls[0][1];
    if (choice === "template") {
      expect(options.template).toBe(templateId);
      expect(rows).toContainEqual({ label: "exportReviewTemplate", value: "Sheet template · pickerTemplateBuiltin" });
      expect(options).not.toHaveProperty("selectedTemplate");
    } else {
      expect(options.template).toBeUndefined();
      expect(rows.some((row) => row.label === "exportReviewTemplate")).toBe(false);
    }
    expect(state.notices).not.toContain("noticeNoTemplatesAvailable");
    expect(options).not.toHaveProperty("checks");
    expect(rows.some((row) => row.label === "settingsProofreadOnConvert")).toBe(false);
  });
});


describe("export operation ownership", () => {
  beforeEach(resetState);

  it.each(["rename", "edit"])("keeps the selected file identity and uses fresh content after a source %s", async (change) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const source = { path: "note.md", name: "note.md" };
    const capabilities = advisoryCapabilities(markdownCapability());
    capabilities.requireConversionRoute.mockReturnValue({ options: ["template_name"] });
    const docwen = {
      templates: vi.fn().mockResolvedValue([{ id: "template.one", name: "One", origin: "builtin", isDefault: true }]),
      convert: vi.fn(),
    };
    const actions = new ExportActions(
      {} as never, docwen as never, capabilities as never,
      () => ({ ...DEFAULT_SETTINGS, proofreadOnConvert: false }), advisoryRunner(new AbortController().signal) as never,
    );
    const pending = actions.toDocx(source as never);
    const expected = change === "rename" ? expect(pending).rejects.toMatchObject({ code: "vault_target_changed" }) : pending;
    await vi.waitFor(() => expect(state.choose).toBeDefined());
    if (change === "rename") source.path = "moved.md";
    else state.contentSha256 = "b".repeat(64);
    state.choose!(state.pickerItems[0]);

    await expected;
    if (change === "rename") {
      expect(docwen.convert).not.toHaveBeenCalled();
    } else {
      expect(docwen.convert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        template: "template.one",
        markdownResourceBindings: expect.objectContaining({ authored_sha256: "b".repeat(64) }),
      }), expect.anything());
    }
  });

  it("reports preflight cleanup warnings even when the export was cancelled", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const controller = new AbortController();
    const runner = advisoryRunner(controller.signal);
    const warning = { code: "input_cleanup_failed", phase: "cleanup" } as const;
    state.afterSnapshot.mockImplementationOnce(() => {
      controller.abort();
      return [warning];
    });
    const actions = new ExportActions(
      {} as never, {} as never, advisoryCapabilities(markdownCapability()) as never,
      () => DEFAULT_SETTINGS, runner as never,
    );

    await actions.toMarkdown({ path: "note.md", name: "note.md" } as never);

    expect(runner.presentWarnings).toHaveBeenCalledExactlyOnceWith([warning], "", "cancelled");
    expect(state.openDialog).not.toHaveBeenCalled();
  });

  it.each(["cancel", "unload", "replacement", "queued-choice"])("rejects a stale template choice after %s", async (action) => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const operations = new OperationCoordinator();
    const runner = new ActionRunner({} as never, operations);
    const capabilities = advisoryCapabilities(markdownCapability());
    capabilities.requireConversionRoute.mockReturnValue({ options: ["template_name"] });
    const docwen = {
      templates: vi.fn().mockResolvedValue([{ id: "template.one", name: "One", origin: "builtin", isDefault: true }]),
      convert: vi.fn(),
    };
    const actions = new ExportActions({} as never, docwen as never, capabilities as never, () => DEFAULT_SETTINGS, runner);
    const pending = actions.toDocx({ path: "note.md", name: "note.md" } as never);
    await vi.waitFor(() => expect(state.choose).toBeDefined());
    expect(operations.getSnapshot().operations).toHaveLength(1);
    const lateChoose = state.choose!;
    if (action === "queued-choice") lateChoose(state.pickerItems[0]);
    if (action === "unload") operations.dispose();
    else if (action === "replacement") operations.begin({ key: "export:note.md", kind: "export" }).finish();
    else operations.cancelAll();
    lateChoose(state.pickerItems[0]);
    await pending;
    expect(docwen.convert).not.toHaveBeenCalled();
    expect(state.openDialog).not.toHaveBeenCalled();
    expect(operations.getSnapshot().operations).toEqual([]);
  });

  it("ignores a native directory selection returned after cancellation", async () => {
    const { ExportActions } = await import("../src/actions/export-actions");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const operations = new OperationCoordinator();
    const runner = new ActionRunner({} as never, operations);
    const capabilities = advisoryCapabilities(markdownCapability());
    let settle!: (result: { canceled: boolean; filePaths: string[] }) => void;
    state.openDialog.mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
    const docwen = { convert: vi.fn() };
    const actions = new ExportActions({} as never, docwen as never, capabilities as never, () => DEFAULT_SETTINGS, runner);
    const pending = actions.toMarkdown({ path: "note.md", name: "note.md" } as never);
    await vi.waitFor(() => expect(state.openDialog).toHaveBeenCalledOnce());
    operations.cancelAll();
    settle({ canceled: false, filePaths: ["ignored-output"] });
    await pending;
    expect(docwen.convert).not.toHaveBeenCalled();
    expect(operations.getSnapshot().operations).toEqual([]);
  });
});
