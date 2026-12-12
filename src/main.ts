/**
 * DocWen Assistant - Obsidian Plugin
 *
 * Open the Assistant sidebar and run explicit local DocWen actions.
 * Uses Machine Protocol v2 for content operations and the public local GUI
 * control command for launch/open so window access is not gated by conversion negotiation.
 */

import { Plugin, TFile, type Command } from "obsidian";
import { clearTimeout, setTimeout } from "node:timers";
import { SettingTab } from "./settings";
import {
  CURRENT_SETTINGS_SCHEMA_VERSION,
  createSettingsSnapshot,
  effectiveConnectionMode,
  loadSettingsData,
  SettingsSchemaIncompatibleError,
  type PersistedPluginSettings,
  type PluginSettings,
  type SettingsCompatibility,
} from "./settings-model";
import { t, type Translations } from "./i18n";
import { ActionRunner } from "./actions/action-runner";
import { ExportActions } from "./actions/export-actions";
import { GuiActions } from "./actions/gui-actions";
import { NumberingActions } from "./actions/numbering-actions";
import { ProofreadActions } from "./actions/proofread-actions";
import { registerCommands } from "./app/register-commands";
import { registerFileMenu } from "./app/register-file-menu";
import { showNotice } from "./host/notices";
import { createAssistantSidebarOpener, createAssistantExportActions, AssistantSidebarClosedError, type OpenAssistantSidebar } from "./host/assistant-sidebar";
import { openPluginSettings } from "./host/settings-navigation";
import {
  getDocWenLanguage,
  initializePluginI18n,
} from "./host-language";
import { resolveAbsoluteFilePath, resolveAbsoluteVaultPath } from "./host/vault-files";
import { AssistantView, ASSISTANT_VIEW_TYPE } from "./assistant-view";
import {
  DocWenMachineClient,
  DocWenCapabilityService,
  DocWenClient,
  DocWenGuiControlClient,
  resolveDocWenLaunchTarget,
  type DocWenConnectionStatus,
  type FileCapability,
  type NumberingSchemeItem,
} from "./docwen";
import type { InspectionShutdownStatus } from "./docwen/client";
import { OperationCoordinator } from "./runtime/operation-coordinator";
import { OperationStatus } from "./operation-status";
import { RuntimeDisposer } from "./runtime/disposer";
import { SettingsSaveCoordinator, settingsStorageScheduler, type SettingsSaveState } from "./runtime/settings-save";
import { DocWenConnectionMonitor } from "./docwen/connection-monitor";
import { LocalCliError } from "./docwen/errors";
import { DocWenProcessCoordinator } from "./docwen/process-coordinator";
import { ProofreadReportCache, type ProofreadEnvironment } from "./runtime/proofread-report-cache";
import { AssistantNoteContext } from "./host/assistant-note-context";

const HOST_CLEANUP_TIMEOUT_MS = 10_000;
type ShutdownBoundary = "host quit" | "plugin unload";

function reportInspectionCleanup(status: InspectionShutdownStatus, boundary: ShutdownBoundary): void {
  if (status === "deadline_exceeded") console.warn(`[DocWen Assistant] Inspection cleanup exceeded the ${boundary} deadline.`);
  if (status === "cleanup_failed") console.warn(`[DocWen Assistant] Temporary inspection cleanup could not be confirmed during ${boundary}.`);
}

function waitForSettingsOnQuit(saving: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), HOST_CLEANUP_TIMEOUT_MS);
  });
  return Promise.race([saving.then(() => true), deadline]).then((saved) => {
    if (!saved) console.warn("[DocWen Assistant] Settings save exceeded the host quit deadline.");
  }, () => {
    console.warn("[DocWen Assistant] Settings could not be saved before host quit.");
  }).finally(() => clearTimeout(timer));
}

/**
 * DocWen Assistant Plugin
 * Main plugin class for launching and communicating with DocWen converter
 */
export default class DocWenPlugin extends Plugin {
  settings!: PluginSettings;
  private docwen!: DocWenClient;
  private guiControl!: DocWenGuiControlClient;
  private exportActions!: ExportActions;
  private guiActions!: GuiActions;
  private numberingActions!: NumberingActions;
  private proofreadActions!: ProofreadActions;
  private openSidebar!: OpenAssistantSidebar;
  private capabilities!: DocWenCapabilityService;
  private operations!: OperationCoordinator;
  private actionRunner!: ActionRunner;
  private operationStatus: OperationStatus | null = null;
  private runtimeEpoch = 0;
  private connectionGeneration = 0;
  private knownCoreVersion: string | null = null;
  private coreVersionRevision = 0;
  private readonly proofreadReports = new ProofreadReportCache();
  private noteContext!: AssistantNoteContext;
  private unloaded = false;
  private settingsSaves!: SettingsSaveCoordinator<PersistedPluginSettings>;
  private settingsCompatibility: SettingsCompatibility = {
    status: "compatible",
    currentSchemaVersion: CURRENT_SETTINGS_SCHEMA_VERSION,
    storedSchemaVersion: 0,
  };
  private ribbonIconEl: HTMLElement | null = null;
  private readonly localizedCommands: Array<{ command: Command; key: keyof Translations }> = [];
  private runtimeDisposer = new RuntimeDisposer();
  private connectionMonitor!: DocWenConnectionMonitor;
  private guiConnectionMonitor!: DocWenConnectionMonitor;

  get connectionMode() {
    return effectiveConnectionMode(this.settings);
  }

  private resolveCliExecutable() {
    return resolveDocWenLaunchTarget(
      this.connectionMode,
      this.settings.docwenCliPath,
    );
  }
  /** Public wrapper for settings.ts — delegates to adapter */
  public async fetchNumberingSchemes(signal?: AbortSignal): Promise<NumberingSchemeItem[] | null> {
    return this.numberingActions.schemes(signal);
  }

  private async runForActiveFile(action: (file: TFile) => Promise<void>): Promise<void> {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile) return;
    await action(activeFile);
  }

  private activeFileSupports(predicate: (capability: FileCapability) => boolean): boolean {
    const file = this.app.workspace.getActiveFile();
    if (!file) return false;
    const filePath = resolveAbsoluteFilePath(this.app.vault, file);
    if (!filePath) return false;
    const cached = this.capabilities.peek(filePath);
    // Keep an invocation path while discovery is pending or failed so the
    // shared Action boundary can present the typed failure. Once discovery
    // succeeds, command availability comes only from Core capabilities.
    return !cached || cached instanceof Error || predicate(cached);
  }
  /**
   * Run doctor check using new subcommand format
   */
  public async runDoctorCheck(): Promise<void> {
    await this.actionRunner.run({ key: "doctor", kind: "doctor" }, "noticeDoctorFailed", async ({ signal }) => {
      const generation = this.connectionGeneration;
      const isCurrent = () => !signal.aborted && !this.unloaded && generation === this.connectionGeneration;
      await this.checkGuiConnectionSilently(signal);
      if (!isCurrent()) return;
      try {
        const report = await this.connectionMonitor.check(signal);
        if (isCurrent()) showNotice(t("noticeDoctorSuccess", { version: report.productVersion }), 8000);
      } finally {
        if (isCurrent()) this.refreshDocWenCapabilities();
      }
    });
  }

  public getDocWenConnectionStatus(): DocWenConnectionStatus {
    return this.connectionMonitor.getStatus();
  }

  public getGuiConnectionStatus(): DocWenConnectionStatus {
    return this.guiConnectionMonitor.getStatus();
  }

  public async openDocWenApplication(): Promise<void> {
    await this.actionRunner.run({ key: "gui-settings", kind: "gui-control" }, "noticeLaunchFailed", async ({ signal }) => {
      await this.guiControl.open(undefined, signal);
      await this.guiConnectionMonitor.check(signal);
    });
  }

  private async checkGuiConnectionSilently(signal?: AbortSignal): Promise<void> {
    try { await this.guiConnectionMonitor.check(signal); } catch { /* Shown independently in settings. */ }
  }

  public resetDocWenRuntime(): void {
    ++this.connectionGeneration;
    this.knownCoreVersion = null;
    ++this.coreVersionRevision;
    this.operations?.cancelAll();
    this.connectionMonitor.reset();
    this.guiConnectionMonitor?.reset();
    this.capabilities.reset();
    if (!this.unloaded) this.refreshSidebarFiles(true);
  }

  private refreshDocWenCapabilities(): void {
    this.capabilities.refresh();
    this.preloadFileCapabilities(this.app.workspace.getActiveFile());
    this.refreshSidebarFiles(true);
  }

  private preloadFileCapabilities(file: TFile | null): void {
    const filePath = file && resolveAbsoluteFilePath(this.app.vault, file);
    if (filePath) void this.capabilities.preload(filePath, "if-needed");
  }

  public async checkDocWenConnectionSilently(): Promise<void> {
    if (this.unloaded) return;
    const generation = this.connectionGeneration;
    const guiState = this.getGuiConnectionStatus().state;
    if (guiState === "unchecked" || guiState === "checking") await this.checkGuiConnectionSilently();
    if (generation !== this.connectionGeneration) return;
    const machineState = this.connectionMonitor.getStatus().state;
    if (machineState !== "unchecked" && machineState !== "checking") return;
    try {
      await this.connectionMonitor.check();
      if (!this.unloaded && generation === this.connectionGeneration) {
        this.refreshSidebarFiles();
      }
    } catch {
      // The settings status row presents the typed failure without a popup.
    }
  }

  private settleRuntimeCleanup(boundary: ShutdownBoundary): Promise<void>[] {
    const inspection = this.docwen.shutdownInspections(HOST_CLEANUP_TIMEOUT_MS);
    const connection = this.connectionMonitor.shutdown(HOST_CLEANUP_TIMEOUT_MS);
    const gui = this.guiConnectionMonitor.shutdown(HOST_CLEANUP_TIMEOUT_MS);
    const machine = this.docwen.shutdownMachineSessions(HOST_CLEANUP_TIMEOUT_MS);
    const hasActions = this.operations.hasPendingWork;
    const actions = this.operations.shutdown(HOST_CLEANUP_TIMEOUT_MS);
    const waits: Promise<void>[] = [];
    if (inspection) waits.push(inspection.then((status) => reportInspectionCleanup(status, boundary)));
    if (machine || connection) waits.push(Promise.all([machine, connection]).then(([status, confirmed]) => {
      if (status === "deadline_exceeded") console.warn(`[DocWen Assistant] Machine session cleanup exceeded the ${boundary} deadline.`);
      else if (status === "cleanup_failed") console.warn(`[DocWen Assistant] Machine session cleanup could not be confirmed during ${boundary}.`);
      else if (confirmed === false) console.warn(`[DocWen Assistant] DocWen connection check cleanup could not be confirmed during ${boundary}.`);
    }));
    if (gui) waits.push(gui.then((confirmed) => {
      if (!confirmed) console.warn(`[DocWen Assistant] DocWen application status check cleanup could not be confirmed during ${boundary}.`);
    }));
    if (hasActions) waits.push(actions.then((settled) => {
      if (!settled) console.warn(`[DocWen Assistant] Operation cleanup exceeded the ${boundary} deadline.`);
    }));
    return waits;
  }

  /**
   * Plugin load lifecycle hook
   */
  async onload() {
    const epoch = ++this.runtimeEpoch;
    this.unloaded = false;
    this.runtimeDisposer = new RuntimeDisposer();
    this.proofreadReports.clear();
    this.runtimeDisposer.add(() => this.proofreadReports.clear());
    this.noteContext = new AssistantNoteContext(this.app);
    this.noteContext.observe(this.app.workspace.getMostRecentLeaf());
    this.runtimeDisposer.add(() => this.noteContext.clear());
    try {
    this.settingsSaves = new SettingsSaveCoordinator((snapshot) => this.saveData(snapshot), settingsStorageScheduler(this.app));
    // Load settings
    await this.loadSettings(epoch);
    if (epoch !== this.runtimeEpoch) return;
    initializePluginI18n(this.settings.language);

    // Content operations use one Machine v2 boundary. GUI opening is a
    // separate local control surface so protocol negotiation cannot hide the app.
    const processCoordinator = process.platform === "win32" ? new DocWenProcessCoordinator() : undefined;
    this.docwen = new DocWenClient(
      new DocWenMachineClient(
        () => this.resolveCliExecutable(),
        () => getDocWenLanguage(this.settings.language),
        undefined,
        processCoordinator,
      ),
    );
    this.guiControl = new DocWenGuiControlClient(
      () => this.resolveCliExecutable(),
      processCoordinator,
    );
    this.guiConnectionMonitor = new DocWenConnectionMonitor(
      () => this.connectionMode,
      async (signal) => {
        const report = await this.guiControl.status(signal);
        return { allOk: true, productVersion: report.productVersion, checks: [] };
      },
    );
    this.connectionMonitor = new DocWenConnectionMonitor(
      () => this.connectionMode,
      (signal) => this.docwen.doctor(signal),
      () => {
        // Capture once for the shared request and check again when it would publish.
        const epoch = this.runtimeEpoch;
        const generation = this.connectionGeneration;
        const revision = this.coreVersionRevision;
        return (report) => {
          if (this.unloaded || epoch !== this.runtimeEpoch || generation !== this.connectionGeneration
            || (revision !== this.coreVersionRevision && this.knownCoreVersion !== report.productVersion)) {
            throw new LocalCliError("cli_cancelled", "DocWen connection check is no longer current.");
          }
          if (report.allOk) this.observeCoreVersion(report.productVersion);
        };
      },
    );
    this.runtimeDisposer.add(() => { void this.docwen.dispose(); });
    this.capabilities = new DocWenCapabilityService(this.docwen);
    this.runtimeDisposer.add(() => this.resetDocWenRuntime());
    this.operations = new OperationCoordinator();
    this.runtimeDisposer.add(() => this.operations.dispose());
    let cleanupStarted = false;
    const collectCleanup = (boundary: ShutdownBoundary): Promise<void>[] => {
      if (cleanupStarted) return [];
      cleanupStarted = true;
      return this.settleRuntimeCleanup(boundary);
    };
    this.runtimeDisposer.add(() => { void collectCleanup("plugin unload"); });
    this.registerEvent(this.app.workspace.on("quit", (tasks) => {
      if (this.unloaded) return;
      const settingsPending = this.settingsSaves.hasPendingWork;
      try {
        for (const waiting of collectCleanup("host quit")) tasks.addPromise(waiting);
        if (settingsPending) tasks.addPromise(waitForSettingsOnQuit(this.settingsSaves.settle()));
      } finally {
        this.onunload();
      }
    }));
    this.actionRunner = new ActionRunner(
      this.app,
      this.operations,
      () => { openPluginSettings(this.app, this.manifest.id); },
    );
    const operationStatus = new OperationStatus(this.addStatusBarItem(), this.operations);
    this.operationStatus = operationStatus;
    this.runtimeDisposer.add(() => {
      operationStatus.dispose();
      if (this.operationStatus === operationStatus) this.operationStatus = null;
    });
    const modifiedPreloadTimers = new Map<TFile, number>();
    this.runtimeDisposer.add(() => {
      for (const timer of modifiedPreloadTimers.values()) window.clearTimeout(timer);
      modifiedPreloadTimers.clear();
    });
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      this.noteContext.observe(this.app.workspace.getMostRecentLeaf());
      this.preloadFileCapabilities(file);
      this.refreshSidebarFiles();
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => {
      this.noteContext.observe(leaf);
      this.refreshSidebarFiles();
    }));
    this.registerEvent(this.app.workspace.on("editor-change", (_editor, info) => {
      if (info.file) this.refreshSidebarContent(info.file);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!(file instanceof TFile)) return;
      const views = this.sidebarViewsForFile(file);
      for (const view of views) view.refreshCurrentContent();
      const filePath = resolveAbsoluteFilePath(this.app.vault, file);
      if (!filePath) return;
      this.capabilities.invalidate(filePath);
      if (views.length === 0 && file !== this.app.workspace.getActiveFile()) return;

      const previousTimer = modifiedPreloadTimers.get(file);
      if (previousTimer !== undefined) window.clearTimeout(previousTimer);
      const vaultPath = file.path;
      const timer = window.setTimeout(() => {
        modifiedPreloadTimers.delete(file);
        if (file.path !== vaultPath) return;
        const currentViews = this.sidebarViewsForFile(file);
        if (currentViews.length === 0 && file !== this.app.workspace.getActiveFile()) return;
        this.preloadFileCapabilities(file);
        for (const view of currentViews) view.refreshActiveFile(true);
      }, 300);
      modifiedPreloadTimers.set(file, timer);
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (!(file instanceof TFile)) {
        // A folder move may change every cached descendant path. Invalidate
        // the complete map rather than guessing which children were reported.
        this.capabilities.invalidate();
        this.preloadFileCapabilities(this.app.workspace.getActiveFile());
        this.refreshSidebarFiles(true);
        return;
      }
      const oldAbsolute = resolveAbsoluteVaultPath(this.app.vault, oldPath);
      if (oldAbsolute) this.capabilities.invalidate(oldAbsolute);
      const currentAbsolute = resolveAbsoluteFilePath(this.app.vault, file);
      if (currentAbsolute) this.capabilities.invalidate(currentAbsolute);
      if (file === this.app.workspace.getActiveFile()) this.preloadFileCapabilities(file);
      this.refreshSidebarFiles();
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (!(file instanceof TFile)) {
        this.capabilities.invalidate();
        this.preloadFileCapabilities(this.app.workspace.getActiveFile());
        this.refreshSidebarFiles(true);
        return;
      }
      this.proofreadReports.delete(file);
      this.refreshSidebarFiles();
      const oldAbsolute = resolveAbsoluteFilePath(this.app.vault, file);
      if (oldAbsolute) this.capabilities.invalidate(oldAbsolute);
    }));
    this.preloadFileCapabilities(this.app.workspace.getActiveFile());
    this.exportActions = new ExportActions(
      this.app,
      this.docwen,
      this.capabilities,
      () => this.settings,
      this.actionRunner,
    );
    this.numberingActions = new NumberingActions(
      this.app,
      this.docwen,
      this.capabilities,
      this.actionRunner,
    );
    this.guiActions = new GuiActions(
      this.guiControl,
      this.actionRunner,
    );
    const sidebarOperations = this.operations;
    this.openSidebar = createAssistantSidebarOpener(
      this.app, sidebarOperations, () => !this.unloaded && epoch === this.runtimeEpoch,
    );
    this.proofreadActions = new ProofreadActions(
      this.app,
      this.docwen,
      this.capabilities,
      () => this.settings,
      this.actionRunner,
      this.openSidebar,
    );

    // Add Ribbon Icon (left sidebar icon)
    const ribbonIconEl = this.addRibbonIcon(
      "file-text",
      t("ribbonTooltip"),
      (_evt: MouseEvent) => {
        void this.showAssistantSidebar();
      }
    );

    // Add CSS class for custom styling
    ribbonIconEl.addClass("docwen-ribbon-class");
    this.ribbonIconEl = ribbonIconEl;

    // Add settings tab
    this.addSettingTab(new SettingTab(this.app, this));

    // Register the Assistant sidebar and its proofreading report
    this.runtimeDisposer.add(() => this.app.workspace.detachLeavesOfType(ASSISTANT_VIEW_TYPE));
    this.registerView(
      ASSISTANT_VIEW_TYPE,
      (leaf) => new AssistantView(
        leaf,
        sidebarOperations,
        {
          openGui: () => this.guiActions.open(),
          openCurrentFile: (file) => this.openFileInDocWen(file),
          proofreadCurrentFile: (file, view) => this.proofreadActions.run(file, view),
          ...createAssistantExportActions(
            this.app, this.capabilities, this.exportActions, this.actionRunner,
            () => this.refreshDocWenCapabilities(),
          ),
        },
        this.proofreadReports,
        () => this.proofreadEnvironment(),
        this.noteContext,
        (environment, producerVersion) => this.acceptProofreadVersion(environment, producerVersion),
      ),
    );

    registerCommands({
      app: this.app,
      addLocalizedCommand: (key, command) => this.addLocalizedCommand(key, command),
      launchDocWen: () => this.guiActions.open(),
      openCurrentFile: () => this.openCurrentFileInDocWen(),
      openSidebar: () => this.showAssistantSidebar(),
      activeFileSupports: (predicate) => this.activeFileSupports(predicate),
      capabilities: this.capabilities,
      exportCurrentFileToDocx: () => this.runForActiveFile(file => this.exportActions.toDocx(file)),
      exportCurrentFileToXlsx: () => this.runForActiveFile(file => this.exportActions.toXlsx(file)),
      exportCurrentFileToMarkdown: () => this.runForActiveFile(file => this.exportActions.toMarkdown(file)),
      numberingActions: this.numberingActions,
      runDoctorCheck: () => this.runDoctorCheck(),
      proofreadActions: this.proofreadActions,
      operations: this.operations,
    });

    // Register file-menu (right-click) context menu
    registerFileMenu(this, {
      runner: this.actionRunner,
      exports: this.exportActions,
      gui: this.guiActions,
      numbering: this.numberingActions,
      proofread: this.proofreadActions,
      capabilities: this.capabilities,
      presentCapabilityFailure: (error, presentation) =>
        this.actionRunner.presentFailure("noticeCapabilityFailed", error, presentation),
    });

    } catch (error) {
      this.runtimeDisposer.dispose();
      throw error;
    }
  }

  /**
   * Plugin unload lifecycle hook
   */
  onunload() {
    ++this.runtimeEpoch;
    this.unloaded = true;
    this.runtimeDisposer.dispose();
  }

  /**
   * Load plugin settings from storage
   */
  async loadSettings(epoch = this.runtimeEpoch) {
    await settingsStorageScheduler(this.app)(async () => {
      const stored: unknown = await this.loadData();
      if (this.unloaded || epoch !== this.runtimeEpoch) return;
      const loaded = loadSettingsData(stored);
      this.settings = loaded.settings;
      this.settingsCompatibility = loaded.compatibility;
      if (loaded.migration !== null) {
        void this.settingsSaves.save(loaded.migration).catch(() => undefined);
      }
    });
  }

  /**
   * Save plugin settings to storage
   */
  async saveSettings() {
    if (this.unloaded) throw new Error("DocWen Assistant settings cannot be saved after plugin unload.");
    if (this.settingsCompatibility.status === "incompatible") {
      throw new SettingsSchemaIncompatibleError(this.settingsCompatibility);
    }
    initializePluginI18n(this.settings.language);
    this.refreshLocalizedChrome();
    this.refreshSidebarFiles();
    await this.settingsSaves.save(createSettingsSnapshot(this.settings));
  }

  private addLocalizedCommand(
    key: keyof Translations,
    command: Omit<Command, "name">,
  ): Command {
    const registered = this.addCommand({ ...command, name: t(key) });
    registered.name = `DocWen: ${t(key)}`;
    this.localizedCommands.push({ command: registered, key });
    return registered;
  }

  private refreshLocalizedChrome(): void {
    const ribbonTitle = t("ribbonTooltip");
    this.ribbonIconEl?.setAttribute("aria-label", ribbonTitle);
    this.ribbonIconEl?.setAttribute("data-tooltip-position", "right");
    this.ribbonIconEl?.setAttribute("title", ribbonTitle);
    for (const item of this.localizedCommands) item.command.name = `DocWen: ${t(item.key)}`;
    this.operationStatus?.refresh();
    for (const leaf of this.app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE)) {
      if (leaf.view instanceof AssistantView) leaf.view.refreshLocale();
    }
  }

  getSettingsSaveState(): SettingsSaveState {
    if (this.settingsCompatibility.status === "incompatible") return "blocked";
    return this.settingsSaves.getState();
  }

  getSettingsCompatibility(): SettingsCompatibility {
    return this.settingsCompatibility;
  }

  retrySettingsSave(): Promise<void> {
    if (this.unloaded) return Promise.reject(new Error("DocWen Assistant settings cannot be saved after plugin unload."));
    return this.settingsSaves.retry();
  }

  private refreshSidebarFiles(refreshExports = false): void {
    for (const leaf of this.app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE)) {
      if (leaf.view instanceof AssistantView) leaf.view.refreshActiveFile(refreshExports);
    }
  }

  private refreshSidebarContent(file: TFile): void {
    for (const view of this.sidebarViewsForFile(file)) view.refreshCurrentContent();
  }

  private sidebarViewsForFile(file: TFile): AssistantView[] {
    return this.app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE).flatMap(({ view }) =>
      view instanceof AssistantView && view.getCurrentFile() === file ? [view] : []);
  }

  private proofreadEnvironment(): ProofreadEnvironment {
    const settings = this.settings;
    return {
      key: JSON.stringify([
        this.connectionGeneration, this.connectionMode, settings.docwenCliPath,
        settings.proofreadTypo, settings.proofreadSymbol, settings.proofreadPunct, settings.proofreadSensitive,
      ]),
      coreVersion: this.knownCoreVersion,
      coreVersionRevision: this.coreVersionRevision,
    };
  }

  private observeCoreVersion(version: string): boolean {
    if (this.knownCoreVersion === version) return false;
    this.knownCoreVersion = version;
    ++this.coreVersionRevision;
    return true;
  }

  private acceptProofreadVersion(environment: ProofreadEnvironment, producerVersion: string): void {
    if (this.unloaded || environment.key !== this.proofreadEnvironment().key) return;
    // A later authenticated health/report observation must not be rolled back by
    // an older task, even when the executable path and selected rules match.
    if (environment.coreVersionRevision !== this.coreVersionRevision && this.knownCoreVersion !== producerVersion) return;
    if (!this.observeCoreVersion(producerVersion)) return;
    const epoch = this.runtimeEpoch;
    const generation = this.connectionGeneration;
    queueMicrotask(() => {
      if (!this.unloaded && epoch === this.runtimeEpoch && generation === this.connectionGeneration) this.refreshSidebarFiles();
    });
  }

  private async showAssistantSidebar(): Promise<void> {
    try { await this.openSidebar(); }
    catch (error) {
      if (!this.unloaded && !(error instanceof AssistantSidebarClosedError)) {
        this.actionRunner.presentFailure("noticeSidebarOpenFailed", error);
      }
    }
  }

  async openCurrentFileInDocWen(): Promise<void> {
    const activeFile = this.app.workspace.getActiveFile();
    await this.openFileInDocWen(activeFile);
  }

  private async openFileInDocWen(activeFile: TFile | null): Promise<void> {
    const filePath = activeFile ? resolveAbsoluteFilePath(this.app.vault, activeFile) : null;
    if (!filePath) { showNotice(t("sidebarNoFile")); return; }
    await this.guiActions.open(filePath);
  }
}
