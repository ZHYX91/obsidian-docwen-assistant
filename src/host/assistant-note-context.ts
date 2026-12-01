import { FileView, type App, type TFile, type WorkspaceLeaf, type WorkspaceContainer } from "obsidian";
import { locateOpenMarkdownTarget, openMarkdownText } from "./open-markdown-target";
import { proofreadSourceDigest } from "./proofread-source";
import { readVaultInput } from "./vault-input";
import { resolveAbsoluteFilePath } from "./vault-files";

/** Host presentation context, separate from report payloads and owned by the plugin runtime. */
export class AssistantNoteContext {
  private recent = new WeakMap<WorkspaceContainer, TFile>();

  constructor(private readonly app: App) {}

  observe(leaf: WorkspaceLeaf | null): void {
    if (!(leaf?.view instanceof FileView)) return;
    if (leaf.view.file) this.recent.set(leaf.getContainer(), leaf.view.file);
    else this.recent.delete(leaf.getContainer());
  }

  clear(): void {
    this.recent = new WeakMap();
  }

  current(sidebar: WorkspaceLeaf): TFile | null {
    const container = sidebar.getContainer();
    const recent = this.app.workspace.getMostRecentLeaf(container);
    if (recent?.getContainer() === container) this.observe(recent);
    if (recent?.view instanceof FileView && !recent.view.file) return null;
    const candidates: WorkspaceLeaf[] = [];
    this.app.workspace.iterateAllLeaves(leaf => {
      if (leaf.getContainer() === container && leaf.view instanceof FileView && leaf.view.file) candidates.push(leaf);
    });
    const remembered = this.recent.get(container);
    const matching = candidates.find(leaf => (leaf.view as FileView).file === remembered);
    if (remembered && !matching) this.recent.delete(container);
    const leaf = matching ?? (candidates.length === 1 ? candidates[0] : null);
    if (!leaf || !(leaf.view instanceof FileView)) return null;
    this.observe(leaf);
    const file = leaf.view.file;
    return file && this.app.vault.getFileByPath(file.path) === file && resolveAbsoluteFilePath(this.app.vault, file) ? file : null;
  }
}

/** Read the same live editor/reading-view text as the operation snapshot; ambiguous editors fail closed. */
export async function currentProofreadDigest(app: App, file: TFile, signal: AbortSignal): Promise<string | null> {
  signal.throwIfAborted();
  const path = file.path;
  if (app.vault.getFileByPath(path) !== file) return null;
  const lookup = locateOpenMarkdownTarget(app.workspace, path);
  if (lookup.kind === "ambiguous") return null;
  if (lookup.kind === "open") {
    return lookup.target.view.file === file ? proofreadSourceDigest(openMarkdownText(lookup.target)) : null;
  }
  const text = await readVaultInput(app.vault, file, signal);
  if (file.path !== path || app.vault.getFileByPath(path) !== file
    || locateOpenMarkdownTarget(app.workspace, path).kind !== "closed") return null;
  return proofreadSourceDigest(text);
}
