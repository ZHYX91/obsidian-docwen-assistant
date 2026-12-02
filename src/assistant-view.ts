/**
 * DocWen Assistant sidebar with explicit GUI/file/proofreading actions and a
 * source-bound proofreading report. Opening the view never starts an action.
 */

import { CONVERSION_MEDIA_TYPES, mediaTypeForPath } from "./docwen/formats";
import { ItemView, type TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { selectProofreadIssue } from "./host/proofread-navigation";
import { getCurrentLocale, t } from "./i18n";
import { preserveViewState } from "./settings-view-state";
import { AssistantExports, type AssistantExportActions } from "./assistant-exports";
import type { Translations } from "./i18n/types";
import type { ProofreadIssue } from "./docwen";
import { showNotice } from "./host/notices";
import { AssistantNoteContext, currentProofreadDigest } from "./host/assistant-note-context";
import { ProofreadReportCache, type CachedProofreadReport, type ProofreadSortMode, type ProofreadEnvironment } from "./runtime/proofread-report-cache";
import {
  type OperationCoordinator,
  type OperationItem,
  type OperationLease,
  type OperationSnapshot,
} from "./runtime/operation-coordinator";

// Stable workspace identity for this sidebar and its report.
export const ASSISTANT_VIEW_TYPE = "docwen-proofread-view";

export interface AssistantViewActions extends AssistantExportActions {
  openGui(): Promise<void>;
  openCurrentFile(file: TFile): Promise<void>;
  proofreadCurrentFile(file: TFile, view: AssistantView): Promise<void>;
}

const ISSUE_BATCH_SIZE = 200;

const RULE_LABELS: Readonly<Record<string, keyof Translations>> = {
  typo: "settingsProofreadTypo",
  symbol_correct: "settingsProofreadSymbol",
  symbol_pair: "settingsProofreadPunct",
  sensitive: "settingsProofreadSensitive",
};

export class AssistantView extends ItemView {
  private static readonly leafOpenings = new WeakMap<WorkspaceLeaf, { count: number; view?: AssistantView }>();

  /** A pending host load may open one view on this leaf, even between two awaits. */
  static captureLeafOpening(leaf: WorkspaceLeaf): () => boolean {
    const initial = leaf.view;
    if (initial instanceof AssistantView) {
      const isOpen = initial.captureLifetime();
      if (isOpen()) return () => leaf.view === initial && isOpen();
    }
    const before = AssistantView.leafOpenings.get(leaf);
    return () => {
      const opened = AssistantView.leafOpenings.get(leaf);
      if (opened === before) return true;
      return opened !== undefined && opened.count === (before?.count ?? 0) + 1
        && leaf.view === opened.view && opened.view?.sidebarOpen === true;
    };
  }

  private issues: ProofreadIssue[] = [];
  private issueIndices = new Map<ProofreadIssue, number>();
  private sortedIssuesCache: { revision: number; mode: ProofreadSortMode; issues: ProofreadIssue[] } | null = null;
  private sortMode: ProofreadSortMode = "line";
  private vaultPath = "";
  private sourceSha256 = "";
  private resultsRevision = 0;
  private navigationSequence = 0;
  private visibleIssueCount = ISSUE_BATCH_SIZE;
  private stale = false;
  private activeOperation: OperationItem | null = null;
  private cancelled = false;
  private unsubscribeOperations: (() => void) | null = null;
  // Keep lifecycle state separate from the host View.open() method.
  private sidebarOpen = false;
  private lifecycle = 0;
  private ownedTask: { generation: number; file: TFile } | null = null;
  private renderedLocale: string | null = null;
  private openFileButton: HTMLButtonElement | null = null;
  private proofreadButton: HTMLButtonElement | null = null;
  private readonly exports: AssistantExports;
  private readonly notes: AssistantNoteContext;
  private currentFile: TFile | null = null;
  private report: CachedProofreadReport | null = null;
  private reportState: "none" | "checking" | "ready" | "stale" = "none";
  private environmentChanged = false;
  private sourceCheck: AbortController | null = null;
  private reportPanel: HTMLElement | null = null;
  private restoringPresentation = false;
  private presentationInterrupted = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly operations: OperationCoordinator,
    private readonly actions: AssistantViewActions,
    private readonly reports = new ProofreadReportCache(),
    private readonly getEnvironment: () => ProofreadEnvironment = () => ({ key: "", coreVersion: null, coreVersionRevision: 0 }),
    notes?: AssistantNoteContext,
    private readonly observeProducer: (environment: ProofreadEnvironment, producerVersion: string) => void = () => {},
  ) {
    super(leaf);
    this.notes = notes ?? new AssistantNoteContext(this.app);
    this.exports = new AssistantExports(actions, () => this.currentLocalFile(), refresh => this.refreshActiveFile(refresh), () => {
      if (this.restoringPresentation) this.restorePresentation();
    });
  }

  getState(): Record<string, never> {
    return {};
  }

  async setState(_state: unknown): Promise<void> {
    // Older leaf layouts contain activeTab; reports are runtime-only and the sidebar is now one panel.
  }

  private savePresentation(): void {
    if (!this.report) return;
    const presentation = this.report.presentation;
    // Sorting and pagination are explicit user choices even while the outer
    // layout is waiting for exports; only the DOM scroll values may be clamped.
    presentation.sortMode = this.sortMode;
    presentation.visibleIssueCount = this.visibleIssueCount;
    if (this.restoringPresentation) return;
    // Checking/running placeholders are shorter and can clamp scrollTop in a real
    // browser. Only the last rendered report can replace its saved presentation.
    if (this.reportPanel?.parentElement?.getAttribute("data-docwen-report-state") !== "ready") return;
    const list = this.reportPanel?.querySelector<HTMLElement>(".docwen-proofread-list");
    if (list) presentation.scrollTop = list.scrollTop;
    if (this.reportPanel) presentation.panelTop = this.reportPanel.scrollTop;
  }

  getViewType(): string {
    return ASSISTANT_VIEW_TYPE;
  }

  getDisplayText(): string {
    return t("sidebarTitle");
  }

  getIcon(): string {
    return "file-text";
  }

  async onOpen(): Promise<void> {
    const count = (AssistantView.leafOpenings.get(this.leaf)?.count ?? 0) + 1;
    AssistantView.leafOpenings.set(this.leaf, { count, view: this });
    this.sidebarOpen = true;
    this.lifecycle += 1;
    (this.containerEl.children[1] as HTMLElement).addClass("docwen-proofread-root");
    this.currentFile = this.currentLocalFile();
    this.loadCurrentReport();
    this.render();
    this.unsubscribeOperations?.();
    this.unsubscribeOperations = this.operations.subscribe((snapshot) => {
      this.updateOperation(snapshot);
    });
    this.refreshCurrentContent();
  }

  async onClose(): Promise<void> {
    this.savePresentation();
    this.sidebarOpen = false;
    this.lifecycle += 1;
    this.resultsRevision += 1;
    const task = this.ownedTask;
    this.ownedTask = null;
    this.cancelled = false;
    this.unsubscribeOperations?.();
    this.unsubscribeOperations = null;
    this.activeOperation = null;
    this.openFileButton = null;
    this.proofreadButton = null;
    this.sourceCheck?.abort();
    this.sourceCheck = null;
    this.exports.dispose();
    this.reportPanel = null;
    this.restoringPresentation = false;
    this.presentationInterrupted = false;
    this.report = null;
    this.currentFile = null;
    this.issues = [];
    this.issueIndices.clear();
    this.sortedIssuesCache = null;
    this.vaultPath = "";
    this.sourceSha256 = "";
    const container = this.containerEl.children[1] as HTMLElement;
    container.removeClass("docwen-proofread-root");
    container.empty();
    const opening = AssistantView.leafOpenings.get(this.leaf);
    if (opening?.view === this) AssistantView.leafOpenings.set(this.leaf, { count: opening.count });
    if (task) this.operations.cancelGeneration(task.generation);
  }

  /** Bind publication and cancellation to this exact open view lifetime. */
  ownOperation(lease: OperationLease, file: TFile): () => boolean {
    const isOpen = this.captureLifetime();
    if (!isOpen()) {
      this.operations.cancelGeneration(lease.generation);
      return () => false;
    }
    if (!lease.isCurrent()) return () => false;
    this.ownedTask = { generation: lease.generation, file };
    this.updateOperation(this.operations.getSnapshot());
    return () => isOpen() && this.ownedTask?.generation === lease.generation && lease.isCurrent();
  }

  /** Scope late host cleanup to the runtime that constructed this view. */
  belongsToRuntime(operations: OperationCoordinator): boolean {
    return this.operations === operations;
  }

  captureLifetime(): () => boolean {
    const lifecycle = this.lifecycle;
    return () => this.sidebarOpen && this.lifecycle === lifecycle;
  }

  /** Refresh existing reports when the plugin's effective interface language changes. */
  refreshLocale(): void {
    if (this.sidebarOpen && this.renderedLocale !== getCurrentLocale()) this.render();
  }

  /** A note change selects its report without starting proofreading. */
  refreshActiveFile(refreshExports = false): void {
    if (!this.sidebarOpen) return;
    const localFile = this.currentLocalFile();
    const cached = localFile ? this.reports.get(localFile) : null;
    if (localFile !== this.currentFile || (cached && cached !== this.report)
      || (this.report && this.vaultPath !== localFile?.path)) {
      this.savePresentation();
      this.sourceCheck?.abort();
      this.currentFile = localFile;
      this.cancelled = false;
      this.loadCurrentReport();
      this.render();
    }
    const isMarkdown = localFile !== null && (mediaTypeForPath(localFile.path) === CONVERSION_MEDIA_TYPES.md || this.report?.file === localFile);
    if (this.openFileButton) this.openFileButton.disabled = !localFile;
    if (this.proofreadButton) this.proofreadButton.disabled = !isMarkdown;
    this.exports.refresh(localFile, true, refreshExports);
    this.refreshCurrentContent();
  }

  private currentLocalFile(): TFile | null {
    return this.notes.current(this.leaf);
  }

  getCurrentFile(): TFile | null {
    return this.currentLocalFile();
  }

  getReportEnvironment(): ProofreadEnvironment {
    return this.getEnvironment();
  }

  private reportEnvironmentChanged(report: CachedProofreadReport): boolean {
    const current = this.getEnvironment();
    return report.environment !== current.key
      || (current.coreVersion !== null && report.producerVersion !== current.coreVersion);
  }

  private visibleOperation(): OperationItem | null {
    return this.ownedTask?.file === this.currentFile ? this.activeOperation : null;
  }

  private loadCurrentReport(report = this.currentFile ? this.reports.get(this.currentFile) : null): void {
    this.resultsRevision += 1;
    this.report = report;
    this.reportState = report ? "checking" : "none";
    this.stale = report !== null;
    this.environmentChanged = false;
    this.issues = report?.issues ?? [];
    this.issueIndices = new Map(this.issues.map((issue, index) => [issue, index]));
    this.sortMode = report?.presentation.sortMode ?? "line";
    this.visibleIssueCount = report?.presentation.visibleIssueCount ?? ISSUE_BATCH_SIZE;
    this.sortedIssuesCache = null;
    this.vaultPath = report?.file.path ?? "";
    this.sourceSha256 = report?.sourceSha256 ?? "";
    this.restoringPresentation = true;
    this.presentationInterrupted = false;
  }

  updateResults(issues: ProofreadIssue[], file: TFile, sourceSha256: string, producerVersion: string, environment = this.getEnvironment()): void {
    if (!this.sidebarOpen || this.app.vault.getFileByPath(file.path) !== file) return;
    this.observeProducer(environment, producerVersion);
    const report = this.reports.remember(file, issues, sourceSha256, environment.key, producerVersion);
    // Switching notes while a validated source finishes must not replace the selected note's report.
    if (this.currentLocalFile() !== this.currentFile) this.refreshActiveFile();
    if (file !== this.currentFile) return;
    this.cancelled = false;
    this.sourceCheck?.abort();
    this.loadCurrentReport(report);
    this.environmentChanged = this.reportEnvironmentChanged(report);
    this.reportState = this.environmentChanged ? "stale" : "ready";
    this.stale = this.environmentChanged;
    this.render();
  }

  /** Called for live editor changes, too; no report means no hashing or file I/O. */
  refreshCurrentContent(): void {
    if (!this.sidebarOpen || !this.report || !this.currentFile) return;
    const report = this.report;
    const file = this.currentFile;
    this.sourceCheck?.abort();
    const check = new AbortController();
    this.sourceCheck = check;
    const isOpen = this.captureLifetime();
    const isCurrent = (): boolean => isOpen() && !check.signal.aborted && this.sourceCheck === check
      && this.report === report && this.currentFile === file;
    const update = (digest: string | null): void => {
      if (!isCurrent()) return;
      const environmentChanged = this.reportEnvironmentChanged(report);
      const state = digest === report.sourceSha256 && !environmentChanged ? "ready" : "stale";
      if (state === this.reportState && environmentChanged === this.environmentChanged) return;
      this.environmentChanged = environmentChanged;
      this.reportState = state;
      this.stale = state !== "ready";
      this.resultsRevision += 1;
      this.render();
    };
    void currentProofreadDigest(this.app, file, check.signal).then(update, () => update(null));
  }

  private updateOperation(snapshot: OperationSnapshot): void {
    const previousOperation = this.activeOperation;
    const nextOperation = [...snapshot.operations]
      .reverse()
      .find(({ generation }) => generation === this.ownedTask?.generation) ?? null;
    if (nextOperation?.generation === previousOperation?.generation
      && nextOperation?.kind === previousOperation?.kind
      && nextOperation?.state === previousOperation?.state) return;
    this.activeOperation = nextOperation;
    if (this.ownedTask?.file !== this.currentFile) return;
    if (this.activeOperation && this.activeOperation.generation !== previousOperation?.generation) {
      this.resultsRevision += 1;
    }
    if (this.activeOperation) this.cancelled = false;
    else if (previousOperation?.state === "cancelling") this.cancelled = true;

    // Transfer focus only while a control in this panel is losing its action.
    // Work finishing later must leave focus in the editor or another tab alone.
    const panel = this.reportPanel;
    const focused = panel?.ownerDocument.activeElement;
    const key = panel && focused && panel.contains(focused)
      ? focused.getAttribute("data-docwen-view-key") : null;
    this.render();
    if (key === "proofread-current-file") this.proofreadButton?.focus({ preventScroll: true });
  }

  private getSortedIssues(): ProofreadIssue[] {
    if (this.sortedIssuesCache?.revision === this.resultsRevision && this.sortedIssuesCache.mode === this.sortMode) {
      return this.sortedIssuesCache.issues;
    }
    const sorted = [...this.issues];
    if (this.sortMode === "rule") {
      sorted.sort((a, b) => a.rule_key.localeCompare(b.rule_key) || a.range.start.offset - b.range.start.offset);
    } else {
      sorted.sort((a, b) => a.range.start.offset - b.range.start.offset);
    }
    this.sortedIssuesCache = { revision: this.resultsRevision, mode: this.sortMode, issues: sorted };
    return sorted;
  }

  private render(): void {
    const container = this.containerEl.children[1] as HTMLElement;
    this.savePresentation();
    preserveViewState(container, () => this.renderContent(container), "data-docwen-view-key", "data-docwen-scroll-key");
    this.restorePresentation();
  }

  private restorePresentation(): void {
    const report = this.report;
    const panel = this.reportPanel;
    if (!this.sidebarOpen || !report || !panel || this.presentationInterrupted) {
      this.restoringPresentation = false;
      return;
    }
    // Restore the report's list immediately, but retain the intended outer
    // position until both report and export controls occupy their final space.
    const list = panel.querySelector<HTMLElement>(".docwen-proofread-list");
    if (list) list.scrollTop = report.presentation.scrollTop;
    if (this.reportState !== "ready" || this.visibleOperation()) return;
    if (!this.currentFile || !this.exports.isSettledFor(this.currentFile)) {
      this.restoringPresentation = true;
      return;
    }
    panel.scrollTop = report.presentation.panelTop;
    this.restoringPresentation = false;
  }

  private renderContent(container: HTMLElement): void {
    this.renderedLocale = getCurrentLocale();
    container.addClass("docwen-proofread-root");
    container.setAttribute("lang", this.renderedLocale);
    container.setAttribute("dir", this.renderedLocale === "ar" ? "rtl" : "ltr");
    const isMarkdown = this.currentFile && (mediaTypeForPath(this.currentFile.path) === CONVERSION_MEDIA_TYPES.md || this.report !== null);
    container.setAttribute("data-docwen-report-state", this.visibleOperation()?.state ?? (isMarkdown ? this.reportState : "unavailable"));
    container.empty();
    const panel = container.createDiv({ cls: "docwen-assistant-panel", attr: { "data-docwen-scroll-key": "panel" } });
    this.reportPanel = panel;
    const interruptRestoration = (event: Event): void => {
      if (event.type === "pointerdown" && event.target !== panel
        && event.target !== panel.querySelector(".docwen-proofread-list")) return;
      if (event.type === "keydown"
        && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes((event as KeyboardEvent).key)) return;
      if (this.restoringPresentation) {
        this.restoringPresentation = false;
        this.presentationInterrupted = true;
      }
    };
    // Scroll intent takes priority over an unfinished cached position. Activating
    // Cancel with a pointer, Enter or Space still restores the retained report.
    // These listeners belong to this panel and are released with its DOM.
    for (const event of ["wheel", "touchmove", "pointerdown", "keydown"]) {
      panel.addEventListener(event, interruptRestoration, { passive: true });
    }
    this.renderActions(panel);
    this.renderReport(panel);
    if (this.openFileButton) this.openFileButton.disabled = !this.currentFile;
    this.exports.refresh(this.currentFile, true);
  }

  private renderReport(container: HTMLElement): void {
    const showStatus = (text: string): void => {
      container.createDiv({ cls: "docwen-proofread-status", text, attr: { role: "status" } });
    };
    const toolbar = container.createDiv({ cls: "docwen-proofread-toolbar" });
    toolbar.createEl("h3", { cls: "docwen-assistant-section-title", text: t("sidebarProofreadTitle") });
    const controls = toolbar.createDiv({ cls: "docwen-proofread-controls" });
    const operation = this.visibleOperation();
    const cancelling = operation?.state === "cancelling";
    const text = operation ? t(cancelling ? "operationCancelling" : "operationCancel")
      : t(this.report ? "sidebarProofreadAgain" : "sidebarProofreadStart");
    const start = controls.createEl("button", {
      cls: operation ? "docwen-proofread-start docwen-proofread-cancel" : "docwen-proofread-start",
      text, attr: { type: "button", "data-docwen-view-key": "proofread-current-file" },
    });
    this.proofreadButton = start;
    const file = this.currentFile;
    start.disabled = !file || (mediaTypeForPath(file.path) !== CONVERSION_MEDIA_TYPES.md && !this.report);
    if (cancelling) start.setAttribute("aria-disabled", "true");
    const isOpen = this.captureLifetime();
    start.addEventListener("click", () => {
      if (!isOpen() || !start.isConnected || start.disabled || cancelling) return;
      this.refreshActiveFile();
      if (file !== this.currentFile || !file) return;
      if (operation) this.operations.cancelGeneration(operation.generation);
      else void this.actions.proofreadCurrentFile(file, this);
    });
    const sortLabel = this.sortMode === "line" ? t("proofreadSortByRule") : t("proofreadSortByLine");
    const sort = controls.createEl("button", {
      cls: "docwen-proofread-btn",
      attr: { type: "button", "aria-label": sortLabel, title: sortLabel, "data-docwen-view-key": "sort" },
    });
    setIcon(sort, this.sortMode === "line" ? "arrow-down-narrow-wide" : "list-ordered");
    sort.disabled = !this.report || this.reportState !== "ready" || operation !== null || this.issues.length === 0;
    sort.addEventListener("click", () => {
      if (!isOpen() || !sort.isConnected || sort.disabled) return;
      this.refreshActiveFile();
      if (file !== this.currentFile) return;
      this.sortMode = this.sortMode === "line" ? "rule" : "line";
      this.render();
    });
    if (operation) return showStatus(cancelling ? t("operationCancelling") : t("operationRunning", { operation: t("operationProofread") }));
    if (this.cancelled) showStatus(t("proofreadCancelled"));
    if (!file) return showStatus(t("sidebarNoFile"));
    if (!this.report && mediaTypeForPath(file.path) !== CONVERSION_MEDIA_TYPES.md) return showStatus(t("noticeProofreadNoMdFile"));
    if (!this.report) return showStatus(t("sidebarProofreadNotRun"));
    if (this.reportState === "checking") return showStatus(t("sidebarProofreadChecking"));
    if (this.stale) return showStatus(t(this.environmentChanged ? "sidebarProofreadEnvironmentChanged" : "proofreadSourceChanged"));
    if (this.issues.length === 0) return showStatus(t("proofreadNoIssues"));

    const shown = Math.min(this.visibleIssueCount, this.issues.length);
    const count = container.createDiv({
      cls: "docwen-proofread-count",
      text: t("proofreadIssueCount", { shown: String(shown), total: String(this.issues.length) }),
      attr: { role: "status", "aria-live": "polite" },
    });
    const list = container.createDiv({ cls: "docwen-proofread-list", attr: { "data-docwen-scroll-key": "issues" } });
    const sorted = this.getSortedIssues();
    const revision = this.resultsRevision;
    this.appendIssues(list, sorted, revision, 0, shown);
    this.appendLoadMore(list, count, sorted, revision, shown);
  }

  private renderActions(container: HTMLElement): void {
    const header = container.createDiv({ cls: "docwen-assistant-section-header" });
    header.createEl("h3", { cls: "docwen-assistant-section-title", text: t("sidebarActionsTitle") });
    const refresh = header.createEl("button", {
      cls: "docwen-proofread-btn",
      attr: { type: "button", "aria-label": t("sidebarRefreshExports"), title: t("sidebarRefreshExports"), "data-docwen-view-key": "refresh-exports" },
    });
    setIcon(refresh, "refresh-cw");
    const isOpen = this.captureLifetime();
    refresh.addEventListener("click", () => {
      if (isOpen() && refresh.isConnected) this.exports.reload();
    });
    this.exports.mount(container.createDiv({ cls: "docwen-assistant-actions" }), refresh);
    const group = container.createDiv({ cls: "docwen-assistant-actions", attr: { role: "group", "aria-label": t("sidebarTitle") } });
    this.actionButton(group, "sidebarOpenGui", "open-gui", () => this.actions.openGui());
    this.openFileButton = this.actionButton(group, "sidebarOpenCurrent", "open-current-file", async () => {
      const file = this.currentLocalFile();
      if (file) await this.actions.openCurrentFile(file);
    });
  }

  private actionButton(container: HTMLElement, key: keyof Translations, identity: string, action: () => Promise<void>): HTMLButtonElement {
    const isOpen = this.captureLifetime();
    const element = container.createEl("button", {
      cls: "docwen-assistant-action", text: t(key),
      attr: { type: "button", "data-docwen-view-key": identity },
    });
    element.addEventListener("click", () => {
      if (!isOpen() || !element.isConnected) return;
      this.refreshActiveFile();
      if (!element.disabled) void action();
    });
    return element;
  }

  private appendIssues(list: HTMLElement, sorted: readonly ProofreadIssue[], revision: number, from: number, to: number): HTMLButtonElement | undefined {
    let first: HTMLButtonElement | undefined;
    for (const issue of sorted.slice(from, to)) {
      const line = t("proofreadLineNumber", { line: String(issue.range.start.line + 1) });
      const column = t("proofreadColumnNumber", { column: String(issue.range.start.column + 1) });
      const location = `${line} · ${column}`;
      const ruleLabel = issue.rule_key === "symbol_pair"
        ? t("proofreadUnmatchedSymbol")
        : t(RULE_LABELS[issue.rule_key] ?? "proofreadViewTitle");
      const suggestion = issue.fix?.replacement;
      const correction = suggestion !== undefined ? ` → ${suggestion}` : "";
      const item = list.createEl("button", {
        cls: "docwen-proofread-item",
        attr: {
          type: "button",
          "data-docwen-view-key": `issue:${revision}:${this.issueIndices.get(issue)}`,
          "aria-label": `${location} ${ruleLabel}: ${issue.error_text}${correction}`,
        },
      });
      first ??= item;
      item.addEventListener("click", () => {
        void this.navigateToIssue(issue, revision);
      });

      const header = item.createDiv({ cls: "docwen-proofread-item-header" });
      header.createSpan({ cls: "docwen-proofread-line", text: location });
      header.createSpan({ cls: "docwen-proofread-rule", text: ruleLabel });

      const body = item.createDiv({ cls: "docwen-proofread-item-body" });
      body.createSpan({ cls: "docwen-proofread-error", text: issue.error_text });
      if (suggestion !== undefined) {
        body.createSpan({ cls: "docwen-proofread-arrow", text: " → " });
        body.createSpan({ cls: "docwen-proofread-suggestion", text: suggestion });
      }
    }
    return first;
  }

  private appendLoadMore(list: HTMLElement, count: HTMLElement, sorted: readonly ProofreadIssue[], revision: number, shown: number): void {
    if (shown < sorted.length) {
      const loadMore = list.createEl("button", {
        cls: "docwen-proofread-more",
        text: t("proofreadLoadMore", { count: String(Math.min(ISSUE_BATCH_SIZE, sorted.length - shown)) }),
        attr: { type: "button", "data-docwen-view-key": "load-more" },
      });
      const isOpen = this.captureLifetime();
      loadMore.addEventListener("click", () => {
        this.refreshActiveFile();
        if (!isOpen() || revision !== this.resultsRevision || !loadMore.isConnected || this.visibleOperation() || this.stale) return;
        const moveFocus = list.ownerDocument.activeElement === loadMore;
        const top = list.scrollTop;
        const left = list.scrollLeft;
        const nextShown = Math.min(shown + ISSUE_BATCH_SIZE, sorted.length);
        loadMore.remove();
        const first = this.appendIssues(list, sorted, revision, shown, nextShown);
        this.visibleIssueCount = nextShown;
        count.setText(t("proofreadIssueCount", { shown: String(nextShown), total: String(sorted.length) }));
        this.appendLoadMore(list, count, sorted, revision, nextShown);
        if (moveFocus) first?.focus({ preventScroll: true });
        list.scrollTop = top;
        list.scrollLeft = left;
      });
    }
  }

  private async navigateToIssue(issue: ProofreadIssue, revision: number): Promise<void> {
    this.refreshActiveFile();
    if (revision !== this.resultsRevision || this.visibleOperation() || this.stale) return;
    const sequence = ++this.navigationSequence;
    const file = this.currentFile;
    const isCurrent = (): boolean => sequence === this.navigationSequence && revision === this.resultsRevision
      && !this.visibleOperation() && this.currentLocalFile() === file;
    let result;
    try {
      result = await selectProofreadIssue(this.app, this.vaultPath, this.sourceSha256, issue, isCurrent);
    } catch {
      result = "stale";
    }
    if (this.currentLocalFile() !== this.currentFile) this.refreshActiveFile();
    if (!isCurrent()) return;
    if (result === "needs-editor") showNotice(t("proofreadLocationNeedsEditor"));
    if (result === "stale") {
      this.stale = true;
      this.reportState = "stale";
      this.render();
    }
  }
}
