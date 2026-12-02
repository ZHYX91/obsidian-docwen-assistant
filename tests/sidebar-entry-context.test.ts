import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileSystemAdapter, MarkdownView, TFile, type App, type WorkspaceContainer, type WorkspaceLeaf } from "obsidian";
import { ActionRunner } from "../src/actions/action-runner";
import { ProofreadActions } from "../src/actions/proofread-actions";
import { registerCommands } from "../src/app/register-commands";
import { registerFileMenu } from "../src/app/register-file-menu";
import { AssistantView, ASSISTANT_VIEW_TYPE } from "../src/assistant-view";
import type { ProofreadIssue, TaskInput } from "../src/docwen";
import { AssistantNoteContext } from "../src/host/assistant-note-context";
import { createAssistantSidebarOpener } from "../src/host/assistant-sidebar";
import { initI18n, t } from "../src/i18n";
import { OperationCoordinator } from "../src/runtime/operation-coordinator";
import { ProofreadReportCache } from "../src/runtime/proofread-report-cache";
import { DEFAULT_SETTINGS } from "../src/settings-model";
import { FakeMenu } from "./helpers/file-menu";
import { createAssistantViewActions, useObsidianDom } from "./helpers/obsidian-dom";

vi.mock("obsidian", async () => import("./helpers/obsidian-dom"));
useObsidianDom();
beforeEach(() => initI18n("en"));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

/** Actual entry/opener/action/snapshot/cache/view; only native host methods and Core are substituted. */
function fixture() {
  const operations = new OperationCoordinator();
  const reports = new ProofreadReportCache();
  const root = { doc: document, win: window } as unknown as WorkspaceContainer;
  const other = { doc: document, win: {} } as unknown as WorkspaceContainer;
  const files = new Map<string, TFile>();
  const text = new Map<TFile, string>();
  const leaves = new Set<WorkspaceLeaf>();
  const recent = new Map<WorkspaceContainer, WorkspaceLeaf>();
  const recentFiles = new Map<WorkspaceContainer, TFile>();
  const views: AssistantView[] = [];
  const inputs: string[] = [];
  const state = { active: true, container: root };
  const sourceGates = new Map<TFile, ReturnType<typeof deferred<void>>>();
  const sidebarGates = new Map<WorkspaceContainer, ReturnType<typeof deferred<void>>>();
  const validation = { gate: null as ReturnType<typeof deferred<void>> | null };
  vi.stubGlobal("activeWindow", root.win);

  const app = {
    workspace: {
      rootSplit: root,
      getActiveFile: () => recentFiles.get(state.container) ?? null,
      getMostRecentLeaf: (container = state.container) => recent.get(container) ?? null,
      iterateAllLeaves: (visit: (leaf: WorkspaceLeaf) => void) => leaves.forEach(visit),
      getLeavesOfType: (kind: string) => [...leaves].filter(leaf => kind === "markdown"
        ? leaf.view instanceof MarkdownView : kind === ASSISTANT_VIEW_TYPE && leaf.view instanceof AssistantView),
      getRightLeaf: vi.fn(() => leaf(root)),
      getLeaf: vi.fn(() => leaf(state.container)),
      createLeafBySplit: vi.fn((source: WorkspaceLeaf) => leaf(source.getContainer())),
      setActiveLeaf: (target: WorkspaceLeaf) => focus(target),
      revealLeaf: vi.fn(async (target: WorkspaceLeaf) => {
        if (target.view instanceof AssistantView) await sidebarGates.get(target.getContainer())?.promise;
        if (leaves.has(target)) focus(target);
      }),
    },
    vault: {
      adapter: Object.assign(new FileSystemAdapter(), { getBasePath: () => "/isolated-entry-vault" }),
      getFileByPath: (path: string) => files.get(path) ?? null,
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      readBinary: async (file: TFile) => new TextEncoder().encode(text.get(file) ?? "").buffer,
    },
  };
  const notes = new AssistantNoteContext(app as unknown as App);
  const open = createAssistantSidebarOpener(app as unknown as App, operations, () => state.active);
  const runner = new ActionRunner(app as unknown as App, operations);
  const failure = vi.spyOn(runner, "presentFailure").mockImplementation(() => {});
  const completion = vi.spyOn(runner, "presentCompletion").mockImplementation(() => {});
  const validate = vi.fn(async (input: TaskInput) => {
    const content = await readFile(input.path, "utf8");
    inputs.push(content);
    await validation.gate?.promise;
    const issue: ProofreadIssue = {
      range: { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: content.length, offset: content.length } },
      matched_text: content, error_text: content, suggestion: "corrected", error_type: "typo", source: "fixture", rule_key: "typo",
      fix: { kind: "replace_text", replacement: "corrected", applicable: true },
    };
    return { file: "source.md", issues: [issue], warnings: [], producerVersion: "0.24.1" };
  });
  const actions = new ProofreadActions(app as unknown as App, { validate } as never,
    { requireAction: async () => ({ admittedFormat: { binding: "original" } }) } as never,
    () => ({ ...DEFAULT_SETTINGS }), runner, open);

  function file(path: string, content: string) {
    const source = Object.assign(new TFile(), { path, name: path, extension: "md" });
    files.set(path, source);
    text.set(source, content);
    return source;
  }
  function focus(target: WorkspaceLeaf) {
    state.container = target.getContainer();
    vi.stubGlobal("activeWindow", state.container.win);
    recent.set(state.container, target);
    if (target.view instanceof MarkdownView && target.view.file) recentFiles.set(state.container, target.view.file);
    notes.observe(target);
    for (const view of views) view.refreshActiveFile();
  }
  function leaf(container: WorkspaceContainer) {
    const target = {
      app, getContainer: () => container, view: {} as WorkspaceLeaf["view"], isDeferred: false,
      openFile: vi.fn(async (source: TFile) => {
        await sourceGates.get(source)?.promise;
        target.view = Object.assign(new MarkdownView({} as WorkspaceLeaf), {
          file: source, getMode: () => "source", editor: { getValue: () => text.get(source) ?? "" },
        });
        if (leaves.has(target as unknown as WorkspaceLeaf)) focus(target as unknown as WorkspaceLeaf);
      }),
      setViewState: vi.fn(async () => {
        const view = new AssistantView(target as unknown as WorkspaceLeaf, operations,
          { ...createAssistantViewActions(), proofreadCurrentFile: (source, owner) => actions.run(source, owner) },
          reports, () => ({ key: "environment:1", coreVersion: null, coreVersionRevision: 0 }), notes);
        target.view = view;
        views.push(view);
        await view.onOpen();
      }),
      detach: vi.fn(() => {
        leaves.delete(target as unknown as WorkspaceLeaf);
        if (target.view instanceof AssistantView) void target.view.onClose();
      }),
    };
    leaves.add(target as unknown as WorkspaceLeaf);
    return target as unknown as WorkspaceLeaf;
  }
  async function note(source: TFile, container = root) {
    const target = leaf(container);
    await target.openFile(source, { active: true });
    return target;
  }
  function menu(source: TFile) {
    let handler!: (menu: FakeMenu, file: TFile) => void;
    registerFileMenu({ app: { ...app, workspace: { ...app.workspace,
      on: (_event: string, callback: typeof handler) => { handler = callback; },
    } }, register: () => {}, registerEvent: () => {},
    } as never, { proofread: actions,
      capabilities: { peek: () => ({ inspection: { supportedActions: ["validate"] } }),
        supportsAction: (_capability: unknown, action: string) => action === "validate", findConversionRoute: () => null },
    } as never);
    const activated = vi.spyOn(actions, "activateAndRun");
    const native = new FakeMenu(true);
    handler(native, source);
    native.items[0].submenu!.items.find(item => item.title === t("contextMenuProofread"))!.click!();
    return activated.mock.results.at(-1)!.value as Promise<void>;
  }
  function command() {
    let invoke!: (checking: boolean) => boolean;
    registerCommands({ app, proofreadActions: actions, activeFileSupports: () => true,
      addLocalizedCommand: (key: string, entry: { checkCallback: typeof invoke }) => {
        if (key === "commandProofread") invoke = entry.checkCallback;
      },
    } as never);
    const activated = vi.spyOn(actions, "activateAndRun");
    expect(invoke(false)).toBe(true);
    return activated.mock.results.at(-1)!.value as Promise<void>;
  }
  cleanups.push(async () => {
    for (const view of views) await view.onClose();
    operations.dispose();
    reports.clear();
  });
  return { actions, app, command, completion, failure, file, files, focus, inputs, leaf, leaves, menu, note,
    open, operations, other, reports, root, sidebarGates, sourceGates, state, text, validate, validation, views };
}

function issueText(view: AssistantView) {
  return [...view.containerEl.querySelectorAll(".docwen-proofread-item")].map(item => item.textContent).join(" ");
}

describe("Assistant explicit entry context", () => {
  it("selects an unopened file-menu target before running Core and shows its report", async () => {
    const f = fixture();
    const a = f.file("A.md", "source A");
    const b = f.file("B.md", "source B");
    const leafA = await f.note(a);
    const view = await f.open();
    await f.menu(b);
    expect(f.failure).not.toHaveBeenCalled();
    expect(view.getCurrentFile()).toBe(b);
    expect(f.inputs).toEqual(["source B"]);
    expect(issueText(view)).toContain("source B");
    expect((leafA.view as MarkdownView).file).toBe(a);
    expect(f.text.get(a)).toBe("source A");
  });

  it("opens the initiating pop-out's sidebar instead of revealing the main window's sidebar", async () => {
    const f = fixture();
    const a = f.file("Main.md", "main source");
    const b = f.file("Other.md", "other source");
    await f.note(a);
    const main = await f.open();
    const otherNote = await f.note(b, f.other);
    const floating = await f.open();
    expect(floating).not.toBe(main);
    expect(floating.leaf.getContainer()).toBe(f.other);
    expect(floating.getCurrentFile()).toBe(b);
    expect(main.getCurrentFile()).toBe(a);
    expect(f.app.workspace.createLeafBySplit).toHaveBeenCalledWith(otherNote, "vertical");
    expect(f.validate).not.toHaveBeenCalled();
    await f.command();
    expect(f.inputs).toEqual(["other source"]);
    expect(issueText(floating)).toContain("other source");
    expect(issueText(main)).toBe("");
  });

  it("selects an already-open menu target without creating an ambiguous second editor", async () => {
    const f = fixture();
    const a = f.file("A.md", "source A");
    const b = f.file("B.md", "source B");
    const leafA = await f.note(a);
    const leafB = await f.note(b);
    f.focus(leafA);
    const view = await f.open();
    await f.menu(b);
    expect(f.failure).not.toHaveBeenCalled();
    expect(view.getCurrentFile()).toBe(b);
    expect(f.inputs).toEqual(["source B"]);
    expect(f.app.workspace.getLeaf).not.toHaveBeenCalled();
    expect(f.app.workspace.getLeavesOfType("markdown")).toEqual([leafA, leafB]);
  });

  it("allows another window to open while the first window's sidebar reveal is pending", async () => {
    const f = fixture();
    const a = f.file("A.md", "source A");
    const b = f.file("B.md", "source B");
    const leafA = await f.note(a);
    const leafB = await f.note(b, f.other);
    f.focus(leafA);
    const gate = deferred<void>();
    f.sidebarGates.set(f.root, gate);
    const first = f.open();
    f.focus(leafB);
    const second = f.open();
    expect(second).not.toBe(first);
    try {
      const other = await second;
      expect(other.leaf.getContainer()).toBe(f.other);
      expect(other.getCurrentFile()).toBe(b);
    } finally {
      gate.resolve();
    }
    const main = await first;
    expect(main.leaf.getContainer()).toBe(f.root);
    expect(main.getCurrentFile()).toBe(a);
    expect(f.views).toHaveLength(2);
    expect(f.validate).not.toHaveBeenCalled();
  });

  it("supersedes a pending different target in the same window before any obsolete Core work starts", async () => {
    const f = fixture();
    const a = f.file("A.md", "source A");
    const b = f.file("B.md", "source B");
    const c = f.file("C.md", "source C");
    await f.note(a);
    const view = await f.open();
    const gate = deferred<void>();
    f.sourceGates.set(b, gate);
    const first = f.actions.activateAndRun(b);
    const second = f.actions.activateAndRun(c);
    gate.resolve();
    await Promise.all([first, second]);
    expect(f.failure).not.toHaveBeenCalled();
    expect(f.inputs).toEqual(["source C"]);
    expect(view.getCurrentFile()).toBe(c);
    expect(issueText(view)).toContain("source C");
    expect(f.reports.get(b)).toBeNull();
    expect(f.views).toHaveLength(1);
  });

  it.each(["editor replacement", "file replacement"])("does not start a selected source after %s during sidebar reveal", async change => {
    const f = fixture();
    const a = f.file("A.md", "source A");
    const b = f.file("B.md", "source B");
    const leafA = await f.note(a);
    const leafB = await f.note(b);
    f.focus(leafA);
    await f.open();
    const gate = deferred<void>();
    f.sidebarGates.set(f.root, gate);
    const pending = f.actions.activateAndRun(b);
    if (change === "editor replacement") {
      await leafB.openFile(f.file("C.md", "source C"), { active: true });
    } else {
      f.files.delete(b.path);
      f.file(b.path, "replacement B");
    }
    gate.resolve();
    await pending;
    expect(f.validate).not.toHaveBeenCalled();
    expect(f.failure).not.toHaveBeenCalled();
    expect(f.reports.get(b)).toBeNull();
  });

  it("does not return to a menu target when its task completes after the user changes notes", async () => {
    const f = fixture();
    const a = f.file("A.md", "source A");
    const b = f.file("B.md", "source B");
    const leafA = await f.note(a);
    const view = await f.open();
    const gate = deferred<void>();
    f.validation.gate = gate;
    const pending = f.menu(b);
    await vi.waitFor(() => expect(f.inputs).toEqual(["source B"]));
    expect(view.getCurrentFile()).toBe(b);
    f.focus(leafA);
    gate.resolve();
    await pending;
    expect(view.getCurrentFile()).toBe(a);
    expect(issueText(view)).toBe("");
    expect(f.failure).not.toHaveBeenCalled();
    expect(f.reports.get(b)?.issues[0].error_text).toBe("source B");
    expect(f.app.workspace.getActiveFile()).toBe(a);
  });
});
