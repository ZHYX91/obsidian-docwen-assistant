import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DocWenCapabilityService as RealCapabilityService } from "../src/docwen/capability-service";
import { createSettingsSnapshot, normalizeSettings } from "../src/settings-model";
import type { ProofreadEnvironment } from "../src/runtime/proofread-report-cache";
import type { HealthReport, InspectionShutdownStatus } from "../src/docwen/client";
import type { DocWenMachineClient, MachineShutdownStatus } from "../src/docwen/machine-client";
import { LocalCliError } from "../src/docwen/errors";
import type { DocWenConnectionMonitor } from "../src/docwen/connection-monitor";
import type { AssistantViewActions } from "../src/assistant-view";

const state = vi.hoisted(() => ({
  activeFile: null as null | { path: string },
  cachedCapability: null as null | Error | {
    inspection: { supportedActions: string[] };
    source: { routes: { available: boolean; action: string }[] };
  },
  cleanup: [] as string[],
  commands: [] as Array<Record<string, unknown>>,
  guiPaths: [] as Array<string | undefined>,
  ribbon: () => {},
  sidebarOpens: 0,
  sidebarActive: (): boolean => true,
  sidebarError: null as Error | null,
  failures: [] as Array<[string, unknown]>,
  notices: [] as string[],
  leaves: [] as Array<{ view: unknown }>,
  loadData: async (): Promise<unknown> => ({}),
  operationItems: [] as Array<{ generation: number; kind: string; state: string }>,
  cancelled: [] as number[],
  capabilityInvalidations: [] as Array<string | undefined>,
  capabilityPreloads: [] as string[],
  vaultEvents: new Map<string, (...args: unknown[]) => unknown>(),
  cancelAllCalls: 0,
  capabilityResetCalls: 0,
  capabilityRefreshCalls: 0,
  monitorResetCalls: 0,
  savedData: [] as unknown[],
  throwFromRibbon: false,
  workspaceEvents: new Map<string, (...args: unknown[]) => unknown>(),
  shutdown: async (): Promise<boolean> => true,
  hasPendingWork: false,
  processCoordinators: [] as unknown[],
  doctor: async (_signal?: AbortSignal): Promise<HealthReport> => ({ allOk: true, productVersion: "0.24.1", checks: [] }),
  guiStatus: async (_signal?: AbortSignal): Promise<{ productVersion: string }> => ({ productVersion: "0.24.1" }),
  inspectionShutdown: (): Promise<InspectionShutdownStatus> | null => null,
  machineShutdown: (_timeoutMs?: number): Promise<MachineShutdownStatus> | null => null,
}));

vi.mock("node:timers", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:timers")>(),
  setTimeout: (callback: () => void, delay?: number) => globalThis.setTimeout(callback, delay),
  clearTimeout: (timer?: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(timer),
}));

class FakeElement {
  addClass(): void {}
  setAttribute(): void {}
}

vi.mock("obsidian", () => ({
  Plugin: class Plugin {
    manifest = { id: "docwen-assistant", dir: ".test/plugins/docwen-assistant" };
    private local = new Map<string, unknown>();
    app = {
      loadLocalStorage: (key: string) => this.local.get(key) ?? null,
      saveLocalStorage: (key: string, value: unknown) => this.local.set(key, structuredClone(value)),
      workspace: {
        getActiveFile: () => state.activeFile,
        getMostRecentLeaf: () => null,
        getLeavesOfType: () => state.leaves,
        on: (name: string, callback: (...args: unknown[]) => unknown) => {
          state.workspaceEvents.set(name, callback);
          return { unload: () => undefined };
        },
        detachLeavesOfType: () => state.cleanup.push("view"),
      },
      vault: {
        on: (name: string, callback: (...args: unknown[]) => unknown) => {
          state.vaultEvents.set(name, callback);
          return { unload: () => undefined };
        },
      },
    };
    loadData = () => state.loadData();
    saveData = async (value: unknown) => {
      const stored = structuredClone(value);
      state.savedData.push(stored);
      state.loadData = async () => structuredClone(stored);
    };
    registerEvent(): void {}
    addRibbonIcon(_icon: string, _title: string, callback: () => void): FakeElement {
      state.ribbon = callback;
      if (state.throwFromRibbon) throw new Error("ribbon failed");
      return new FakeElement();
    }
    addSettingTab(): void {}
    addStatusBarItem(): FakeElement { return new FakeElement(); }
    registerView(): void {}
    addCommand(command: Record<string, unknown>): Record<string, unknown> {
      state.commands.push(command);
      return command;
    }
  },
  TFile: class TFile {},
  FileView: class FileView {},
}));

vi.mock("../src/settings", () => ({ SettingTab: class SettingTab {} }));
vi.mock("../src/i18n", () => ({ t: (key: string) => key }));
vi.mock("../src/host-language", () => ({
  getDocWenLanguage: () => "en-US",
  initializePluginI18n: () => undefined,
}));
vi.mock("../src/host/vault-files", () => ({
  resolveAbsoluteFilePath: (_vault: unknown, file: { path: string } | null) =>
    file ? `D:\\Vault\\${file.path}` : null,
  resolveAbsoluteVaultPath: (_vault: unknown, vaultPath: string) =>
    `D:\\Vault\\${vaultPath}`,
}));
vi.mock("../src/host/notices", () => ({ showNotice: (message: string) => { state.notices.push(message); } }));
vi.mock("../src/assistant-view", () => ({
  ASSISTANT_VIEW_TYPE: "docwen-proofread-view",
  AssistantView: class AssistantView {
    constructor(_leaf: unknown, _operations: unknown, readonly actions: AssistantViewActions, _reports: unknown,
      private readonly environment: () => ProofreadEnvironment, _notes: unknown,
      readonly observeProducer: (environment: ProofreadEnvironment, version: string) => void) {}
    refreshActiveFile = vi.fn();
    getCurrentFile() { return state.activeFile; }
    getReportEnvironment() { return this.environment(); }
    refreshCurrentContent(): void {}
    refreshLocale(): void {}
  },
}));
vi.mock("../src/host/assistant-sidebar", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/host/assistant-sidebar")>(),
  createAssistantSidebarOpener: (_app: unknown, _operations: unknown, isActive: () => boolean) => {
    state.sidebarActive = isActive;
    return async () => {
      state.sidebarOpens += 1;
      if (state.sidebarError) throw state.sidebarError;
      return {};
    };
  },
}));
vi.mock("../src/app/register-file-menu", () => ({ registerFileMenu: () => undefined }));
vi.mock("../src/actions/action-runner", () => ({
  ActionRunner: class ActionRunner {
    async run(_options: unknown, _key: string, task: (context: { signal: AbortSignal }) => Promise<void>): Promise<void> {
      await task({ signal: new AbortController().signal });
    }
    presentFailure(key: string, error: unknown): void { state.failures.push([key, error]); }
  },
}));
vi.mock("../src/actions/export-actions", () => ({ ExportActions: class ExportActions {} }));
vi.mock("../src/actions/gui-actions", () => ({
  GuiActions: class GuiActions {
    async open(filePath?: string): Promise<void> { state.guiPaths.push(filePath); }
  },
}));
vi.mock("../src/actions/numbering-actions", () => ({ NumberingActions: class NumberingActions {} }));
vi.mock("../src/actions/proofread-actions", () => ({ ProofreadActions: class ProofreadActions {} }));
vi.mock("../src/docwen", () => ({
  resolveDocWenLaunchTarget: (_mode: string, value: string) => value,
  DocWenMachineClient: class DocWenMachineClient {
    constructor(_target: unknown, _locale: unknown, _version: unknown, coordinator: unknown) {
      state.processCoordinators.push(coordinator);
    }
    dispose(): void {
      state.cleanup.push("client");
    }
  },
  DocWenGuiControlClient: class DocWenGuiControlClient {
    constructor(_target: unknown, coordinator: unknown) { state.processCoordinators.push(coordinator); }
    status(signal?: AbortSignal) { return state.guiStatus(signal); }
  },
  DocWenClient: class DocWenClient {
    constructor(private readonly client: { dispose: () => void }) {}
    doctor(signal?: AbortSignal): Promise<HealthReport> { return state.doctor(signal); }
    shutdownInspections(): Promise<InspectionShutdownStatus> | null { return state.inspectionShutdown(); }
    shutdownMachineSessions(timeoutMs?: number): Promise<MachineShutdownStatus> | null { return state.machineShutdown(timeoutMs); }
    dispose(): Promise<InspectionShutdownStatus> | null {
      this.client.dispose();
      return null;
    }
  },
  DocWenCapabilityService: class DocWenCapabilityService {
    supportsAction = RealCapabilityService.prototype.supportsAction;
    preload(filePath: string): void { state.capabilityPreloads.push(filePath); }
    invalidate(filePath?: string): void { state.capabilityInvalidations.push(filePath); }
    peek(): typeof state.cachedCapability {
      return state.cachedCapability;
    }
    findConversionRoute(_capability: unknown, target: string): object | null {
      return target === "docx" ? {} : null;
    }
    reset(): void {
      state.capabilityResetCalls += 1;
      state.cleanup.push("capabilities");
    }
    refresh(): void { state.capabilityRefreshCalls += 1; }
  },
}));
vi.mock("../src/docwen/connection-monitor", async () => {
  const actual = await vi.importActual<typeof import("../src/docwen/connection-monitor")>("../src/docwen/connection-monitor");
  return {
    DocWenConnectionMonitor: class extends actual.DocWenConnectionMonitor {
      override reset(): void { state.monitorResetCalls += 1; super.reset(); }
    },
  };
});
vi.mock("../src/runtime/operation-coordinator", () => ({
  OperationCoordinator: class OperationCoordinator {
    get hasPendingWork(): boolean { return state.hasPendingWork; }
    shutdown(): Promise<boolean> { return state.shutdown(); }
    getSnapshot(): { operations: typeof state.operationItems } {
      return { operations: [...state.operationItems] };
    }
    cancelGeneration(generation: number): void {
      state.cancelled.push(generation);
    }
    cancelAll(): void {
      state.cancelAllCalls += 1;
    }
    dispose(): void {
      state.cleanup.push("operations");
    }
  },
}));
vi.mock("../src/operation-status", () => ({
  OperationStatus: class OperationStatus {
    dispose(): void { state.cleanup.push("status"); }
    refresh(): void {}
  },
}));

describe("DocWenPlugin lifecycle", () => {
  afterEach(() => vi.restoreAllMocks());
  beforeEach(() => {
    state.cleanup.length = 0;
    state.processCoordinators.length = 0;
    state.commands.length = 0;
    state.guiPaths.length = 0;
    state.sidebarOpens = 0;
    state.sidebarError = null;
    state.failures.length = 0;
    state.notices.length = 0;
    state.leaves.length = 0;
    state.activeFile = null;
    state.cachedCapability = null;
    state.operationItems.length = 0;
    state.cancelled.length = 0;
    state.capabilityInvalidations.length = 0;
    state.capabilityPreloads.length = 0;
    state.vaultEvents.clear();
    state.cancelAllCalls = 0;
    state.capabilityResetCalls = 0;
    state.capabilityRefreshCalls = 0;
    state.monitorResetCalls = 0;
    state.savedData.length = 0;
    state.throwFromRibbon = false;
    state.workspaceEvents.clear();
    state.shutdown = async () => true;
    state.hasPendingWork = false;
    state.loadData = async () => createSettingsSnapshot(normalizeSettings(null));
    state.doctor = async () => ({ allOk: true, productVersion: "0.24.1", checks: [] });
    state.guiStatus = async () => ({ productVersion: "0.24.1" });
    state.inspectionShutdown = () => null;
    state.machineShutdown = () => null;
  });

  it("shares the Windows process coordinator and awaits initial GUI discovery", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    expect(state.processCoordinators).toHaveLength(2);
    expect(state.processCoordinators[0]).toBe(state.processCoordinators[1]);
    if (process.platform === "win32") expect(state.processCoordinators[0]).toBeDefined();
    let closeGui!: () => void;
    const gui = new Promise<void>((resolve) => { closeGui = resolve; });
    const background = vi.fn(async () => ({ allOk: true, productVersion: "0.24.1", checks: [] }));
    const runtime = plugin as unknown as Record<string, unknown>;
    runtime.guiConnectionMonitor = { shutdown: () => null, getStatus: () => ({ state: "unchecked" }), check: () => gui, reset: () => undefined };
    runtime.connectionMonitor = { shutdown: () => null, getStatus: () => ({ state: "unchecked" }), check: background, reset: () => undefined };
    const checking = plugin.checkDocWenConnectionSilently();
    await Promise.resolve();
    expect(background).not.toHaveBeenCalled();
    closeGui();
    await checking;
    expect(background).toHaveBeenCalledOnce();
    plugin.onunload();
  });

  it("waits for an existing Machine check before refreshing the settings display", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    let complete!: () => void;
    const pending = new Promise<{ allOk: boolean; productVersion: string; checks: [] }>(resolve => {
      complete = () => resolve({ allOk: true, productVersion: "0.24.1", checks: [] });
    });
    const runtime = plugin as unknown as Record<string, unknown>;
    runtime.guiConnectionMonitor = { shutdown: () => null, getStatus: () => ({ state: "connected" }), reset: vi.fn() };
    runtime.connectionMonitor = { shutdown: () => null, getStatus: () => ({ state: "checking" }), check: () => pending, reset: vi.fn() };
    const refreshed = vi.fn();
    const checking = plugin.checkDocWenConnectionSilently().then(refreshed);
    await Promise.resolve();
    expect(refreshed).not.toHaveBeenCalled();
    complete();
    await checking;
    expect(refreshed).toHaveBeenCalledOnce();
    plugin.onunload();
  });

  it.each(["reset", "unload"])("does not start the second connection probe after %s", async action => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    let closeGui!: () => void;
    const gui = new Promise<void>(resolve => { closeGui = resolve; });
    const machine = vi.fn(async () => undefined);
    const runtime = plugin as unknown as Record<string, unknown>;
    runtime.guiConnectionMonitor = { shutdown: () => null, getStatus: () => ({ state: "unchecked" }), check: () => gui, reset: vi.fn() };
    runtime.connectionMonitor = { shutdown: () => null, getStatus: () => ({ state: "unchecked" }), check: machine, reset: vi.fn() };
    const checking = plugin.checkDocWenConnectionSilently();
    if (action === "reset") plugin.resetDocWenRuntime();
    else plugin.onunload();
    closeGui();
    await checking;
    expect(machine).not.toHaveBeenCalled();
    if (action === "reset") plugin.onunload();
  });

  it("refreshes sidebar export availability once after active-file saves, including unchanged file stats", async () => {
    const { TFile } = await import("obsidian");
    const { AssistantView } = await import("../src/assistant-view");
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    try {
      const active = Object.assign(new TFile(), { path: "source.md", stat: { mtime: 1, size: 4 } });
      const other = Object.assign(new TFile(), { path: "other.md" });
      state.activeFile = active;
      const view = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
      view.refreshActiveFile = vi.fn();
      state.leaves.push({ view });
      const modify = state.vaultEvents.get("modify")!;
      modify(active);
      modify(active);
      modify(other);
      expect(view.refreshActiveFile).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      expect(view.refreshActiveFile).toHaveBeenCalledExactlyOnceWith(true);
      expect(state.capabilityPreloads).toHaveLength(1);
    } finally {
      plugin.onunload();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("rediscovers formats for a modified popout file when the main window opens another file", async () => {
    const { TFile } = await import("obsidian");
    const { AssistantExports } = await import("../src/assistant-exports");
    const { AssistantView } = await import("../src/assistant-view");
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    try {
      const mainFile = Object.assign(new TFile(), { path: "main.md" });
      const nextFile = Object.assign(new TFile(), { path: "next.md" });
      const popoutFile = Object.assign(new TFile(), { path: "popout.md", stat: { mtime: 1, size: 4 } });
      state.activeFile = mainFile;
      const mainView = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
      mainView.getCurrentFile = () => state.activeFile as typeof mainFile;
      mainView.refreshActiveFile = vi.fn();
      const popoutView = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
      popoutView.getCurrentFile = () => popoutFile;
      popoutView.refreshCurrentContent = vi.fn();
      const discover = vi.fn<AssistantViewActions["getExportTargets"]>()
        .mockResolvedValueOnce([]).mockResolvedValueOnce(["docx"]);
      const exports = new AssistantExports({
        getExportTargets: discover,
        refreshExportCapabilities: vi.fn(),
        exportFile: vi.fn(),
        showExportFailure: vi.fn(),
      }, () => popoutFile, vi.fn());
      popoutView.refreshActiveFile = (refresh = false) => exports.refresh(popoutFile, true, refresh);
      state.leaves.push({ view: mainView }, { view: popoutView });

      popoutView.refreshActiveFile();
      await vi.advanceTimersByTimeAsync(0);
      expect(exports.isSettledFor(popoutFile)).toBe(true);
      expect(discover).toHaveBeenCalledTimes(1);

      const modify = state.vaultEvents.get("modify")!;
      modify(popoutFile);
      await vi.advanceTimersByTimeAsync(150);
      modify(popoutFile);
      state.activeFile = nextFile;
      state.workspaceEvents.get("file-open")!(nextFile);
      expect(popoutView.refreshCurrentContent).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(150);
      expect(discover).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(150);

      expect(discover).toHaveBeenCalledTimes(2);
      expect(discover).toHaveBeenLastCalledWith(popoutFile, expect.any(AbortSignal), true);
      expect(mainView.refreshActiveFile).toHaveBeenCalledExactlyOnceWith(false);
      expect(state.capabilityPreloads).toEqual(["D:\\Vault\\next.md", "D:\\Vault\\popout.md"]);
    } finally {
      plugin.onunload();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("opens the sidebar from ribbon and command without requiring a file or starting a backend action", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    state.ribbon();
    state.ribbon();
    const open = state.commands.find((command) => command.id === "open-assistant-sidebar");
    (open?.callback as () => void)();
    await Promise.resolve();
    expect(state.sidebarOpens).toBe(3);
    expect(state.guiPaths).toEqual([]);
    expect(state.capabilityPreloads).toEqual([]);
    expect(state.failures).toEqual([]);
    expect(state.sidebarActive()).toBe(true);
    plugin.onunload();
    expect(state.sidebarActive()).toBe(false);
  });

  it("presents host opening failures but treats closing or unloading as controlled cancellation", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const { AssistantSidebarClosedError } = await import("../src/host/assistant-sidebar");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    state.sidebarError = new Error("host unavailable");
    state.ribbon();
    await Promise.resolve();
    expect(state.failures).toEqual([["noticeSidebarOpenFailed", state.sidebarError]]);
    state.failures.length = 0;
    state.sidebarError = new AssistantSidebarClosedError();
    state.ribbon();
    await Promise.resolve();
    expect(state.failures).toEqual([]);
    state.sidebarError = new Error("late failure");
    state.ribbon();
    plugin.onunload();
    await Promise.resolve();
    expect(state.failures).toEqual([]);
  });

  it("refreshes sidebar file controls on focus, file, rename and delete events", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const { AssistantView } = await import("../src/assistant-view");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const view = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
    view.refreshActiveFile = vi.fn();
    state.leaves.push({ view });
    state.workspaceEvents.get("file-open")?.(null);
    state.workspaceEvents.get("active-leaf-change")?.(null);
    state.vaultEvents.get("rename")?.({ path: "renamed" }, "old");
    state.vaultEvents.get("delete")?.({ path: "deleted" });
    expect(view.refreshActiveFile).toHaveBeenCalledTimes(4);
    expect(state.guiPaths).toEqual([]);
    plugin.onunload();
  });

  it("revalidates live source changes without starting a new proofreading operation", async () => {
    const { TFile } = await import("obsidian");
    const { AssistantView } = await import("../src/assistant-view");
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const file = Object.assign(new TFile(), { path: "active.md" });
    const other = Object.assign(new TFile(), { path: "other.md" });
    state.activeFile = file;
    const view = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
    view.refreshCurrentContent = vi.fn();
    state.leaves.push({ view });
    state.workspaceEvents.get("editor-change")?.({}, { file });
    state.workspaceEvents.get("editor-change")?.({}, { file: other });
    expect(view.refreshCurrentContent).toHaveBeenCalledOnce();
    expect(state.operationItems).toEqual([]);
    expect(state.capabilityPreloads).toEqual([]);
    plugin.onunload();
  });

  it("invalidates report environments for rules and known Core changes but preserves them across presentation settings", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    let view!: import("../src/assistant-view").AssistantView;
    vi.spyOn(plugin, "registerView").mockImplementation((_type, factory) => {
      view = factory({} as never) as import("../src/assistant-view").AssistantView;
    });
    await plugin.onload();
    state.leaves.push({ view });
    const original = view.getReportEnvironment();
    plugin.settings.language = "zh-CN";
    plugin.settings.extractImages = false;
    await plugin.saveSettings();
    expect(view.getReportEnvironment()).toEqual(original);
    for (const rule of ["proofreadTypo", "proofreadSymbol", "proofreadPunct", "proofreadSensitive"] as const) {
      const before = view.getReportEnvironment();
      plugin.settings[rule] = !plugin.settings[rule];
      await plugin.saveSettings();
      expect(view.getReportEnvironment().key).not.toBe(before.key);
    }
    await plugin.checkDocWenConnectionSilently();
    const firstCore = view.getReportEnvironment();
    expect(firstCore.coreVersion).toBe("0.24.1");
    expect(view.getReportEnvironment()).toEqual(firstCore);
    state.doctor = async () => ({ allOk: true, productVersion: "0.24.2", checks: [] });
    await plugin.runDoctorCheck();
    expect(view.getReportEnvironment().coreVersion).toBe("0.24.2");
    expect(view.getReportEnvironment().coreVersionRevision).toBeGreaterThan(firstCore.coreVersionRevision);
    expect(view.getReportEnvironment().key).toBe(firstCore.key);
    const beforeReset = view.getReportEnvironment();
    plugin.resetDocWenRuntime();
    expect(view.getReportEnvironment().key).not.toBe(beforeReset.key);
    expect(view.refreshActiveFile).toHaveBeenCalledWith(true);
    plugin.onunload();
  });

  async function versionFixture() {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    type VersionView = {
      actions: AssistantViewActions;
      getReportEnvironment: () => ProofreadEnvironment;
      observeProducer: (environment: ProofreadEnvironment, version: string) => void;
      refreshActiveFile: ReturnType<typeof vi.fn>;
    };
    let view!: VersionView;
    vi.spyOn(plugin, "registerView").mockImplementation((_type, factory) => {
      view = factory({} as never) as unknown as VersionView;
    });
    await plugin.onload();
    state.leaves.push({ view });
    return { plugin, view };
  }

  it.each(["connection check", "sidebar refresh"])("invalidates export discovery on explicit %s", async entry => {
    state.activeFile = { path: "Note.md" };
    const { plugin, view } = await versionFixture();
    await plugin.checkDocWenConnectionSilently();
    expect(state.capabilityRefreshCalls).toBe(0);
    view.refreshActiveFile.mockClear();
    state.capabilityPreloads.length = 0;

    if (entry === "connection check") await plugin.runDoctorCheck();
    else view.actions.refreshExportCapabilities();

    expect(state.capabilityRefreshCalls).toBe(1);
    expect(state.capabilityResetCalls).toBe(0);
    expect(state.capabilityPreloads).toEqual(["D:\\Vault\\Note.md"]);
    expect(view.refreshActiveFile).toHaveBeenCalledExactlyOnceWith(true);
    expect(state.cancelAllCalls).toBe(0);
    expect(state.monitorResetCalls).toBe(0);
    expect(plugin.getDocWenConnectionStatus()).toMatchObject({ state: "connected" });
    plugin.onunload();
  });

  it("also drops stale export discovery when the explicit connection check fails", async () => {
    state.activeFile = { path: "Note.md" };
    const { plugin, view } = await versionFixture();
    await plugin.checkDocWenConnectionSilently();
    view.refreshActiveFile.mockClear();
    state.capabilityPreloads.length = 0;
    const failure = new Error("DocWen no longer available");
    state.doctor = async () => { throw failure; };

    await expect(plugin.runDoctorCheck()).rejects.toBe(failure);

    expect(plugin.getDocWenConnectionStatus()).toMatchObject({ state: "error" });
    expect(state.capabilityRefreshCalls).toBe(1);
    expect(state.capabilityPreloads).toEqual(["D:\\Vault\\Note.md"]);
    expect(view.refreshActiveFile).toHaveBeenCalledExactlyOnceWith(true);
    expect(state.notices).not.toContain("noticeDoctorSuccess");
    expect(state.cancelAllCalls).toBe(0);
    plugin.onunload();
  });

  it("keeps the first authenticated report current when the same Core is first discovered in settings", async () => {
    const { plugin, view } = await versionFixture();
    const started = view.getReportEnvironment();
    expect(started.coreVersion).toBeNull();
    view.observeProducer(started, "0.24.1");
    const completed = view.getReportEnvironment();
    expect(completed.coreVersion).toBe("0.24.1");
    expect(completed.key).toBe(started.key);
    expect(started.coreVersion).toBeNull();
    expect(started.coreVersionRevision).toBeLessThan(completed.coreVersionRevision);
    // A completed task authenticates its producer, but is not a health check.
    expect(plugin.getDocWenConnectionStatus().state).toBe("unchecked");
    await plugin.checkDocWenConnectionSilently();
    expect(plugin.getDocWenConnectionStatus()).toMatchObject({ state: "connected", productVersion: "0.24.1" });
    expect(view.getReportEnvironment()).toEqual(completed);
    plugin.onunload();
  });

  it("accepts a current new-version report without re-reading an older connected status", async () => {
    const { plugin, view } = await versionFixture();
    await plugin.checkDocWenConnectionSilently();
    const old = view.getReportEnvironment();
    view.observeProducer(old, "0.24.2");
    expect(view.getReportEnvironment().coreVersion).toBe("0.24.2");
    expect(view.getReportEnvironment().coreVersion).toBe("0.24.2");
    expect(plugin.getDocWenConnectionStatus()).toMatchObject({ state: "connected", productVersion: "0.24.1" });
    expect(old.coreVersion).toBe("0.24.1");
    plugin.onunload();
  });

  it("does not let a late old-version report undo a newer authenticated health observation", async () => {
    const { plugin, view } = await versionFixture();
    await plugin.checkDocWenConnectionSilently();
    const started = view.getReportEnvironment();
    state.doctor = async () => ({ allOk: true, productVersion: "0.24.2", checks: [] });
    await plugin.runDoctorCheck();
    const observed = view.getReportEnvironment();
    view.observeProducer(started, "0.24.1");
    expect(view.getReportEnvironment()).toEqual(observed);
    expect(observed.coreVersion).toBe("0.24.2");
    // A concurrent reply from that same already-observed version is harmless.
    view.observeProducer(started, "0.24.2");
    expect(view.getReportEnvironment()).toEqual(observed);
    plugin.onunload();
  });

  it.each([true, false])("discards a superseded shared health report (allOk=%s)", async allOk => {
    const { plugin, view } = await versionFixture();
    const { connectionMonitor } = plugin as unknown as { connectionMonitor: DocWenConnectionMonitor };
    const check = vi.spyOn(connectionMonitor, "check");
    let finish!: (value: HealthReport) => void;
    state.doctor = vi.fn(() => new Promise<HealthReport>(resolve => { finish = resolve; }));
    const firstWaiter = plugin.checkDocWenConnectionSilently();
    await vi.waitFor(() => expect(state.doctor).toHaveBeenCalledOnce());
    view.observeProducer(view.getReportEnvironment(), "0.24.2");
    const observed = view.getReportEnvironment();
    const manualCheck = plugin.runDoctorCheck().catch((error: unknown) => error);
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    finish({ allOk, productVersion: "0.24.1", checks: [] });
    const [, obsoleteError] = await Promise.all([firstWaiter, manualCheck]);
    expect(state.doctor).toHaveBeenCalledOnce();
    expect(view.getReportEnvironment()).toEqual(observed);
    expect(observed.coreVersion).toBe("0.24.2");
    expect(plugin.getDocWenConnectionStatus()).toEqual({ state: "unchecked" });
    expect(obsoleteError).toMatchObject({ code: "cli_cancelled" });
    expect(state.notices).not.toContain("noticeDoctorSuccess");

    state.doctor = vi.fn(async () => ({ allOk: true, productVersion: "0.24.2", checks: [] }));
    await plugin.checkDocWenConnectionSilently();
    expect(state.doctor).toHaveBeenCalledOnce();
    expect(plugin.getDocWenConnectionStatus()).toMatchObject({ state: "connected", productVersion: "0.24.2" });
    plugin.onunload();
  });

  it("publishes an in-flight health report for the same newly observed Core version", async () => {
    const { plugin, view } = await versionFixture();
    let finish!: (value: HealthReport) => void;
    state.doctor = vi.fn(() => new Promise<HealthReport>(resolve => { finish = resolve; }));
    const checking = plugin.checkDocWenConnectionSilently();
    await vi.waitFor(() => expect(state.doctor).toHaveBeenCalledOnce());
    view.observeProducer(view.getReportEnvironment(), "0.24.2");
    finish({ allOk: true, productVersion: "0.24.2", checks: [] });
    await checking;
    expect(plugin.getDocWenConnectionStatus()).toMatchObject({ state: "connected", productVersion: "0.24.2" });
    plugin.onunload();
  });

  it.each(["rules", "target"])("rejects a report's version after its %s changed during the task", async change => {
    const { plugin, view } = await versionFixture();
    const started = view.getReportEnvironment();
    if (change === "rules") plugin.settings.proofreadTypo = !plugin.settings.proofreadTypo;
    else {
      plugin.settings.docwenCliPath = "D:\\Other\\DocWenCLI.exe";
      plugin.resetDocWenRuntime();
    }
    await plugin.saveSettings();
    const current = view.getReportEnvironment();
    expect(current.key).not.toBe(started.key);
    view.observeProducer(started, "0.24.1");
    expect(view.getReportEnvironment()).toEqual(current);
    expect(current.coreVersion).toBeNull();
    plugin.onunload();
  });

  it.each(["reset", "unload"])("ignores an in-flight health version after %s", async change => {
    const { plugin, view } = await versionFixture();
    let finish!: (value: HealthReport) => void;
    state.doctor = vi.fn(() => new Promise<HealthReport>(resolve => { finish = resolve; }));
    const checking = plugin.checkDocWenConnectionSilently();
    await vi.waitFor(() => expect(state.doctor).toHaveBeenCalledOnce());
    if (change === "reset") plugin.resetDocWenRuntime();
    else plugin.onunload();
    const afterReset = view.getReportEnvironment();
    finish({ allOk: true, productVersion: "0.24.1", checks: [] });
    await checking;
    expect(view.getReportEnvironment()).toEqual(afterReset);
    expect(afterReset.coreVersion).toBeNull();
    if (change === "reset") plugin.onunload();
  });

  it("does not refresh a reloaded runtime from an old report publication microtask", async () => {
    const { plugin, view } = await versionFixture();
    const queued: VoidFunction[] = [];
    const scheduling = vi.spyOn(globalThis, "queueMicrotask").mockImplementation(callback => { queued.push(callback); });
    view.observeProducer(view.getReportEnvironment(), "0.24.1");
    expect(queued).toHaveLength(1);
    plugin.onunload();
    await plugin.onload();
    view.refreshActiveFile.mockClear();
    queued[0]();
    expect(view.refreshActiveFile).not.toHaveBeenCalled();
    scheduling.mockRestore();
    plugin.onunload();
  });

  it("resolves the current GUI file at click time and reports a missing file without launching the app", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    state.activeFile = { path: "first.md" };
    await plugin.openCurrentFileInDocWen();
    state.activeFile = { path: "second.md" };
    await plugin.openCurrentFileInDocWen();
    state.activeFile = null;
    await plugin.openCurrentFileInDocWen();
    expect(state.guiPaths).toEqual(["D:\\Vault\\first.md", "D:\\Vault\\second.md"]);
    expect(state.notices).toEqual(["sidebarNoFile"]);
    plugin.onunload();
  });

  it("launches the app without sending the active file unless the file command is used", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    state.activeFile = { path: "current.md" };
    await plugin.onload();

    const launch = state.commands.find((command) => command.id === "launch-docwen");
    (launch?.callback as () => void)();
    expect(state.guiPaths).toEqual([undefined]);

    const withFile = state.commands.find((command) => command.id === "launch-docwen-with-file");
    const checkCallback = withFile?.checkCallback as (checking: boolean) => boolean;
    expect(checkCallback(true)).toBe(true);
    expect(state.guiPaths).toEqual([undefined]);
    expect(checkCallback(false)).toBe(true);
    expect(state.guiPaths).toEqual([undefined, "D:\\Vault\\current.md"]);

    state.activeFile = null;
    expect(checkCallback(true)).toBe(false);
    (launch?.callback as () => void)();
    expect(state.guiPaths).toEqual([undefined, "D:\\Vault\\current.md", undefined]);
    plugin.onunload();
  });

  it("invalidates old/new source paths on rename and the deleted path on removal", async () => {
    const { TFile } = await import("obsidian");
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const newFile = Object.assign(new TFile(), { path: "new.md" });
    const rename = state.vaultEvents.get("rename");
    const remove = state.vaultEvents.get("delete");
    expect(rename).toBeDefined();
    expect(remove).toBeDefined();
    rename?.(newFile, "old.md");
    expect(state.capabilityInvalidations).toEqual(["D:\\Vault\\old.md", "D:\\Vault\\new.md"]);
    expect(state.capabilityPreloads).not.toContain("D:\\Vault\\new.md");
    remove?.(newFile);
    expect(state.capabilityInvalidations.at(-1)).toBe("D:\\Vault\\new.md");
    plugin.onunload();
  });

  it("invalidates all cached paths on folder rename or delete", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    state.activeFile = { path: "subfolder/current.md" };
    await plugin.onload();
    state.vaultEvents.get("rename")?.({ path: "subfolder" }, "oldfolder");
    state.vaultEvents.get("delete")?.({ path: "subfolder" });
    expect(state.capabilityInvalidations).toEqual([undefined, undefined]);
    expect(state.capabilityPreloads.filter(p => p === "D:\\Vault\\subfolder/current.md")).toHaveLength(3);
    plugin.onunload();
  });

  it.each(["rename", "delete"])("restarts the sidebar's pending preview after an unrelated folder %s", async (event) => {
    const { TFile } = await import("obsidian");
    const { AssistantExports } = await import("../src/assistant-exports");
    const { AssistantView } = await import("../src/assistant-view");
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const active = Object.assign(new TFile(), { path: "current.md", stat: { mtime: 1, size: 4 } });
    const path = "D:\\Vault\\current.md";
    state.activeFile = active;
    const inspected = { mediaType: "text/markdown", detectedFormat: "md", supportedActions: [], decision: "allow" };
    const inspect = vi.fn().mockImplementationOnce((_file: string, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })))
      .mockResolvedValue(inspected);
    const service = new RealCapabilityService({
      inspect, runtimeCapabilities: async () => ({ capabilities: [] }),
    } as never);
    Object.assign(plugin, { capabilities: service });
    const discover = vi.fn<AssistantViewActions["getExportTargets"]>(async (_file, signal, refresh) => {
      await service.previewFile(path, signal, refresh);
      return [];
    });
    const exports = new AssistantExports({
      getExportTargets: discover, refreshExportCapabilities: vi.fn(), exportFile: vi.fn(), showExportFailure: vi.fn(),
    }, () => active, vi.fn());
    const view = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
    view.refreshActiveFile = (refresh = false) => exports.refresh(active, true, refresh);
    state.leaves.push({ view });
    const old = service.preload(path);
    try {
      view.refreshActiveFile();
      state.vaultEvents.get(event)?.({ path: "unrelated" }, "previous-name");
      expect(discover).toHaveBeenCalledTimes(2);
      expect(discover.mock.calls[0][1].aborted).toBe(true);
      await expect(discover.mock.results[1].value).resolves.toEqual([]);
      expect(service.peek(path)).toMatchObject({ inspection: inspected });
      expect(inspect).toHaveBeenCalledTimes(2);
    } finally {
      exports.dispose();
      plugin.onunload();
      await old;
    }
  });

  it.each(["delete", "rename", "folder-delete", "folder-rename"])("keeps the real cache fresh after %s and same-path recreation", async (event) => {
    const { TFile } = await import("obsidian");
    const { DocWenCapabilityService } = await import("../src/docwen/capability-service");
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    let rejectOld!: (error: Error) => void;
    const oldInspection = new Promise<never>((_resolve, reject) => { rejectOld = reject; });
    const replacement = new Error("current source inspection failed");
    const inspect = vi.fn().mockImplementationOnce(() => oldInspection).mockRejectedValue(replacement);
    const service = new DocWenCapabilityService({
      inspect, runtimeCapabilities: async () => ({ capabilities: [] }),
    } as never);
    (plugin as unknown as { capabilities: InstanceType<typeof DocWenCapabilityService> }).capabilities = service;
    const path = "D:\\Vault\\old.md";
    const old = service.preload(path);
    const source = event.startsWith("folder-") ? { path: "folder" }
      : Object.assign(new TFile(), { path: event === "rename" ? "new.md" : "old.md" });
    state.vaultEvents.get(event.endsWith("rename") ? "rename" : "delete")?.(source, "old.md");
    state.workspaceEvents.get("file-open")?.(Object.assign(new TFile(), { path: "old.md" }));
    rejectOld(new Error("stale source inspection failed later"));
    await old;
    await vi.waitFor(() => expect(service.peek(path)).toBe(replacement));
    expect(service.peek(path)).toBe(replacement);
    plugin.onunload();
  });

  it("registers cancelled operation settlement with the host quit task collector", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    let settle!: (value: boolean) => void;
    state.hasPendingWork = true;
    state.shutdown = () => new Promise<boolean>((resolve) => { settle = resolve; });
    const promises: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (promise: Promise<void>) => promises.push(promise) });
    expect(promises).toHaveLength(1);
    expect(state.cleanup).toContain("client");
    const finished = vi.fn();
    const waiting = promises[0].then(finished);
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();
    settle(true);
    await waiting;
    expect(finished).toHaveBeenCalledOnce();
  });

  it("does not add an empty quit task when no operation needs cleanup", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const addPromise = vi.fn();
    state.workspaceEvents.get("quit")?.({ addPromise });
    expect(addPromise).not.toHaveBeenCalled();
    expect(state.cleanup).toContain("client");
  });

  it.each([
    ["cleanup_failed", "Temporary inspection cleanup could not be confirmed"],
    ["deadline_exceeded", "Inspection cleanup exceeded the host quit deadline"],
  ] as const)("reports %s distinctly on host quit", async (status, expected) => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    state.inspectionShutdown = async () => status;
    const waiting: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => waiting.push(settling) });
    expect(waiting).toHaveLength(1);
    await Promise.all(waiting);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(expected));
  });

  it("reports persistent temporary cleanup failure on plugin disable without a quit task", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    state.inspectionShutdown = vi.fn(async () => "cleanup_failed" as const);
    plugin.onunload();
    plugin.onunload();
    await Promise.resolve();
    expect(state.inspectionShutdown).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[DocWen Assistant] Temporary inspection cleanup could not be confirmed during plugin unload.",
    );
  });

  it.each([
    ["cleanup_failed", "Machine session cleanup could not be confirmed"],
    ["deadline_exceeded", "Machine session cleanup exceeded the host quit deadline"],
  ] as const)("awaits Machine cleanup on host quit and reports %s", async (status, expected) => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    let finish!: (result: MachineShutdownStatus) => void;
    state.machineShutdown = () => new Promise(resolve => { finish = resolve; });
    const waiting: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => {
      expect(state.cleanup).not.toContain("client");
      waiting.push(settling);
    } });
    expect(waiting).toHaveLength(1);
    expect(state.cleanup).toContain("client");
    const done = vi.fn();
    const quit = waiting[0].then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    finish(status);
    await quit;
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(expected));
  });

  it.each([
    { kind: "application", cleanupFailure: false },
    { kind: "connection", cleanupFailure: true },
  ])("registers a quiet $kind check with host quit and reports unconfirmed cleanup", async ({ kind, cleanupFailure }) => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    let reportStart!: (signal?: AbortSignal) => void;
    const started = new Promise<AbortSignal | undefined>(resolve => { reportStart = resolve; });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const check = async (signal?: AbortSignal): Promise<never> => {
      reportStart(signal);
      await held;
      if (cleanupFailure) throw new LocalCliError("cli_cleanup_failed", "Synthetic process cleanup failure.");
      signal?.throwIfAborted();
      throw new Error("Quit did not cancel the quiet check.");
    };
    if (kind === "application") state.guiStatus = check;
    else state.doctor = check;
    const checking = plugin.checkDocWenConnectionSilently();
    try {
      const signal = await started;
      const waiting: Promise<void>[] = [];
      state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => {
        expect(state.cleanup).not.toContain("client");
        waiting.push(settling);
      } });
      expect(waiting).toHaveLength(1);
      expect(signal?.aborted).toBe(true);
      const finished = vi.fn();
      const quit = waiting[0].then(finished);
      await Promise.resolve();
      expect(finished).not.toHaveBeenCalled();
      release();
      await Promise.all([quit, checking]);
      if (cleanupFailure) {
        expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("DocWen connection check cleanup could not be confirmed"));
      } else expect(warn).not.toHaveBeenCalled();
    } finally {
      release();
      plugin.onunload();
      await checking;
    }
  });

  it("observes pending quiet GUI and Machine cleanup once during ordinary plugin unload", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    let reportStart!: (signal?: AbortSignal) => void;
    const started = new Promise<AbortSignal | undefined>(resolve => { reportStart = resolve; });
    let rejectGui!: (error: Error) => void;
    const gui = new Promise<never>((_resolve, reject) => { rejectGui = reject; });
    state.guiStatus = (signal) => { reportStart(signal); return gui; };
    let finishMachine!: (status: MachineShutdownStatus) => void;
    const machine = new Promise<MachineShutdownStatus>((resolve) => { finishMachine = resolve; });
    state.machineShutdown = vi.fn(() => machine);
    const checking = plugin.checkDocWenConnectionSilently();
    try {
      const signal = await started;
      plugin.onunload();
      plugin.onunload();
      expect(signal?.aborted).toBe(true);
      expect(state.machineShutdown).toHaveBeenCalledExactlyOnceWith(10_000);
      await Promise.resolve();
      expect(warn).not.toHaveBeenCalled();
      finishMachine("cleanup_failed");
      rejectGui(new LocalCliError("cli_cleanup_failed", "Synthetic unconfirmed GUI process."));
      await checking;

      await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
      expect(warn).toHaveBeenCalledWith("[DocWen Assistant] Machine session cleanup could not be confirmed during plugin unload.");
      expect(warn).toHaveBeenCalledWith("[DocWen Assistant] DocWen application status check cleanup could not be confirmed during plugin unload.");
      const addPromise = vi.fn();
      state.workspaceEvents.get("quit")?.({ addPromise });
      expect(addPromise).not.toHaveBeenCalled();
    } finally {
      finishMachine("settled");
      rejectGui(new LocalCliError("cli_cancelled", "cancelled"));
      plugin.onunload();
      await checking;
    }
  });

  it("reports a quiet GUI cleanup failure that settled before host quit and reset", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    state.guiStatus = vi.fn().mockRejectedValue(new LocalCliError("cli_cleanup_failed", "Synthetic status process failure."));
    await plugin.checkDocWenConnectionSilently();
    plugin.resetDocWenRuntime();
    const waiting: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => waiting.push(settling) });
    expect(waiting).toHaveLength(1);
    await Promise.all(waiting);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[DocWen Assistant] DocWen application status check cleanup could not be confirmed during host quit.",
    );
    expect(state.guiStatus).toHaveBeenCalledOnce();
  });

  it("reports the same Machine cleanup failure only once across its session and quiet check", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    state.doctor = vi.fn().mockRejectedValue(new LocalCliError("cli_cleanup_failed", "Synthetic Machine owner failure."));
    state.machineShutdown = vi.fn().mockResolvedValue("cleanup_failed");
    await plugin.checkDocWenConnectionSilently();
    const waiting: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => waiting.push(settling) });
    expect(waiting).toHaveLength(1);
    await Promise.all(waiting);
    expect(warn).toHaveBeenCalledExactlyOnceWith("[DocWen Assistant] Machine session cleanup could not be confirmed during host quit.");
    expect(state.machineShutdown).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it.each(["preload", "sidebar"])("registers a staged %s inspection with host quit before disposal", async kind => {
    const { default: DocWenPlugin } = await import("../src/main");
    const { DocWenClient } = await import("../src/docwen/client");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const root = await mkdtemp(join(tmpdir(), "docwen-quit-fixture-"));
    const source = join(root, "note.md");
    const original = "# staged inspection\n";
    await writeFile(source, original, "utf8");
    let reportSnapshot!: (snapshot: { path: string; signal?: AbortSignal }) => void;
    const staged = new Promise<{ path: string; signal?: AbortSignal }>(resolve => { reportSnapshot = resolve; });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const dispose = vi.fn();
    const query = vi.fn(async (
      method: string,
      params: { input?: { locator: { path: string } } },
      signal?: AbortSignal,
    ) => {
      if (method === "capability/list") return { capabilities: [] };
      const path = params.input!.locator.path;
      reportSnapshot({ path, signal });
      await held;
      signal?.throwIfAborted();
      throw new Error("Quit did not cancel the staged inspection.");
    });
    const client = new DocWenClient({ query, dispose, shutdownSessions: () => null } as unknown as DocWenMachineClient);
    const inspectionShutdown = vi.spyOn(client, "shutdownInspections");
    const capabilities = new RealCapabilityService(client);
    Object.assign(plugin, { docwen: client, capabilities });
    const discovery = (kind === "preload" ? capabilities.preload(source)
      : capabilities.previewFile(source, new AbortController().signal, false)).catch((error: unknown) => error);
    try {
      const snapshot = await staged;
      expect(snapshot.path).not.toBe(source);
      expect(await readFile(snapshot.path, "utf8")).toBe(original);
      const waiting: Promise<void>[] = [];
      state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => {
        expect(dispose).not.toHaveBeenCalled();
        waiting.push(settling);
      } });
      expect(waiting).toHaveLength(1);
      expect(dispose).toHaveBeenCalledOnce();
      expect(inspectionShutdown).toHaveBeenCalledOnce();
      expect(snapshot.signal?.aborted).toBe(true);
      const finished = vi.fn();
      const quit = waiting[0].then(finished);
      expect(await readFile(snapshot.path, "utf8")).toBe(original);
      expect(finished).not.toHaveBeenCalled();
      await expect(client.inspect(source)).rejects.toMatchObject({ code: "cli_cancelled" });

      release();
      await Promise.all([quit, discovery]);
      expect(finished).toHaveBeenCalledOnce();
      expect(query.mock.calls.filter(([method]) => method === "file/inspect")).toHaveLength(1);
      await expect(lstat(dirname(snapshot.path))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(source, "utf8")).toBe(original);
    } finally {
      release();
      plugin.onunload();
      await discovery;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rolls back partially initialized resources in reverse order", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    state.throwFromRibbon = true;

    await expect(plugin.onload()).rejects.toThrow("ribbon failed");

    expect(state.cleanup).toEqual(["status", "operations", "capabilities", "client"]);
  });

  it("detaches the Assistant view if host registration fails during load", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const detach = vi.spyOn(plugin.app.workspace, "detachLeavesOfType");
    const register = vi.spyOn(plugin, "registerView").mockImplementation(() => { throw new Error("view registration failed"); });

    await expect(plugin.onload()).rejects.toThrow("view registration failed");

    expect(register).toHaveBeenCalledOnce();
    expect(detach).toHaveBeenCalledExactlyOnceWith("docwen-proofread-view");
    plugin.onunload();
    expect(detach).toHaveBeenCalledOnce();
  });

  it("does not register runtime resources after unload wins an awaited load", async () => {
    let resolveLoad!: (value: unknown) => void;
    let started!: () => void;
    const reading = new Promise<void>((resolve) => { started = resolve; });
    state.loadData = () => new Promise((resolve) => {
      resolveLoad = resolve;
      started();
    });
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);

    const loading = plugin.onload();
    await reading;
    plugin.onunload();
    resolveLoad({});
    await loading;

    expect(state.cleanup).toEqual([]);
    expect(state.savedData).toEqual([]);
    expect(plugin.settings).toBeUndefined();
  });

  it("adds a settings-only pending save to the host quit tasks", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const write = plugin.saveData.bind(plugin);
    vi.spyOn(plugin, "saveData").mockImplementation(async (value: unknown) => { await pending; await write(value); });
    plugin.settings.extractImages = false;
    const saving = plugin.saveSettings();
    const promises: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (promise: Promise<void>) => promises.push(promise) });
    expect(promises).toHaveLength(1);
    const finished = vi.fn();
    const waiting = promises[0].then(finished);
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();
    release();
    await Promise.all([saving, waiting]);
    expect(finished).toHaveBeenCalledOnce();
    await expect(plugin.saveSettings()).rejects.toThrow("after plugin unload");
    await expect(plugin.retrySettingsSave()).rejects.toThrow("after plugin unload");
  });

  it("bounds the settings quit wait without aborting or reordering immutable saves", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const write = plugin.saveData.bind(plugin);
    const saving = vi.spyOn(plugin, "saveData").mockImplementationOnce(async (value: unknown) => { await held; await write(value); });
    plugin.settings.extractImages = false;
    const first = plugin.saveSettings();
    plugin.settings.extractImages = true;
    const second = plugin.saveSettings();
    try {
      const waiting: Promise<void>[] = [];
      state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => waiting.push(settling) });
      expect(waiting).toHaveLength(1);
      const finished = vi.fn();
      const quit = waiting[0].then(finished);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(finished).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await quit;
      expect(warn).toHaveBeenCalledExactlyOnceWith("[DocWen Assistant] Settings save exceeded the host quit deadline.");
      expect(saving).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ extractImages: false }));

      release();
      await Promise.all([first, second]);
      expect(saving).toHaveBeenNthCalledWith(2, expect.objectContaining({ extractImages: true }));
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      release();
      await Promise.allSettled([first, second]);
      vi.useRealTimers();
    }
  });

  it("reports a settings save failure during quit distinctly from expiration", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await plugin.onload();
    const failure = new Error("Synthetic private storage failure");
    vi.spyOn(plugin, "saveData").mockRejectedValueOnce(failure);
    plugin.settings.extractImages = false;
    const failed = expect(plugin.saveSettings()).rejects.toBe(failure);
    const waiting: Promise<void>[] = [];
    state.workspaceEvents.get("quit")?.({ addPromise: (settling: Promise<void>) => waiting.push(settling) });
    expect(waiting).toHaveLength(1);
    await Promise.all([failed, ...waiting]);
    expect(warn).toHaveBeenCalledExactlyOnceWith("[DocWen Assistant] Settings could not be saved before host quit.");
  });

  it("keeps a fresh module's settings read behind an old in-flight save", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const old = new DocWenPlugin({} as never, {} as never);
    let stored: unknown = createSettingsSnapshot(normalizeSettings(null));
    state.loadData = async () => stored;
    await old.onload();
    let started!: () => void;
    const writing = new Promise<void>((resolve) => { started = resolve; });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(old, "saveData").mockImplementation(async (value: unknown) => {
      started();
      await pending;
      stored = value;
    });
    old.settings.extractImages = false;
    const saving = old.saveSettings();
    await writing;
    old.onunload();
    vi.resetModules();
    const { default: FreshPlugin } = await import("../src/main");
    const fresh = new FreshPlugin({} as never, {} as never);
    Object.assign(fresh, { app: old.app });
    const reading = vi.spyOn(fresh, "loadData").mockImplementation(async () => stored);
    vi.spyOn(fresh, "saveData").mockImplementation(async (value: unknown) => { stored = value; });
    const loading = fresh.onload();
    await Promise.resolve();
    expect(reading).not.toHaveBeenCalled();
    release();
    await Promise.all([saving, loading]);
    expect(fresh.settings.extractImages).toBe(false);
    fresh.settings.language = "en";
    await fresh.saveSettings();
    expect(stored).toMatchObject({ extractImages: false, language: "en" });
    fresh.onunload();
  });

  it("resets operations, connection state, and capability state through one runtime entry", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();

    const { AssistantView } = await import("../src/assistant-view");
    const view = Object.create(AssistantView.prototype) as InstanceType<typeof AssistantView>;
    view.refreshActiveFile = vi.fn();
    state.leaves.push({ view });

    plugin.resetDocWenRuntime();

    expect(view.refreshActiveFile).toHaveBeenCalledWith(true);
    expect(state.cancelAllCalls).toBe(1);
    expect(state.monitorResetCalls).toBe(2);
    expect(state.capabilityResetCalls).toBe(1);
    plugin.onunload();
    expect(view.refreshActiveFile).toHaveBeenCalledOnce();
  });

  it("uses completed Core capabilities for command availability", async () => {
    state.activeFile = { path: "note.md" };
    state.cachedCapability = {
      inspection: { supportedActions: ["validate", "number markdown"] },
      source: { routes: [{ available: true, action: "validate" }] },
    };
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);

    await plugin.onload();

    const check = (id: string) => state.commands.find((command) => command.id === id)?.checkCallback as
      ((checking: boolean) => boolean);
    expect(check("export-docx-background")(true)).toBe(true);
    expect(check("export-xlsx-background")(true)).toBe(false);
    expect(check("proofread-md")(true)).toBe(true);
    expect(check("add-numbering")(true)).toBe(false);
    expect(check("remove-numbering")(true)).toBe(false);
    state.cachedCapability.source.routes = [];
    expect(check("proofread-md")(true)).toBe(false);
    plugin.onunload();
  });

  it("keeps every command searchable by DocWen after saving settings", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    expect(state.commands.every((command) => String(command.name).startsWith("DocWen: "))).toBe(true);
    await plugin.saveSettings();
    expect(state.commands.every((command) => String(command.name).startsWith("DocWen: "))).toBe(true);
    plugin.onunload();
  });

  it("registers keyboard cancellation for one or all active operations", async () => {
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    const check = (id: string) => state.commands.find((command) => command.id === id)?.checkCallback as
      ((checking: boolean) => boolean);

    expect(check("cancel-active-operation")(true)).toBe(false);
    expect(check("cancel-all-operations")(true)).toBe(false);
    state.operationItems.push(
      { generation: 4, kind: "proofread", state: "running" },
      { generation: 9, kind: "export", state: "running" },
    );
    expect(check("cancel-active-operation")(false)).toBe(true);
    expect(state.cancelled).toEqual([9]);
    expect(check("cancel-all-operations")(false)).toBe(true);
    expect(state.cancelAllCalls).toBe(1);
    plugin.onunload();
  });

  it("keeps a synced Store preference when another plugin setting is saved", async () => {
    const { createSettingsSnapshot, normalizeSettings } = await import("../src/settings-model");
    const stored = createSettingsSnapshot(normalizeSettings({ docwenConnectionMode: "automatic" }, "win32"));
    state.loadData = async () => stored;
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    expect(plugin.connectionMode).toBe(process.platform === "win32" ? "automatic" : "manual");
    expect(state.savedData).toEqual([]);
    plugin.settings.extractImages = false;
    await plugin.saveSettings();
    expect(state.savedData).toEqual([{ ...stored, extractImages: false }]);
    plugin.onunload();
  });

  it("migrates legacy unversioned settings through the serialized persistence boundary", async () => {
    state.loadData = async () => ({
      docwenCliPath: "D:\\DocWen\\DocWenCLI.exe",
      extractImages: false,
    });
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);

    await plugin.onload();
    expect(state.savedData).toEqual([]);
    plugin.settings.proofreadTypo = false;
    await plugin.saveSettings();

    expect(state.savedData[0]).toMatchObject({
      schemaVersion: 2,
      proofreadTypo: false,
      docwenConnectionMode: "manual",
      docwenCliPath: "D:\\DocWen\\DocWenCLI.exe",
      extractImages: false,
    });
    expect(plugin.getSettingsSaveState()).toBe("saved");
    plugin.onunload();
  });

  it("refuses a stale save and retry after another writer changes the settings", async () => {
    const stored = createSettingsSnapshot(normalizeSettings(null));
    state.loadData = async () => stored;
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);
    await plugin.onload();
    stored.enableOcr = true;
    plugin.settings.extractImages = false;
    await expect(plugin.saveSettings()).rejects.toThrow();
    await expect(plugin.retrySettingsSave()).rejects.toThrow();
    expect(state.savedData).toEqual([]);
    plugin.onunload();
  });

  it("does not rewrite or save settings from a future schema", async () => {
    const future = {
      schemaVersion: 3,
      language: "en",
      extractImages: false,
      futureField: { preserve: "exactly" },
    };
    const before = structuredClone(future);
    state.loadData = async () => future;
    const { default: DocWenPlugin } = await import("../src/main");
    const plugin = new DocWenPlugin({} as never, {} as never);

    await plugin.onload();
    await Promise.resolve();

    expect(state.savedData).toEqual([]);
    expect(future).toEqual(before);
    expect(plugin.getSettingsSaveState()).toBe("blocked");
    expect(plugin.getSettingsCompatibility()).toMatchObject({
      status: "incompatible",
      storedSchemaVersion: 3,
      reason: "future-schema",
    });

    plugin.settings.extractImages = true;
    await expect(plugin.saveSettings()).rejects.toMatchObject({
      code: "settings_schema_incompatible",
    });
    expect(state.savedData).toEqual([]);
    expect(future).toEqual(before);
    plugin.onunload();
  });
});
