import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileSystemAdapter, MarkdownView, TFile, type App, type WorkspaceContainer, type WorkspaceLeaf } from "obsidian";
import { ActionRunner } from "../src/actions/action-runner";
import { ProofreadActions } from "../src/actions/proofread-actions";
import { AssistantView, type AssistantViewActions } from "../src/assistant-view";
import type { ProofreadIssue, TaskInput } from "../src/docwen";
import { initI18n, t } from "../src/i18n";
import { OperationCoordinator } from "../src/runtime/operation-coordinator";
import { ProofreadReportCache } from "../src/runtime/proofread-report-cache";
import { DEFAULT_SETTINGS } from "../src/settings-model";
import { useObsidianDom } from "./helpers/obsidian-dom";

vi.mock("obsidian", async () => import("./helpers/obsidian-dom"));
useObsidianDom();
beforeEach(() => initI18n("en"));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function issue(line = 0, text = "teh", rule = "typo"): ProofreadIssue {
  return {
    range: {
      start: { line, column: 0, offset: line * 4 },
      end: { line, column: text.length, offset: line * 4 + text.length },
    },
    matched_text: text, error_text: text, suggestion: "the", error_type: "typo", source: "fixture", rule_key: rule,
    fix: { kind: "replace_text", replacement: "the", applicable: true },
  };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Real action/snapshot/cache/view boundaries; the host and Core reply are the only substitutes. */
async function fixture() {
  const operations = new OperationCoordinator();
  const reports = new ProofreadReportCache();
  const root = { doc: document, win: window } as unknown as WorkspaceContainer;
  const recent = new Map<WorkspaceContainer, WorkspaceLeaf>();
  const files = new Map<string, TFile>();
  const markdownLeaves: WorkspaceLeaf[] = [];
  const views: AssistantView[] = [];
  const tasks: Promise<void>[] = [];
  const environment = { value: "core-instance:1;checks:all", coreVersion: null as string | null, coreVersionRevision: 0 };
  let globalFile: TFile | null = null;
  const steps: Array<{ issues: ProofreadIssue[]; producerVersion: string; started: ReturnType<typeof deferred<void>>; gate?: ReturnType<typeof deferred<void>> }> = [];
  const inspectedInputs: string[] = [];
  const app = {
    workspace: {
      getActiveFile: () => globalFile,
      getMostRecentLeaf: (container: WorkspaceContainer) => recent.get(container) ?? null,
      getLeavesOfType: (type: string) => type === "markdown" ? markdownLeaves : [],
      iterateAllLeaves: (visit: (leaf: WorkspaceLeaf) => void) => markdownLeaves.forEach(visit),
      revealLeaf: vi.fn(async () => {}),
    },
    vault: {
      adapter: Object.assign(new FileSystemAdapter(), { getBasePath: () => "/isolated-sidebar-fixture" }),
      getFileByPath: (path: string) => files.get(path) ?? null,
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      readBinary: vi.fn(async () => new TextEncoder().encode("disk text must not replace the live editor").buffer),
    },
  };
  const runner = new ActionRunner(app as unknown as App, operations);
  const failure = vi.spyOn(runner, "presentFailure").mockImplementation(() => {});
  const completion = vi.spyOn(runner, "presentCompletion").mockImplementation(() => {});
  const validate = vi.fn(async (input: TaskInput) => {
    inspectedInputs.push(await readFile(input.path, "utf8"));
    const step = steps.shift();
    if (!step) throw new Error("Unexpected Core validation: note changes must not start proofreading.");
    step.started.resolve();
    await step.gate?.promise;
    return { file: "source.md", issues: step.issues, warnings: [], producerVersion: step.producerVersion };
  });
  let currentView!: AssistantView;
  const proofread = new ProofreadActions(
    app as unknown as App, { validate } as never,
    { requireAction: async () => ({ admittedFormat: { binding: "original" } }) } as never,
    () => ({ ...DEFAULT_SETTINGS }), runner, async () => currentView,
  );
  const actions: AssistantViewActions = {
    openGui: vi.fn(async () => {}),
    openCurrentFile: vi.fn(async () => {}),
    proofreadCurrentFile: vi.fn((file, view) => {
      const task = proofread.run(file, view);
      tasks.push(task);
      return task;
    }),
    getExportTargets: vi.fn(async () => ["docx"] as const),
    refreshExportCapabilities: () => {
      for (const view of views) view.refreshActiveFile(true);
    },
    exportFile: vi.fn(async () => {}),
    showExportFailure: vi.fn(),
  };
  function note(path: string, text = "teh", container = root) {
    const file = Object.assign(new TFile(), { path, name: path.split("/").at(-1)!, extension: "md" });
    files.set(path, file);
    const state = { text, readingText: text, mode: "source" };
    const editor = {
      getValue: vi.fn(() => state.text),
      getLine: (line: number) => state.text.split("\n")[line] ?? "",
      lineCount: () => state.text.split("\n").length,
      getRange: (from: { line: number; ch: number }, to: { line: number; ch: number }) =>
        state.text.split("\n")[from.line].slice(from.ch, to.ch),
      focus: vi.fn(), setSelection: vi.fn(), scrollIntoView: vi.fn(),
    };
    const view = Object.assign(new MarkdownView({} as WorkspaceLeaf), {
      file, editor, getMode: () => state.mode, getViewData: () => state.readingText,
    });
    const leaf = { view, getContainer: () => container } as unknown as WorkspaceLeaf;
    markdownLeaves.push(leaf);
    return { file, state, editor, leaf, container };
  }
  function focus(target: ReturnType<typeof note>) {
    globalFile = target.file;
    recent.set(target.container, target.leaf);
    for (const view of views) view.refreshActiveFile();
  }
  async function open(container = root) {
    const leaf = { app, getContainer: () => container } as unknown as WorkspaceLeaf;
    const view = new AssistantView(leaf, operations, actions, reports, () => ({
      key: environment.value, coreVersion: environment.coreVersion, coreVersionRevision: environment.coreVersionRevision,
    }));
    currentView = view;
    views.push(view);
    await view.onOpen();
    return view;
  }
  function next(issues: ProofreadIssue[], held = false, producerVersion = "0.24.1") {
    const step = { issues, producerVersion, started: deferred<void>(), ...(held ? { gate: deferred<void>() } : {}) };
    steps.push(step);
    return step;
  }
  function clickProofread(view: AssistantView) {
    const count = tasks.length;
    const control = button(view, "proofread-current-file");
    expect(control.disabled).toBe(false);
    control.click();
    expect(tasks).toHaveLength(count + 1);
    return tasks[count];
  }
  async function run(view: AssistantView, issues: ProofreadIssue[]) {
    next(issues);
    await clickProofread(view);
    expect(failure).not.toHaveBeenCalled();
  }
  const f = { app, root, recent, files, markdownLeaves, views, operations, reports, environment, actions,
    proofread, validate, inspectedInputs, failure, completion, note, focus, open, next, clickProofread, run };
  cleanups.push(async () => {
    for (const view of views) await view.onClose();
    operations.dispose();
    reports.clear();
  });
  return f;
}

function button(view: AssistantView, key: string): HTMLButtonElement {
  const found = view.containerEl.querySelector<HTMLButtonElement>(`[data-docwen-view-key="${key}"]`);
  expect(found, `Sidebar control ${key}`).not.toBeNull();
  return found!;
}

function issues(view: AssistantView) {
  return Array.from(view.containerEl.querySelectorAll<HTMLButtonElement>(".docwen-proofread-item"));
}

describe("sidebar note context through the public proofreading action", () => {
  it.each([false, true])("finishes cached panel restoration after exports settle unless the user scrolls (user=%s)", async userScrolls => {
    const f = await fixture();
    const a = f.note("A.md");
    const b = f.note("B.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    view.containerEl.querySelector<HTMLElement>(".docwen-assistant-panel")!.scrollTop = 107;
    f.focus(b);
    await vi.waitFor(() => expect(view.containerEl.querySelector('[data-docwen-view-key="export-docx"]')).not.toBeNull());
    const discovered = deferred<readonly ["docx", "xlsx"]>();
    vi.mocked(f.actions.getExportTargets).mockImplementationOnce(() => discovered.promise);
    f.focus(a);
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    const panel = view.containerEl.querySelector<HTMLElement>(".docwen-assistant-panel")!;
    expect(view.containerEl.querySelector(".docwen-assistant-actions")?.getAttribute("aria-busy")).toBe("true");
    expect(f.reports.get(a.file)?.presentation.panelTop).toBe(107);
    // Happy DOM has no layout. Reproduce the range clamp observed in both real
    // Obsidian hosts while the export loading hint is shorter than its buttons.
    panel.scrollTop = 92;
    if (userScrolls) {
      panel.dispatchEvent(new window.WheelEvent("wheel", { bubbles: true, deltaY: -57 }));
      panel.scrollTop = 35;
    }
    discovered.resolve(["docx", "xlsx"]);
    await vi.waitFor(() => expect(view.containerEl.querySelector('[data-docwen-view-key="export-xlsx"]')).not.toBeNull());
    expect(panel.scrollTop).toBe(userScrolls ? 35 : 107);
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("does not restore an old cache position after an explicit format refresh", async () => {
    const f = await fixture();
    f.focus(f.note("A.md"));
    const view = await f.open();
    await f.run(view, [issue()]);
    const panel = view.containerEl.querySelector<HTMLElement>(".docwen-assistant-panel")!;
    panel.scrollTop = 42;
    const discovered = deferred<readonly ["docx", "xlsx"]>();
    vi.mocked(f.actions.getExportTargets).mockImplementationOnce(() => discovered.promise);
    button(view, "refresh-exports").click();
    discovered.resolve(["docx", "xlsx"]);
    await vi.waitFor(() => expect(view.containerEl.querySelector('[data-docwen-view-key="export-xlsx"]')).not.toBeNull());
    expect(panel.scrollTop).toBe(42);
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it.each(["pointer", "keyboard"])("restores a retained report when cancelling after returning to its note (%s)", async input => {
    const f = await fixture();
    const a = f.note("A.md");
    const b = f.note("B.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    view.containerEl.querySelector<HTMLElement>(".docwen-assistant-panel")!.scrollTop = 107;
    view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop = 140;
    const held = f.next([issue()], true);
    const work = f.clickProofread(view);
    await held.started.promise;
    f.focus(b);
    f.focus(a);
    await vi.waitFor(() => expect(view.containerEl.querySelector(".docwen-proofread-cancel")).not.toBeNull());
    view.containerEl.querySelector<HTMLElement>(".docwen-assistant-panel")!.scrollTop = 0;
    const cancel = button(view, "proofread-current-file");
    cancel.dispatchEvent(input === "pointer"
      ? new window.PointerEvent("pointerdown", { bubbles: true })
      : new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    cancel.click();
    held.gate!.resolve();
    await work;
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    expect(view.containerEl.querySelector<HTMLElement>(".docwen-assistant-panel")!.scrollTop).toBe(107);
    expect(view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop).toBe(140);
  });

  it("keeps sorting and pagination changed while export discovery is still pending", async () => {
    const f = await fixture();
    const a = f.note("A.md", Array(401).fill("teh").join("\n"));
    const b = f.note("B.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, Array.from({ length: 401 }, (_, line) => issue(line)));
    f.focus(b);
    await vi.waitFor(() => expect(view.containerEl.querySelector('[data-docwen-view-key="export-docx"]')).not.toBeNull());
    const discovered = deferred<readonly ["docx"]>();
    vi.mocked(f.actions.getExportTargets).mockImplementationOnce(() => discovered.promise);
    f.focus(a);
    await vi.waitFor(() => expect(issues(view)).toHaveLength(200));
    button(view, "sort").click();
    button(view, "load-more").click();
    expect(issues(view)).toHaveLength(400);
    f.focus(b);
    discovered.resolve(["docx"]);
    f.focus(a);
    await vi.waitFor(() => expect(view.containerEl.querySelector(".docwen-proofread-root")?.getAttribute("data-docwen-report-state")).toBe("ready"));
    expect.soft(issues(view)).toHaveLength(400);
    expect(button(view, "sort").getAttribute("data-icon")).toBe("list-ordered");
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("restores A and B's own reports, pagination and scroll without running Core on a note switch", async () => {
    const f = await fixture();
    const a = f.note("A.md", Array(401).fill("teh").join("\n"));
    const b = f.note("B.md", "bad");
    f.focus(a);
    const view = await f.open();
    await f.run(view, Array.from({ length: 401 }, (_, line) => issue(line)));
    view.containerEl.querySelector<HTMLButtonElement>(".docwen-proofread-more")!.click();
    expect(issues(view)).toHaveLength(400);
    button(view, "sort").click();
    expect(button(view, "sort").getAttribute("data-icon")).toBe("list-ordered");
    view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop = 321;

    f.focus(b);
    expect(issues(view)).toHaveLength(0);
    expect(f.validate).toHaveBeenCalledOnce();
    await f.run(view, [issue(0, "bad")]);
    expect(button(view, "sort").getAttribute("data-icon")).toBe("arrow-down-narrow-wide");
    expect(view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop).toBe(0);
    view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop = 17;

    f.focus(a);
    await vi.waitFor(() => expect(issues(view)).toHaveLength(400));
    expect(button(view, "sort").getAttribute("data-icon")).toBe("list-ordered");
    expect(view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop).toBe(321);
    f.focus(b);
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    expect(issues(view)[0].textContent).toContain("bad");
    expect(view.containerEl.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop).toBe(17);
    expect(f.validate).toHaveBeenCalledTimes(2);
  });

  it("reuses a zero-issue result after closing and reopening, while an unchecked note stays unchecked", async () => {
    const f = await fixture();
    const a = f.note("Clean.md", "already correct");
    const b = f.note("Unchecked.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, []);
    expect(view.containerEl.textContent).toContain(t("proofreadNoIssues"));
    f.focus(b);
    expect(view.containerEl.textContent).not.toContain(t("proofreadNoIssues"));
    await view.onClose();
    f.focus(a);
    const reopened = await f.open();
    await vi.waitFor(() => expect(reopened.containerEl.textContent).toContain(t("proofreadNoIssues")));
    expect(f.validate).toHaveBeenCalledOnce();
    expect(reopened.getState()).toEqual({});
  });

  it("invalidates unsaved edits and stale issue controls, then restores the exact source after undo", async () => {
    const f = await fixture();
    const a = f.note("Draft.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    expect(f.inspectedInputs).toEqual(["teh"]);
    expect(f.app.vault.readBinary).not.toHaveBeenCalled();
    const oldIssue = issues(view)[0];
    a.state.text = "unsaved replacement";
    view.refreshCurrentContent();
    await vi.waitFor(() => expect(issues(view)).toHaveLength(0));
    oldIssue.click();
    await Promise.resolve();
    expect(a.editor.setSelection).not.toHaveBeenCalled();

    a.state.text = "teh";
    view.refreshCurrentContent();
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("uses Reading view's displayed text for validation and cache identity", async () => {
    const f = await fixture();
    const a = f.note("Reading.md", "hidden editor text");
    a.state.mode = "preview";
    a.state.readingText = "teh";
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    expect(f.inspectedInputs).toEqual(["teh"]);
    a.state.readingText = "different displayed text";
    view.refreshActiveFile(true);
    await vi.waitFor(() => expect(issues(view)).toHaveLength(0));
    a.state.readingText = "teh";
    view.refreshCurrentContent();
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    expect(a.editor.getValue).not.toHaveBeenCalled();
  });

  it("finishes a still-open A in its own cache without replacing B or moving focus", async () => {
    const f = await fixture();
    const a = f.note("A.md");
    const b = f.note("B.md", "bad");
    f.focus(a);
    const view = await f.open();
    const held = f.next([issue()], true);
    const pending = f.clickProofread(view);
    await held.started.promise;
    f.focus(b);
    const external = document.createElement("button");
    document.body.append(external);
    external.focus();
    held.gate!.resolve();
    await pending;
    expect(view.getCurrentFile()).toBe(b.file);
    expect(issues(view)).toHaveLength(0);
    expect(document.activeElement).toBe(external);
    expect(f.failure).not.toHaveBeenCalled();
    f.focus(a);
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("rejects A's late result if the originating editor was replaced by B in the same leaf", async () => {
    const f = await fixture();
    const a = f.note("A.md");
    const b = f.note("B.md", "bad");
    f.focus(a);
    const view = await f.open();
    const held = f.next([issue()], true);
    const pending = f.clickProofread(view);
    await held.started.promise;
    a.leaf.view = b.leaf.view;
    f.markdownLeaves.splice(f.markdownLeaves.indexOf(b.leaf), 1);
    f.recent.set(f.root, a.leaf);
    view.refreshActiveFile();
    held.gate!.resolve();
    await pending;
    expect(issues(view)).toHaveLength(0);
    expect(f.failure).toHaveBeenCalledWith("noticeProofreadFailed", expect.objectContaining({ code: "vault_target_changed" }));
    expect(f.reports.get(a.file)).toBeNull();
    expect(f.completion).not.toHaveBeenCalled();
  });

  it.each(["cancel", "replace"])("never caches an obsolete A task after %s", async change => {
    const f = await fixture();
    const a = f.note("A.md");
    const b = f.note("B.md", "bad");
    f.focus(a);
    const view = await f.open();
    const held = f.next([issue()], true);
    const pending = f.clickProofread(view);
    await held.started.promise;
    if (change === "cancel") button(view, "proofread-current-file").click();
    f.focus(b);
    if (change === "replace") await f.run(view, [issue(0, "bad")]);
    held.gate!.resolve();
    await pending;
    expect(f.reports.get(a.file)).toBeNull();
    expect(view.containerEl.textContent).not.toContain(t("proofreadCancelled"));
    f.focus(a);
    expect(issues(view)).toHaveLength(0);
    expect(f.failure).not.toHaveBeenCalled();
  });

  it("keeps GUI and proofreading actions bound to their own window when another window was most recently active", async () => {
    const f = await fixture();
    const otherRoot = { doc: document.implementation.createHTMLDocument("other window"), win: window } as unknown as WorkspaceContainer;
    const a = f.note("Main.md");
    const b = f.note("Other window.md", "bad", otherRoot);
    f.focus(a);
    const view = await f.open();
    f.focus(b);
    expect(f.app.workspace.getActiveFile()).toBe(b.file);
    expect(view.getCurrentFile()).toBe(a.file);
    button(view, "open-current-file").click();
    expect(f.actions.openCurrentFile).toHaveBeenCalledExactlyOnceWith(a.file);
    await f.run(view, [issue()]);
    expect(f.actions.proofreadCurrentFile).toHaveBeenCalledExactlyOnceWith(a.file, view);
    expect(f.inspectedInputs).toEqual(["teh"]);
  });

  it("requires a fresh run after the known proofreading environment changes", async () => {
    const f = await fixture();
    const a = f.note("A.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    f.environment.value = "core-instance:2;checks:typo";
    view.refreshActiveFile();
    await vi.waitFor(() => expect(issues(view)).toHaveLength(0));
    expect(f.validate).toHaveBeenCalledOnce();
    await f.run(view, []);
    expect(view.containerEl.textContent).toContain(t("proofreadNoIssues"));
    expect(f.validate).toHaveBeenCalledTimes(2);
  });

  it.each([0, 1])("retains a completed %s-issue report when first health discovers its authenticated producer", async count => {
    const f = await fixture();
    const a = f.note("A.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, count ? [issue()] : []);
    const report = f.reports.get(a.file);
    expect(report?.producerVersion).toBe("0.24.1");
    expect(f.environment.coreVersion).toBeNull();
    f.environment.coreVersion = "0.24.1";
    f.environment.coreVersionRevision += 1;
    view.refreshActiveFile();
    await vi.waitFor(() => expect(view.containerEl.querySelector(".docwen-proofread-root")?.getAttribute("data-docwen-report-state")).toBe("ready"));
    expect(issues(view)).toHaveLength(count);
    if (!count) expect(view.containerEl.textContent).toContain(t("proofreadNoIssues"));
    expect(f.reports.get(a.file)).toBe(report);
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("invalidates a different authenticated Core version and accepts a fresh run from the upgraded Core", async () => {
    const f = await fixture();
    f.environment.coreVersion = "0.24.1";
    const a = f.note("A.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    f.environment.coreVersion = "0.24.2";
    f.environment.coreVersionRevision += 1;
    view.refreshActiveFile();
    await vi.waitFor(() => expect(view.containerEl.textContent).toContain(t("sidebarProofreadEnvironmentChanged")));
    expect(issues(view)).toHaveLength(0);
    expect(f.validate).toHaveBeenCalledOnce();
    f.next([issue()], false, "0.24.2");
    await f.clickProofread(view);
    expect(issues(view)).toHaveLength(1);
    expect(f.reports.get(a.file)?.producerVersion).toBe("0.24.2");
    expect(view.containerEl.querySelector(".docwen-proofread-root")?.getAttribute("data-docwen-report-state")).toBe("ready");
    expect(f.validate).toHaveBeenCalledTimes(2);
  });

  it.each(["rules", "target", "Core version"])("keeps a late report stale when its %s changed while validation was running", async change => {
    const f = await fixture();
    const a = f.note("A.md");
    f.focus(a);
    const view = await f.open();
    const step = f.next([issue()], true);
    const running = f.clickProofread(view);
    await step.started.promise;
    if (change === "Core version") {
      f.environment.coreVersion = "0.24.2";
      f.environment.coreVersionRevision += 1;
    } else f.environment.value = change === "rules" ? "core-instance:1;checks:symbol" : "core-instance:2;checks:all";
    step.gate!.resolve();
    await running;
    expect(view.containerEl.textContent).toContain(t("sidebarProofreadEnvironmentChanged"));
    expect(issues(view)).toHaveLength(0);
    expect(f.reports.get(a.file)?.producerVersion).toBe("0.24.1");
    expect(f.reports.get(a.file)?.environment).toBe("core-instance:1;checks:all");
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("explains a changed proofreading environment even after a content-stale note is undone", async () => {
    const f = await fixture();
    const a = f.note("A.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    a.state.text = "new draft";
    view.refreshCurrentContent();
    await vi.waitFor(() => expect(view.containerEl.textContent).toContain(t("proofreadSourceChanged")));
    f.environment.value = "core-instance:1;checks:symbol";
    a.state.text = "teh";
    view.refreshActiveFile();
    await vi.waitFor(() => expect(view.containerEl.textContent).toContain(t("sidebarProofreadEnvironmentChanged")));
    expect(issues(view)).toHaveLength(0);
    expect(f.validate).toHaveBeenCalledOnce();
  });

  it("keeps a same-file rename navigable without reusing a report for a replacement at the old path", async () => {
    const f = await fixture();
    const a = f.note("Before.md");
    f.focus(a);
    const view = await f.open();
    await f.run(view, [issue()]);
    f.files.delete(a.file.path);
    a.file.path = "Moved/After.md";
    a.file.name = "After.md";
    f.files.set(a.file.path, a.file);
    view.refreshActiveFile();
    await vi.waitFor(() => expect(issues(view)).toHaveLength(1));
    issues(view)[0].click();
    await vi.waitFor(() => expect(a.editor.setSelection).toHaveBeenCalledWith({ line: 0, ch: 0 }, { line: 0, ch: 3 }));
    const replacement = f.note("Before.md");
    f.focus(replacement);
    expect(issues(view)).toHaveLength(0);
    expect(f.validate).toHaveBeenCalledOnce();
  });
});
