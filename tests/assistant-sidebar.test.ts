import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileSystemAdapter, MarkdownView, TFile, type App, type WorkspaceLeaf } from "obsidian";
import { AssistantView, ASSISTANT_VIEW_TYPE } from "../src/assistant-view";
import { createAssistantExportActions, createAssistantSidebarOpener, AssistantSidebarClosedError } from "../src/host/assistant-sidebar";
import { DocWenCapabilityService } from "../src/docwen/capability-service";
import { initI18n, t, getSupportedLocales } from "../src/i18n";
import { OperationCoordinator } from "../src/runtime/operation-coordinator";
import { createAssistantViewActions, useObsidianDom } from "./helpers/obsidian-dom";

vi.mock("obsidian", async () => import("./helpers/obsidian-dom"));
useObsidianDom();

const fixtures: Array<{ views: AssistantView[]; operations: OperationCoordinator }> = [];
beforeEach(() => initI18n("en"));
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    for (const view of fixture.views) await view.onClose();
    fixture.operations.dispose();
  }
});

function createFixture() {
  const operations = new OperationCoordinator();
  const actions = createAssistantViewActions();
  const views: AssistantView[] = [];
  vi.mocked(actions.refreshExportCapabilities).mockImplementation(() => {
    for (const view of views) view.refreshActiveFile(true);
  });
  const leaves: WorkspaceLeaf[] = [];
  const attached = new Set<WorkspaceLeaf>();
  const current = { file: null as TFile | null, active: true };
  const container = { win: window, doc: document };
  const centerView = Object.assign(new MarkdownView({} as never), { getMode: () => "source", editor: { getValue: () => "" } });
  Object.defineProperty(centerView, "file", { get: () => current.file });
  const center = { view: centerView, getContainer: () => container } as unknown as WorkspaceLeaf;
  const app = {
    workspace: {
      rootSplit: container,
      getActiveFile: () => current.file,
      getLeavesOfType: vi.fn((type: string) => type === "markdown" ? current.file ? [center] : [] : leaves),
      getMostRecentLeaf: () => current.file ? center : null,
      iterateAllLeaves: (visit: (leaf: WorkspaceLeaf) => void) => { attached.forEach(visit); if (current.file) visit(center); },
      getRightLeaf: vi.fn(() => makeLeaf()),
      revealLeaf: vi.fn(async (_leaf: WorkspaceLeaf) => {}),
    },
    vault: { adapter: Object.assign(new FileSystemAdapter(), { getBasePath: () => "/vault" }), getFileByPath: (path: string) => current.file?.path === path ? current.file : null },
  };
  function makeLeaf() {
    const leaf = {
      app,
      getContainer: () => container,
      view: {} as AssistantView,
      isDeferred: false,
      setViewState: vi.fn(async () => {
        leaf.view = new AssistantView(leaf as never, operations, actions);
        views.push(leaf.view);
        leaves.push(leaf as unknown as WorkspaceLeaf);
        await leaf.view.onOpen();
      }),
      loadIfDeferred: vi.fn(async () => {}),
      detach: vi.fn(() => {
        attached.delete(leaf as unknown as WorkspaceLeaf);
        const index = leaves.indexOf(leaf as unknown as WorkspaceLeaf);
        if (index !== -1) leaves.splice(index, 1);
        if (leaf.view instanceof AssistantView) void leaf.view.onClose();
      }),
    };
    attached.add(leaf as unknown as WorkspaceLeaf);
    return leaf;
  }
  const open = createAssistantSidebarOpener(app as unknown as App, operations, () => current.active);
  fixtures.push({ views, operations });
  return { actions, app, current, leaves, makeLeaf, open, operations, views };
}

function file(name: string): TFile {
  return Object.assign(new TFile(), { name, path: `Notes/${name}`, extension: name.split(".").at(-1)! });
}

function root(view: AssistantView): HTMLElement { return view.containerEl.children[1] as HTMLElement; }
function button(view: AssistantView, key: string): HTMLButtonElement {
  return root(view).querySelector<HTMLButtonElement>(`[data-docwen-view-key="${key}"]`)!;
}

describe("Assistant sidebar opening", () => {
  it("enables the primary action only for eligible files and has no duplicate refresh", async () => {
    const fixture = createFixture();
    const view = await fixture.open();
    const isDisabled = () => button(view, "proofread-current-file").disabled;
    expect(isDisabled()).toBe(true);
    fixture.current.file = file("B.md");
    view.refreshActiveFile();
    expect(isDisabled()).toBe(false);
    fixture.current.file = file("C.pdf");
    view.refreshActiveFile();
    expect(isDisabled()).toBe(true);
    expect(button(view, "refresh")).toBeNull();
  });

  it("opens with no file or backend and only runs actions after an explicit button click", async () => {
    const fixture = createFixture();
    const view = await fixture.open();
    expect(view.getViewType()).toBe("docwen-proofread-view");
    expect(view.getDisplayText()).toBe("DocWen Assistant");
    expect(fixture.app.workspace.getRightLeaf).toHaveBeenCalledWith(false);
    expect(fixture.app.workspace.revealLeaf).toHaveBeenCalledOnce();
    expect(fixture.operations.getSnapshot().operations).toEqual([]);
    expect(button(view, "open-current-file").disabled).toBe(true);
    expect(button(view, "proofread-current-file").disabled).toBe(true);
    expect(root(view).textContent).toContain(t("sidebarNoFile"));
    for (const [key, action] of Object.entries(fixture.actions)) if (key !== "getExportTargets") expect(action).not.toHaveBeenCalled();
    button(view, "open-gui").click();
    expect(fixture.actions.openGui).toHaveBeenCalledOnce();
    expect(fixture.actions.openCurrentFile).not.toHaveBeenCalled();
    expect(fixture.actions.proofreadCurrentFile).not.toHaveBeenCalled();
  });

  it("coalesces rapid opens and preserves the existing report, DOM, focus and scroll", async () => {
    const fixture = createFixture();
    let complete!: () => void;
    const ready = new Promise<void>((resolve) => { complete = resolve; });
    const leaf = fixture.makeLeaf();
    const setViewState = leaf.setViewState.getMockImplementation()!;
    leaf.setViewState.mockImplementation(async () => { await ready; await setViewState(); });
    fixture.app.workspace.getRightLeaf.mockReturnValue(leaf);
    const first = fixture.open();
    expect(fixture.open()).toBe(first);
    complete();
    const view = await first;
    fixture.current.file = file("Report.md");
    view.refreshActiveFile();
    view.updateResults([], fixture.current.file, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "0.24.1");
    const report = root(view).querySelector(".docwen-proofread-status");
    root(view).scrollTop = 82;
    button(view, "sort").focus();
    const focused = root(view).ownerDocument.activeElement;
    const update = vi.spyOn(view, "updateResults");
    expect(await fixture.open()).toBe(view);
    expect(fixture.leaves).toHaveLength(1);
    expect(leaf.setViewState).toHaveBeenCalledOnce();
    expect(fixture.app.workspace.revealLeaf).toHaveBeenCalledTimes(2);
    expect(root(view).querySelector(".docwen-proofread-status")).toBe(report);
    expect(root(view).scrollTop).toBe(82);
    expect(root(view).ownerDocument.activeElement).toBe(focused);
    expect(update).not.toHaveBeenCalled();
    for (const [key, action] of Object.entries(fixture.actions)) if (key !== "getExportTargets") expect(action).not.toHaveBeenCalled();
  });

  it("loads the host's deferred restored leaf without replacing its view state", async () => {
    const fixture = createFixture();
    const leaf = fixture.makeLeaf();
    leaf.isDeferred = true;
    fixture.leaves.push(leaf as unknown as WorkspaceLeaf);
    leaf.loadIfDeferred.mockImplementation(async () => {
      await leaf.setViewState();
      fixture.leaves.pop();
      leaf.isDeferred = false;
    });
    const view = await fixture.open();
    expect(view).toBe(leaf.view);
    expect(leaf.loadIfDeferred).toHaveBeenCalledOnce();
    expect(fixture.app.workspace.getRightLeaf).not.toHaveBeenCalled();
    expect(fixture.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
    expect(fixture.leaves).toHaveLength(1);
  });

  it("clears a failed opening so a later explicit attempt can succeed", async () => {
    const fixture = createFixture();
    fixture.app.workspace.getRightLeaf.mockImplementationOnce(() => { throw new Error("host unavailable"); });
    await expect(fixture.open()).rejects.toThrow("host unavailable");
    await expect(fixture.open()).resolves.toBeInstanceOf(AssistantView);
    expect(fixture.leaves).toHaveLength(1);
  });

  it.each([true, false])("distinguishes a detached new leaf from a failed live load (detached=%s)", async detached => {
    const f = createFixture();
    const leaf = f.makeLeaf();
    f.app.workspace.getRightLeaf.mockReturnValue(leaf);
    const error = new Error("host could not create the view");
    leaf.setViewState.mockImplementationOnce(async () => {
      if (detached) leaf.detach();
      throw error;
    });
    if (detached) await expect(f.open()).rejects.toBeInstanceOf(AssistantSidebarClosedError);
    else await expect(f.open()).rejects.toBe(error);
    expect(f.app.workspace.revealLeaf).not.toHaveBeenCalled();
  });

  it.each([
    ["synchronous", "resolve"], ["synchronous", "reject"], ["deferred", "resolve"], ["deferred", "reject"],
  ])("keeps the replacement view after a %s load and late %s", async (timing, outcome) => {
    const f = createFixture();
    const leaf = f.makeLeaf();
    f.app.workspace.getRightLeaf.mockReturnValue(leaf);
    const load = leaf.setViewState.getMockImplementation()!;
    let finish!: () => void;
    let opened!: () => void;
    const paused = new Promise<void>(resolve => { finish = resolve; });
    const firstOpen = new Promise<void>(resolve => { opened = resolve; });
    leaf.setViewState.mockImplementationOnce(async () => {
      if (timing === "deferred") await Promise.resolve();
      await load();
      opened();
      await paused;
      if (outcome === "reject") throw new Error("opening superseded");
    });
    const pending = f.open();
    await firstOpen;
    const old = leaf.view;
    await old.onClose();
    // The next view uses the same OperationCoordinator and the same workspace leaf.
    const replacement = new AssistantView(leaf as never, f.operations, createAssistantViewActions());
    f.views.push(replacement);
    leaf.view = replacement;
    await replacement.onOpen();
    finish();
    await expect(pending).rejects.toBeInstanceOf(AssistantSidebarClosedError);
    expect(f.app.workspace.revealLeaf).not.toHaveBeenCalled();
    expect(leaf.detach).not.toHaveBeenCalled();
    expect(replacement.captureLifetime()()).toBe(true);
  });

  it("keeps a live deferred-load error and treats a detached leaf as closed", async () => {
    const f = createFixture();
    const leaf = f.makeLeaf();
    leaf.isDeferred = true;
    f.leaves.push(leaf as unknown as WorkspaceLeaf);
    const failure = new Error("host could not restore the view");
    leaf.loadIfDeferred.mockRejectedValueOnce(failure);
    await expect(f.open()).rejects.toBe(failure);
    leaf.loadIfDeferred.mockImplementationOnce(async () => {
      leaf.detach();
      throw failure;
    });
    await expect(f.open()).rejects.toBeInstanceOf(AssistantSidebarClosedError);
    expect(f.app.workspace.revealLeaf).not.toHaveBeenCalled();
  });

  it("does not detach a replacement view from a reloaded runtime when an older opening settles", async () => {
    const fixture = createFixture();
    const leaf = fixture.makeLeaf();
    const setViewState = leaf.setViewState.getMockImplementation()!;
    const replacementOperations = new OperationCoordinator();
    const replacement = new AssistantView(leaf as never, replacementOperations, createAssistantViewActions());
    fixtures.push({ views: [replacement], operations: replacementOperations });
    leaf.setViewState.mockImplementation(async () => {
      await setViewState();
      await leaf.view.onClose();
      fixture.current.active = false;
      leaf.view = replacement;
      await replacement.onOpen();
    });
    fixture.app.workspace.getRightLeaf.mockReturnValue(leaf);
    await expect(fixture.open()).rejects.toBeInstanceOf(AssistantSidebarClosedError);
    expect(leaf.detach).not.toHaveBeenCalled();
    expect(leaf.view).toBe(replacement);
    expect(replacement.captureLifetime()()).toBe(true);
    expect(fixture.leaves).toEqual([leaf]);
    expect(fixture.app.workspace.revealLeaf).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"])("cleans the sidebar restored after unload when setViewState settles: %s", async outcome => {
    const fixture = createFixture();
    const leaf = fixture.makeLeaf();
    const setViewState = leaf.setViewState.getMockImplementation()!;
    leaf.setViewState.mockImplementation(async () => {
      await setViewState();
      fixture.current.active = false;
      if (outcome === "reject") throw new Error("opening interrupted");
    });
    fixture.app.workspace.getRightLeaf.mockReturnValue(leaf);
    await expect(fixture.open()).rejects.toBeInstanceOf(AssistantSidebarClosedError);
    expect(leaf.detach).toHaveBeenCalledOnce();
    expect(fixture.leaves).toEqual([]);
    expect(fixture.app.workspace.revealLeaf).not.toHaveBeenCalled();
    await expect(fixture.open()).rejects.toBeInstanceOf(AssistantSidebarClosedError);
    expect(fixture.app.workspace.getRightLeaf).toHaveBeenCalledOnce();
  });
});

describe("Assistant sidebar file controls", () => {
  it("binds every explicit file action to this window's current source", async () => {
    const fixture = createFixture();
    fixture.current.file = file("First.md");
    const view = await fixture.open();
    button(view, "open-current-file").focus();
    button(view, "open-current-file").click();
    button(view, "proofread-current-file").click();
    expect(fixture.actions.openCurrentFile).toHaveBeenCalledWith(fixture.current.file);
    expect(fixture.actions.proofreadCurrentFile).toHaveBeenCalledWith(fixture.current.file, view);
    fixture.current.file = file("Second.pdf");
    view.refreshActiveFile();
    expect(button(view, "open-current-file").disabled).toBe(false);
    expect(button(view, "proofread-current-file").disabled).toBe(true);
    expect(root(view).querySelector(".docwen-assistant-file-context")).toBeNull();
    fixture.current.file = null;
    view.refreshActiveFile();
    expect(button(view, "open-current-file").disabled).toBe(true);
    expect(button(view, "proofread-current-file").disabled).toBe(true);
    expect(root(view).textContent).toContain(t("sidebarNoFile"));
  });

  it("rechecks the file on click and ignores controls from a closed view lifetime", async () => {
    const fixture = createFixture();
    fixture.current.file = file("First.md");
    const view = await fixture.open();
    const openFile = button(view, "open-current-file");
    fixture.current.file = null;
    openFile.click();
    expect(fixture.actions.openCurrentFile).not.toHaveBeenCalled();
    const gui = button(view, "open-gui");
    await view.onClose();
    gui.click();
    await view.onOpen();
    gui.click();
    expect(fixture.actions.openGui).not.toHaveBeenCalled();
    button(view, "open-gui").click();
    expect(fixture.actions.openGui).toHaveBeenCalledOnce();
  });

  it("replaces proofreading with cancellation while preserving independent GUI access", async () => {
    const fixture = createFixture();
    fixture.current.file = file("First.md");
    const view = await fixture.open();
    const lease = fixture.operations.begin({ key: "proofread", kind: "proofread" });
    view.ownOperation(lease, fixture.current.file!);
    expect(button(view, "proofread-current-file").textContent).toBe(t("operationCancel"));
    expect(button(view, "open-gui").disabled).toBe(false);
    expect(button(view, "open-current-file").disabled).toBe(false);
    button(view, "proofread-current-file").click();
    expect(fixture.actions.proofreadCurrentFile).not.toHaveBeenCalled();
    lease.finish();
    expect(button(view, "proofread-current-file").disabled).toBe(false);
  });

  it.each(getSupportedLocales())("has named keyboard controls and correct text direction in %s", async (locale) => {
    initI18n(locale);
    const fixture = createFixture();
    const view = await fixture.open();
    const buttons = root(view).querySelectorAll<HTMLButtonElement>(".docwen-assistant-action");
    expect(buttons).toHaveLength(2);
    expect(Array.from(buttons, (item) => item.textContent)).toEqual([
      t("sidebarOpenGui"), t("sidebarOpenCurrent"),
    ]);
    expect(root(view).dir).toBe(locale === "ar" ? "rtl" : "ltr");
    expect(view.getViewType()).toBe(ASSISTANT_VIEW_TYPE);
    button(view, "open-gui").focus();
    expect(root(view).ownerDocument.activeElement).toBe(button(view, "open-gui"));
  });
});

describe("Assistant sidebar layout and exports", () => {
  it("ignores saved legacy tabs and presents actions before proofreading", async () => {
    const fixture = createFixture();
    const view = await fixture.open();
    await view.setState({ activeTab: "actions" });
    expect(view.getState()).toEqual({});
    expect(root(view).querySelector('[role="tablist"]')).toBeNull();
    const headings = Array.from(root(view).querySelectorAll("h3"), item => item.textContent);
    expect(headings).toEqual([t("sidebarActionsTitle"), t("sidebarProofreadTitle")]);
    initI18n("zh-CN");
    view.refreshLocale();
    expect(root(view).querySelector("h3")?.textContent).toBe(t("sidebarActionsTitle"));
  });

  it("discovers once in the visible actions area and exports only the checked file", async () => {
    const fixture = createFixture();
    fixture.current.file = file("Source.md");
    vi.mocked(fixture.actions.getExportTargets).mockResolvedValue(["docx"]);
    const view = await fixture.open();
    expect(fixture.actions.getExportTargets).toHaveBeenCalledOnce();
    view.refreshLocale();
    view.refreshActiveFile();
    await vi.waitFor(() => expect(button(view, "export-docx")).not.toBeNull());
    expect(button(view, "export-xlsx")).toBeNull();
    button(view, "export-docx").click();
    expect(fixture.actions.exportFile).toHaveBeenCalledWith(fixture.current.file, "docx");
    const previous = button(view, "export-docx");
    fixture.current.file = file("Different.pdf");
    previous.click();
    expect(fixture.actions.exportFile).toHaveBeenCalledTimes(1);
    expect(view.getCurrentFile()?.name).toBe("Different.pdf");
    await vi.waitFor(() => expect(fixture.actions.getExportTargets).toHaveBeenCalledTimes(2));
  });

  it("ignores late discovery after a file switch or close and cancels its signal", async () => {
    const fixture = createFixture();
    fixture.current.file = file("First.md");
    let complete!: (targets: readonly ["docx"]) => void;
    vi.mocked(fixture.actions.getExportTargets).mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const view = await fixture.open();
    const firstSignal = vi.mocked(fixture.actions.getExportTargets).mock.calls[0][1];
    fixture.current.file = file("Second.pdf");
    view.refreshActiveFile();
    complete(["docx"]);
    await vi.waitFor(() => expect(root(view).textContent).toContain(t("sidebarNoExports")));
    expect(firstSignal.aborted).toBe(true);
    expect(button(view, "export-docx")).toBeNull();
    vi.mocked(fixture.actions.getExportTargets).mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    button(view, "refresh-exports").click();
    expect(fixture.actions.refreshExportCapabilities).toHaveBeenCalledOnce();
    const closedSignal = vi.mocked(fixture.actions.getExportTargets).mock.calls.at(-1)![1];
    await view.onClose();
    expect(closedSignal.aborted).toBe(true);
    complete(["docx"]);
    await Promise.resolve();
    expect(button(view, "export-docx")).toBeNull();
  });

  it.each(["ready", "failed", "pending"])("rediscovers the same file after replacing a %s connection", async (state) => {
    const fixture = createFixture();
    fixture.current.file = file("Source.md");
    const discover = vi.mocked(fixture.actions.getExportTargets);
    let complete: (() => void) | undefined;
    if (state === "ready") discover.mockResolvedValueOnce(["docx"]);
    if (state === "failed") discover.mockRejectedValueOnce(new Error("Old connection"));
    if (state === "pending") discover.mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve(["docx"]);
    }));
    discover.mockResolvedValueOnce(["xlsx"]);
    const view = await fixture.open();
    if (state === "ready") await vi.waitFor(() => expect(button(view, "export-docx")).not.toBeNull());
    if (state === "failed") await vi.waitFor(() => expect(button(view, "export-retry")).not.toBeNull());

    view.refreshActiveFile(true);
    await vi.waitFor(() => expect(button(view, "export-xlsx")).not.toBeNull());
    if (complete) {
      expect(discover.mock.calls[0][1].aborted).toBe(true);
      complete();
      await Promise.resolve();
    }
    expect(discover).toHaveBeenCalledTimes(2);
    expect(button(view, "export-xlsx")).not.toBeNull();
    expect(button(view, "export-docx")).toBeNull();
    expect(button(view, "export-retry")).toBeNull();
  });

  it("keeps Word upgrade guidance visible without advertising an executable route", async () => {
    const fixture = createFixture();
    const integration = createAssistantExportActions(fixture.app as unknown as App, {
      preload: vi.fn(), previewFile: vi.fn().mockResolvedValue({ markdownWordUpgrade: true }),
      findConversionRoute: vi.fn().mockReturnValue(null),
    } as never, {} as never, {} as never, () => {});
    await expect(integration.getExportTargets(file("Note.md"), new AbortController().signal, false)).resolves.toEqual(["docx"]);
  });

  it("shares early active-leaf discovery with file-open even when the sidebar leaves immediately", async () => {
    const fixture = createFixture();
    let finish!: () => void;
    const inspect = vi.fn((_path: string, _signal: AbortSignal) => new Promise(resolve => {
      finish = () => resolve({
        detectedFormat: "txt", workflowCategory: "markdown", mediaType: "text/plain",
        decision: "allow", supportedActions: ["inspect"],
      });
    }));
    const capabilities = new DocWenCapabilityService({
      inspect, runtimeCapabilities: vi.fn().mockResolvedValue({ capabilities: [] }),
    } as never);
    const integration = createAssistantExportActions(
      fixture.app as unknown as App, capabilities, {} as never, {} as never, () => {},
    );
    const controller = new AbortController();
    const early = integration.getExportTargets(file("Plain.txt"), controller.signal, false);
    const [path, ownerSignal] = inspect.mock.calls[0];
    const opened = capabilities.preload(path, "if-needed");
    controller.abort();
    finish();
    await expect(early).rejects.toMatchObject({ name: "AbortError" });
    await opened;
    expect(ownerSignal.aborted).toBe(false);
    expect(inspect).toHaveBeenCalledOnce();
    expect(capabilities.peek(path)).toHaveProperty("inspection");
  });

  it("shows no available formats for a successfully inspected file without matching routes", async () => {
    const fixture = createFixture();
    fixture.current.file = file("Plain.txt");
    const capabilities = new DocWenCapabilityService({
      inspect: vi.fn().mockResolvedValue({
        detectedFormat: "txt", workflowCategory: "markdown", mediaType: "text/plain",
        decision: "allow", supportedActions: ["inspect"],
      }),
      runtimeCapabilities: vi.fn().mockResolvedValue({ capabilities: [] }),
    } as never);
    const integration = createAssistantExportActions(
      fixture.app as unknown as App, capabilities, {} as never, {} as never, () => {},
    );
    vi.mocked(fixture.actions.getExportTargets).mockImplementation(integration.getExportTargets);

    const view = await fixture.open();
    await vi.waitFor(() => expect(root(view).textContent).toContain(t("sidebarNoExports")));
    expect(button(view, "export-retry")).toBeNull();
    expect(button(view, "export-details")).toBeNull();
  });

  it("shows query failures with retry and details while GUI actions remain available", async () => {
    const fixture = createFixture();
    fixture.current.file = file("Source.md");
    const error = new Error("private backend details");
    let complete!: (targets: Array<"md" | "xlsx">) => void;
    vi.mocked(fixture.actions.getExportTargets).mockRejectedValueOnce(error)
      .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const view = await fixture.open();
    await vi.waitFor(() => expect(button(view, "export-retry")).not.toBeNull());
    expect(root(view).textContent).toContain(t("contextMenuCapabilityUnavailable"));
    expect(root(view).textContent).not.toContain(t("sidebarNoExports"));
    expect(root(view).textContent).not.toContain(error.message);
    button(view, "export-details").click();
    expect(fixture.actions.showExportFailure).toHaveBeenCalledWith(error);
    button(view, "open-gui").click();
    expect(fixture.actions.openGui).toHaveBeenCalledOnce();
    button(view, "export-retry").focus();
    button(view, "export-retry").click();
    expect(document.activeElement).toBe(button(view, "refresh-exports"));
    button(view, "open-gui").focus();
    complete(["md", "xlsx"]);
    await vi.waitFor(() => expect(button(view, "export-md")).not.toBeNull());
    expect(document.activeElement).toBe(button(view, "open-gui"));
    button(view, "export-xlsx").click();
    expect(fixture.actions.exportFile).toHaveBeenCalledWith(fixture.current.file, "xlsx");
  });

  it("discards a rejected query when the host file changes before its event arrives", async () => {
    const fixture = createFixture();
    fixture.current.file = file("First.md");
    let reject!: (error: Error) => void;
    vi.mocked(fixture.actions.getExportTargets)
      .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }))
      .mockResolvedValue(["xlsx"]);
    const view = await fixture.open();
    fixture.current.file = file("Second.csv");
    reject(new Error("first file failed"));
    await vi.waitFor(() => expect(button(view, "export-xlsx")).not.toBeNull());
    expect(button(view, "export-retry")).toBeNull();
    expect(view.getCurrentFile()?.name).toBe("Second.csv");
    button(view, "export-xlsx").click();
    expect(fixture.actions.exportFile).toHaveBeenCalledWith(fixture.current.file, "xlsx");
  });
});
