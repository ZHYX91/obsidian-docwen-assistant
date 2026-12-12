import { FileView, type App, type TFile, type WorkspaceContainer, type WorkspaceLeaf } from "obsidian";

import { AssistantView, ASSISTANT_VIEW_TYPE } from "../assistant-view";
import type { AssistantExportActions } from "../assistant-exports";
import type { ActionRunner } from "../actions/action-runner";
import type { ExportActions } from "../actions/export-actions";
import type { DocWenCapabilityService } from "../docwen";
import type { OperationCoordinator } from "../runtime/operation-coordinator";
import { resolveAbsoluteFilePath } from "./vault-files";

/** Closing the requested sidebar or unloading the plugin is a controlled cancellation. */
export class AssistantSidebarClosedError extends Error {}

export type OpenAssistantSidebar = (file?: TFile) => Promise<AssistantView>;

/** Connect sidebar export discovery and execution to the existing file-action boundaries. */
export function createAssistantExportActions(
  app: App, capabilities: DocWenCapabilityService, exports: ExportActions, runner: ActionRunner,
  refreshExportCapabilities: () => void,
): AssistantExportActions {
  return {
    getExportTargets: async (file, signal, refresh) => {
      const path = resolveAbsoluteFilePath(app.vault, file);
      if (!path) return [];
      signal.throwIfAborted();
      // active-leaf-change can precede file-open. Give both events one inspection
      // so switching leaves releases a preview without killing a second process.
      if (!refresh) void capabilities.preload(path, "if-needed");
      const capability = await capabilities.previewFile(path, signal, refresh);
      return (["docx", "xlsx", "md"] as const).filter((target) =>
        capabilities.findConversionRoute(capability, target) !== null || (target === "docx" && capability.markdownWordUpgrade === true));
    },
    refreshExportCapabilities,
    exportFile: (file, target) => {
      if (target === "docx") return exports.toDocx(file);
      if (target === "xlsx") return exports.toXlsx(file);
      return exports.toMarkdown(file);
    },
    showExportFailure: (error) => runner.presentFailure("noticeCapabilityFailed", error, "details"),
  };
}

/** Obsidian may reject a pending load or reveal after the user closes its leaf. */
async function awaitSidebarStep(work: () => Promise<unknown>, checkCurrent: () => void): Promise<void> {
  try { await work(); }
  catch (error) {
    checkCurrent();
    throw error;
  }
  checkCurrent();
}

/** A single host entry for opening/revealing the sidebar, without starting a user operation. */
export function createAssistantSidebarOpener(
  app: App, operations: OperationCoordinator, isActive: () => boolean,
): OpenAssistantSidebar {
  const pending = new WeakMap<WorkspaceContainer, { file?: TFile; path?: string; opening: Promise<AssistantView> }>();
  const requireActive = (): void => {
    if (!isActive()) throw new AssistantSidebarClosedError("Assistant sidebar is no longer available.");
  };
  const attached = (leaf: WorkspaceLeaf, container: WorkspaceContainer): boolean => {
    let found = false;
    app.workspace.iterateAllLeaves(candidate => { if (candidate === leaf) found = true; });
    return found && leaf.getContainer() === container;
  };
  const invokingContainer = (): WorkspaceContainer => {
    const win = typeof activeWindow === "undefined" ? app.workspace.rootSplit.win : activeWindow;
    let container: WorkspaceContainer | null = app.workspace.rootSplit.win === win ? app.workspace.rootSplit : null;
    app.workspace.iterateAllLeaves(leaf => {
      if (leaf.getContainer().win === win) container = leaf.getContainer();
    });
    if (!container) throw new AssistantSidebarClosedError("The originating window was closed.");
    return container;
  };
  const centerLeaf = (container: WorkspaceContainer): WorkspaceLeaf | null => {
    const recent = app.workspace.getMostRecentLeaf(container);
    if (recent && attached(recent, container)) return recent;
    let first: WorkspaceLeaf | null = null;
    app.workspace.iterateAllLeaves(leaf => { if (!first && leaf.getContainer() === container) first = leaf; });
    return first;
  };
  const activate = async (
    container: WorkspaceContainer, file: TFile | undefined, path: string | undefined, isCurrent: () => boolean,
  ): Promise<AssistantView> => {
    const requireCurrent = (): void => {
      requireActive();
      if (!isCurrent()) throw new AssistantSidebarClosedError("Assistant sidebar request was replaced.");
      if (file && (file.path !== path || app.vault.getFileByPath(file.path) !== file)) {
        throw new AssistantSidebarClosedError("The selected source was changed or removed.");
      }
    };
    requireCurrent();
    let source: WorkspaceLeaf | null = null;
    let sourceView: FileView | null = null;
    if (file) {
      const recent = centerLeaf(container);
      source = recent?.view instanceof FileView && recent.view.file === file ? recent : null;
      app.workspace.iterateAllLeaves(leaf => {
        if (!source && leaf.getContainer() === container && leaf.view instanceof FileView && leaf.view.file === file) source = leaf;
      });
      if (!source) {
        source = container === app.workspace.rootSplit ? app.workspace.getLeaf(true)
          : recent ? app.workspace.createLeafBySplit(recent, "vertical") : null;
        if (!source || !attached(source, container)) throw new AssistantSidebarClosedError("The originating window was closed.");
        const selected = source;
        await awaitSidebarStep(() => selected.openFile(file, { active: true }), () => {
          requireCurrent();
          if (!attached(selected, container)) throw new AssistantSidebarClosedError("The selected source was closed.");
        });
      }
      if (!(source.view instanceof FileView) || source.view.file !== file) {
        throw new AssistantSidebarClosedError("The selected source was replaced.");
      }
      sourceView = source.view;
      // Select the explicit menu/command target before the operation starts, never on completion.
      app.workspace.setActiveLeaf(source, { focus: true });
    }
    const requireSource = (): void => {
      requireCurrent();
      if (source && (!attached(source, container) || source.view !== sourceView || sourceView?.file !== file)) {
        throw new AssistantSidebarClosedError("The selected source was closed or replaced.");
      }
    };
    requireSource();
    const existing = app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE).find(leaf => leaf.getContainer() === container);
    const center = existing ? null : centerLeaf(container);
    const leaf = existing ?? (container === app.workspace.rootSplit ? app.workspace.getRightLeaf(false)
      : center ? app.workspace.createLeafBySplit(center, "vertical") : null);
    if (!leaf) throw new Error("Assistant sidebar is unavailable.");
    if (!attached(leaf, container)) throw new AssistantSidebarClosedError("The originating window was closed.");
    const load = !existing ? () => leaf.setViewState({ type: ASSISTANT_VIEW_TYPE, active: true })
      : leaf.isDeferred ? () => leaf.loadIfDeferred() : null;
    if (load) {
      const sameOpening = AssistantView.captureLeafOpening(leaf);
      await awaitSidebarStep(load, () => {
        const current = leaf.view;
        const registered = app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE).includes(leaf);
        const replaced = !sameOpening();
        if (!isActive() && !replaced && registered && current instanceof AssistantView
          && current.belongsToRuntime(operations) && current.captureLifetime()()) leaf.detach();
        requireSource();
        if (replaced) throw new AssistantSidebarClosedError("Assistant sidebar was replaced.");
        if (!registered) {
          if (existing) throw new AssistantSidebarClosedError("Assistant sidebar was closed.");
          // A newly allocated right leaf belongs to the workspace even before it has a view type.
          let attached = false;
          app.workspace.iterateAllLeaves(candidate => { if (candidate === leaf) attached = true; });
          if (!attached) throw new AssistantSidebarClosedError("Assistant sidebar was closed.");
        }
        if (current instanceof AssistantView && !current.belongsToRuntime(operations)) {
          throw new AssistantSidebarClosedError("Assistant runtime was replaced.");
        }
      });
    }
    const view = leaf.view;
    if (!(view instanceof AssistantView)) throw new Error("Assistant sidebar is unavailable.");
    if (!view.belongsToRuntime(operations)) throw new AssistantSidebarClosedError("Assistant runtime was replaced.");
    const isOpen = view.captureLifetime();
    if (!isOpen()) throw new AssistantSidebarClosedError("Assistant sidebar was closed.");
    await awaitSidebarStep(() => app.workspace.revealLeaf(leaf), () => {
      requireSource();
      if (!isOpen() || leaf.view !== view || !app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE).includes(leaf)) {
        throw new AssistantSidebarClosedError("Assistant sidebar was closed.");
      }
    });
    view.refreshActiveFile();
    if (file && view.getCurrentFile() !== file) throw new AssistantSidebarClosedError("The selected source is no longer current.");
    return view;
  };
  return file => {
    try {
      requireActive();
      const container = invokingContainer();
      const previous = pending.get(container);
      const path = file?.path;
      if (previous && previous.file === file && previous.path === path) return previous.opening;
      let resolve!: (view: AssistantView) => void;
      let reject!: (error: unknown) => void;
      const opening = new Promise<AssistantView>((done, fail) => { resolve = done; reject = fail; });
      const request = { file, path, opening };
      pending.set(container, request);
      const begin = (): Promise<AssistantView> => activate(container, file, path, () => pending.get(container) === request);
      // A different source in the same window supersedes the old request but waits
      // for its host transition to settle; another window can open independently.
      const work = previous ? previous.opening.then(begin, begin) : begin();
      void work.then(resolve, reject);
      const clear = (): void => { if (pending.get(container) === request) pending.delete(container); };
      void opening.then(clear, clear);
      return opening;
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}
