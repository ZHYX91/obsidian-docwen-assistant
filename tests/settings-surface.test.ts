import { beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { initI18n } from "../src/i18n";
import type { SettingsSaveState } from "../src/runtime/settings-save";

const lifecycle = vi.hoisted(() => [] as string[]);
const hostState = vi.hoisted(() => ({
  dialog: null as null | {
    showOpenDialog: (options: unknown) => Promise<{ canceled: boolean; filePaths: string[] }>;
  },
  files: new Set<string>(),
}));
const buttons: FakeButton[] = [];
const dropdowns: FakeDropdown[] = [];
const settings: FakeSetting[] = [];
const texts: FakeText[] = [];
const toggles: FakeToggle[] = [];
const focusState = { activeElement: null as FakeElement | null };

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly classList = { add: vi.fn(), remove: vi.fn() };
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, ((event: FakeKeyboardEvent) => void)[]>();
  readonly dataset: Record<string, string> = {};
  readonly ownerDocument = { get activeElement() { return focusState.activeElement; }, defaultView: {
    requestAnimationFrame: (callback: FrameRequestCallback) => (callback(0), 1),
    cancelAnimationFrame: vi.fn(),
    getComputedStyle: () => ({ direction: "ltr" }),
  } };
  private innerHtml = "";
  onInnerHTMLChange: ((value: string) => void) | null = null;
  hidden = false;
  isConnected = true;
  private ownText = "";
  get textContent(): string { return this.ownText + this.children.map((child) => child.textContent).join(""); }
  set textContent(value: string) { this.children.length = 0; this.ownText = value; }
  id = "";
  tabIndex = 0;
  type = "";
  min = "";
  max = "";
  step = "";
  readOnly = false;
  href = "";
  target = "";
  rel = "";
  scrollWidth = 0;
  clientWidth = 0;
  scrollLeft = 0;

  get innerHTML(): string { return this.innerHtml; }
  set innerHTML(value: string) { this.innerHtml = value; this.onInnerHTMLChange?.(value); }

  createDiv(options?: FakeElementOptions): FakeElement { return this.append(options); }
  createEl(_tag?: string, options?: FakeElementOptions): FakeElement { return this.append(options); }
  createSpan(): FakeElement { return this.append(); }
  addClass(value: string): void { this.classList.add(value); }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") this.id = value;
    if (name === "tabindex") this.tabIndex = Number(value);
  }
  addEventListener(type: string, callback: (event: FakeKeyboardEvent) => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(callback);
    this.listeners.set(type, listeners);
  }
  dispatch(type: string, key = ""): FakeKeyboardEvent {
    const event = new FakeKeyboardEvent(key);
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
  focus(): void { focusState.activeElement = this; }
  scrollIntoView(): void {}
  getBoundingClientRect(): DOMRect { return { left: 0, width: 0 } as DOMRect; }
  querySelector(): null { return null; }
  removeEventListener(type: string, listener: (event: FakeKeyboardEvent) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener));
  }

  empty(): void { lifecycle.push("empty"); this.children.length = 0; this.textContent = ""; }
  private append(options?: FakeElementOptions): FakeElement {
    const child = new FakeElement();
    if (options?.text) child.textContent = options.text;
    if (options?.cls) child.addClass(options.cls);
    for (const [name, value] of Object.entries(options?.attr ?? {})) child.setAttribute(name, value);
    this.children.push(child);
    return child;
  }
}

interface FakeElementOptions {
  attr?: Record<string, string>;
  cls?: string;
  text?: string;
}

class FakeKeyboardEvent {
  defaultPrevented = false;
  constructor(readonly key: string) {}
  preventDefault(): void { this.defaultPrevented = true; }
}

class FakeSetting {
  readonly settingEl: FakeElement;
  readonly descEl = new FakeElement();
  readonly infoEl = new FakeElement();
  readonly nameEl = new FakeElement();
  readonly controlEl = new FakeElement();
  constructor(container: FakeElement) { this.settingEl = container.createDiv(); settings.push(this); }
  setName(value?: unknown): this { this.nameEl.textContent = String(value ?? ""); return this; }
  setDesc(value?: unknown): this { this.descEl.textContent = String(value ?? ""); return this; }
  setClass(value: string): this { this.settingEl.addClass(value); return this; }
  setHeading(): this { return this; }
  addButton(callback: (button: FakeButton) => void): this {
    const button = new FakeButton();
    buttons.push(button);
    callback(button);
    return this;
  }
  addText(callback: (text: FakeText) => void): this {
    const text = new FakeText();
    texts.push(text);
    callback(text);
    return this;
  }
  addDropdown(callback: (dropdown: FakeDropdown) => void): this {
    const dropdown = new FakeDropdown();
    dropdowns.push(dropdown);
    callback(dropdown);
    return this;
  }
  addToggle(callback: (toggle: FakeToggle) => void): this {
    const toggle = new FakeToggle();
    toggles.push(toggle);
    callback(toggle);
    return this;
  }
}

class FakeButton {
  readonly buttonEl = new FakeElement();
  disabled = false;
  label = "";
  click: (() => void) | null = null;
  setButtonText(value: string): this { this.label = value; return this; }
  setTooltip(): this { return this; }
  setDisabled(value: boolean): this { this.disabled = value; return this; }
  onClick(callback: () => void): this { this.click = callback; return this; }
}
class FakeText {
  readonly inputEl = new FakeElement();
  disabled = false;
  value = "";
  change: ((value: string) => void | Promise<void>) | null = null;
  setPlaceholder(): this { return this; }
  setValue(value: string): this { this.value = value; return this; }
  setDisabled(value: boolean): this { this.disabled = value; return this; }
  onChange(callback: (value: string) => void | Promise<void>): this { this.change = callback; return this; }
  async choose(value: string): Promise<void> { this.value = value; await this.change?.(value); }
}
class FakeDropdown {
  readonly selectEl = new FakeElement();
  readonly options = new Map<string, string>();
  disabled = false;
  value = "";
  change: ((value: string) => void | Promise<void>) | null = null;
  constructor() { this.selectEl.onInnerHTMLChange = (value) => { if (value === "") this.options.clear(); }; }
  addOption(value: string, label: string): this { this.options.set(value, label); return this; }
  addOptions(options: Record<string, string>): this {
    for (const [value, label] of Object.entries(options)) this.addOption(value, label);
    return this;
  }
  setValue(value: string): this { this.value = value; return this; }
  setDisabled(value: boolean): this { this.disabled = value; return this; }
  onChange(callback: (value: string) => void | Promise<void>): this { this.change = callback; return this; }
  async choose(value: string): Promise<void> { this.value = value; await this.change?.(value); }
}
class FakeToggle {
  readonly toggleEl = new FakeElement();
  change: ((value: boolean) => void | Promise<void>) | null = null;
  disabled = false;
  value = false;
  setValue(value: boolean): this { this.value = value; return this; }
  setDisabled(value: boolean): this { this.disabled = value; return this; }
  onChange(callback: (value: boolean) => void | Promise<void>): this { this.change = callback; return this; }
  async choose(value: boolean): Promise<void> { this.value = value; await this.change?.(value); }
}

vi.mock("obsidian", () => ({
  Modal: class Modal {},
  PluginSettingTab: class PluginSettingTab {
    readonly containerEl = new FakeElement();
    constructor(readonly app: unknown, readonly plugin: unknown) {}
    hide(): void { lifecycle.push("base-hide"); }
    update(): void { lifecycle.push("base-update"); }
  },
  Setting: FakeSetting,
  setIcon: vi.fn(),
}));
vi.mock("../src/main", () => ({ default: class DocWenPlugin {} }));
vi.mock("../src/host/file-system", () => ({
  isDirectory: () => false,
  isFile: (candidate: string) => hostState.files.has(candidate),
  pathExists: (candidate: string) => hostState.files.has(candidate),
}));
vi.mock("../src/host/electron-dialogs", () => ({ getElectronOpenDialog: () => hostState.dialog }));
vi.mock("../src/host/notices", () => ({ showNotice: vi.fn() }));

describe("settings surface lifecycle", () => {
  beforeEach(() => {
    initI18n("en");
    buttons.length = 0;
    dropdowns.length = 0;
    settings.length = 0;
    texts.length = 0;
    toggles.length = 0;
    focusState.activeElement = null;
    hostState.dialog = null;
    hostState.files.clear();
  });

  it("uses the custom top-tab surface", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const tab = new SettingTab({} as never, settingsPlugin(DEFAULT_SETTINGS) as never);

    expect(tab.getSettingDefinitions()).toEqual([]);
    tab.display();

    const root = (tab.containerEl as unknown as FakeElement).children[0];
    const tabList = root.children[0].children[1];
    const panel = root.children[1];
    expect(tabList.attributes.get("role")).toBe("tablist");
    expect(tabList.children).toHaveLength(4);
    expect(tabList.children.map((item) => item.attributes.get("aria-selected")))
      .toEqual(["true", "false", "false", "false"]);
    expect(panel.attributes.get("role")).toBe("tabpanel");
    expect(settings.some((setting) => setting.nameEl.textContent === "General")).toBe(false);
  });

  it("offers recovery guidance without editable settings for a damaged file", async () => {
    const { loadSettingsData } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const loaded = loadSettingsData({ schemaVersion: 2, extractImages: "false" });
    const plugin = settingsPlugin({ ...loaded.settings }, vi.fn(), loaded.compatibility);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    expect(settings[0].descEl.textContent).toContain("restore a valid copy");
    expect(dropdowns.every((dropdown) => dropdown.disabled)).toBe(true);
    await expect(tab.setControlValue("extractImages", false)).rejects.toMatchObject({
      code: "settings_schema_incompatible",
    });
    expect(plugin.saveSettings).not.toHaveBeenCalled();
  });

  it("shows future-schema settings as explicitly incompatible and read-only", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const save = vi.fn().mockResolvedValue(undefined);
    const plugin = settingsPlugin({
      ...DEFAULT_SETTINGS,
      docwenConnectionMode: "manual",
      docwenCliPath: "D:\\DocWen\\DocWenCLI.exe",
    }, save, {
      status: "incompatible",
      currentSchemaVersion: 2,
      storedSchemaVersion: 3,
      reason: "future-schema",
    });
    const tab = new SettingTab({} as never, plugin as never);

    tab.display();

    const warning = settings.find((setting) => setting.nameEl.textContent === "Settings are read-only")!;
    expect(warning.settingEl.attributes.get("role")).toBe("alert");
    expect(warning.settingEl.attributes.get("aria-live")).toBe("assertive");
    expect(warning.descEl.textContent).toContain("unsupported schema 3");
    expect(warning.descEl.textContent).toContain("supports schema 2");
    expect(warning.descEl.textContent).toContain("was not rewritten");

    expect(settings.filter((setting) => setting.descEl.textContent.includes("unsupported schema 3"))).toEqual([warning]);
    expect(buttons.some((button) => button.label === "Retry")).toBe(false);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    expect(dropdowns.every((dropdown) => dropdown.disabled)).toBe(true);

    const tabRoot = (tab.containerEl as unknown as FakeElement).children[1];
    expect(tabRoot.children[0].children[1].children).toHaveLength(4);
    await expect(tab.setControlValue("extractImages", false)).rejects.toMatchObject({
      code: "settings_schema_incompatible",
    });
    expect(plugin.settings.extractImages).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("shows the proofreading result inline beside its controls", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const tab = new SettingTab({} as never, settingsPlugin(DEFAULT_SETTINGS) as never);
    tab.display();
    const tabButtons = (tab.containerEl as unknown as FakeElement).children[0].children[0].children[1].children;

    expect(tabButtons).toHaveLength(4);
    tabButtons[3].dispatch("click");

    const guide = settings.find((setting) =>
      setting.settingEl.children.some((child) => child.textContent ===
        "Proofreading lists the issues it finds and leaves the note unchanged."));
    expect(guide).toBeDefined();
    expect(guide!.settingEl.classList.add).toHaveBeenCalledWith("docwen-settings-help-brief");
    expect(guide!.settingEl.children).toHaveLength(1);
    expect(guide!.settingEl.attributes.get("role")).toBeUndefined();
  });

  it("renders and validates the fixed-layout DPI override", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const save = vi.fn().mockResolvedValue(undefined);
    const plugin = settingsPlugin(DEFAULT_SETTINGS, save);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const tabButtons = (tab.containerEl as unknown as FakeElement).children[0].children[0].children[1].children;

    tabButtons[1].dispatch("click");
    const dpi = texts.find((text) => text.inputEl.type === "number")!;
    expect(dpi.value).toBe("200");
    expect(dpi.inputEl.min).toBe("72");
    expect(dpi.inputEl.max).toBe("600");

    await dpi.choose("601");
    expect(plugin.settings.renderDpi).toBe(200);
    expect(save).not.toHaveBeenCalled();
    await dpi.choose("300");
    expect(plugin.settings.renderDpi).toBe(300);
    expect(save).toHaveBeenCalledOnce();
  });

  it("uses a native button for the Doctor action instead of an interactive description row", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    expect(settings.some((setting) => setting.nameEl.textContent === "Check DocWen connection")).toBe(false);
    const doctor = settings.find((setting) => setting.nameEl.textContent === "DocWen connection")!;

    doctor.settingEl.dispatch("keydown", "Escape");
    expect(plugin.runDoctorCheck).not.toHaveBeenCalled();
    doctor.settingEl.dispatch("keydown", "Enter");
    doctor.settingEl.dispatch("click");
    expect(plugin.runDoctorCheck).not.toHaveBeenCalled();
    const check = buttons.find((button) => button.label === "Check")!;
    expect(check.disabled).toBe(false);
    check.click?.();
    expect(plugin.runDoctorCheck).toHaveBeenCalledOnce();
    expect(doctor.settingEl.attributes.get("role")).toBeUndefined();
  });

  it("places the manual location immediately after connection method and stacks Check before Launch", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const tab = new SettingTab({} as never, settingsPlugin({ ...DEFAULT_SETTINGS, docwenConnectionMode: "manual" }) as never);
    tab.display();
    const names = settings.map((setting) => setting.nameEl.textContent);
    const method = names.indexOf("Connection method");
    expect(method).toBeGreaterThan(-1);
    expect(names[method + 1]).toBe("Manual installation location");
    expect(names[method + 2]).toBe("DocWen connection");
    const check = buttons.findIndex((button) => button.label === "Check");
    expect(buttons[check + 1].label).toBe("Launch DocWen");
    const status = settings.find((setting) => setting.nameEl.textContent === "DocWen connection")!;
    expect(status.settingEl.classList.add).toHaveBeenCalledWith("docwen-settings-connection");
    expect(status.descEl.attributes.get("aria-live")).toBe("polite");
    expect(status.descEl.children[0].textContent).toContain("Open DocWen:");
    expect(status.descEl.children[1].textContent).toContain("Conversion, numbering, and proofreading:");
  });

  it("deduplicates Check, preserves independent Launch, and ignores dismissed controls", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    let finish!: () => void;
    plugin.runDoctorCheck.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const check = buttons.find((button) => button.label === "Check")!;
    const launch = buttons.find((button) => button.label === "Launch DocWen")!;
    check.click?.();
    check.click?.();
    expect(plugin.runDoctorCheck).toHaveBeenCalledOnce();
    expect(check.disabled).toBe(true);
    expect(check.buttonEl.attributes.get("aria-busy")).toBe("true");
    expect(launch.disabled).toBe(false);
    launch.click?.();
    launch.click?.();
    expect(plugin.openDocWenApplication).toHaveBeenCalledOnce();
    tab.hide();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    check.click?.();
    launch.click?.();
    expect(plugin.runDoctorCheck).toHaveBeenCalledOnce();
    expect(plugin.openDocWenApplication).toHaveBeenCalledOnce();
    expect(check.disabled).toBe(true);
  });

  it.each([
    ["runDoctorCheck", "Check", "Launch DocWen"],
    ["openDocWenApplication", "Launch DocWen", "Check"],
  ] as const)("reflects pending %s and its result in a remounted connection card", async (action, label, otherLabel) => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin({ ...DEFAULT_SETTINGS, docwenConnectionMode: "automatic" });
    const connected = { state: "connected", mode: "automatic", productVersion: "0.17.0" };
    plugin.getGuiConnectionStatus.mockReturnValue(connected);
    plugin.getDocWenConnectionStatus.mockReturnValue(connected);
    let finish!: () => void;
    plugin[action].mockImplementation(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const latestButton = (name: string) => buttons.filter((button) => button.label === name).at(-1)!;
    const latestRow = () => settings.filter((row) => row.nameEl.textContent === "DocWen connection").at(-1)!;
    const oldButton = latestButton(label);
    const oldRow = latestRow();
    oldButton.click?.();
    const tabs = (tab as unknown as { tabs: { buttons: FakeElement[] } }).tabs.buttons;
    tabs[3].dispatch("click");
    tabs[0].dispatch("click");

    const current = latestButton(label);
    expect(current).not.toBe(oldButton);
    expect(current.disabled).toBe(true);
    expect(current.buttonEl.attributes.get("aria-busy")).toBe("true");
    expect(latestButton(otherLabel).disabled).toBe(false);
    current.click?.();
    oldButton.click?.();
    expect(plugin[action]).toHaveBeenCalledOnce();

    const failed = { state: "error", mode: "automatic", code: "cli_gui_control_failed" };
    const channel = action === "openDocWenApplication" ? 0 : 1;
    const monitor = channel === 0 ? plugin.getGuiConnectionStatus : plugin.getDocWenConnectionStatus;
    monitor.mockReturnValue(failed);
    finish();
    await vi.waitFor(() => expect(current.disabled).toBe(false));
    expect(current.buttonEl.attributes.get("aria-busy")).toBe("false");
    expect(latestRow().descEl.children[channel].classList.add).toHaveBeenCalledWith("docwen-settings-status-error");
    expect(oldButton.disabled).toBe(true);
    expect(oldRow.descEl.children[channel].textContent).toContain("0.17.0");
  });

  it("keeps GUI failure visible when background integration succeeds", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin({ ...DEFAULT_SETTINGS, docwenConnectionMode: "automatic" });
    plugin.getGuiConnectionStatus.mockImplementation(() => ({ state: "error", mode: "automatic", code: "cli_gui_control_failed" }));
    plugin.getDocWenConnectionStatus.mockReturnValue({ state: "connected", mode: "automatic", productVersion: "0.17.0" });
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const rows = settings.find((setting) => setting.nameEl.textContent === "DocWen connection")!.descEl.children;
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Open DocWen:");
    expect(rows[0].classList.add).toHaveBeenCalledWith("docwen-settings-status-error");
    expect(rows[1].textContent).toContain("0.17.0");
    expect(rows[1].classList.add).toHaveBeenCalledWith("docwen-settings-status-valid");
  });

  it("shares the Store remedy but preserves distinct failures with the same error code", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { connectionDisplay } = await import("../src/settings-connection");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const failure = { state: "error", mode: "automatic", code: "cli_alias_not_found" };
    plugin.getGuiConnectionStatus.mockReturnValue(failure);
    plugin.getDocWenConnectionStatus.mockReturnValue({ ...failure, details: { phase: "resolve" } });
    const shared = connectionDisplay(plugin as never);
    expect(shared).toHaveLength(1);
    expect(shared[0].message).toContain("Open DocWen");
    expect(shared[0].message).toContain("Conversion, numbering, and proofreading");
    expect(shared[0].message.match(/Microsoft Store/g)).toHaveLength(1);
    const mismatch = { ...failure, code: "cli_incompatible_version" };
    plugin.getGuiConnectionStatus.mockReturnValue(mismatch);
    plugin.getDocWenConnectionStatus.mockReturnValue({
      ...mismatch, details: { incompatibility: "product_version", actualProductVersion: "0.10.0" },
    });
    const distinct = connectionDisplay(plugin as never);
    expect(distinct).toHaveLength(2);
    expect(distinct[1].message).toContain("0.10.0");
  });

  it("restores Check after rejection without an unhandled promise", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    plugin.runDoctorCheck.mockRejectedValue(new Error("test failure"));
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const check = buttons.find((button) => button.label === "Check")!;
    check.click?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(check.disabled).toBe(false);
    expect(check.buttonEl.attributes.get("aria-busy")).toBe("false");
    check.click?.();
    expect(plugin.runDoctorCheck).toHaveBeenCalledTimes(2);
    await Promise.resolve();
  });

  it("persists tab controls and refreshes dependent disabled states", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const save = vi.fn().mockResolvedValue(undefined);
    const plugin = settingsPlugin(DEFAULT_SETTINGS, save);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const tabButtons = (tab.containerEl as unknown as FakeElement).children[0].children[0].children[1].children;
    tabButtons[1].dispatch("click");
    const extractImages = toggles[0];

    await extractImages.choose(false);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(plugin.settings.extractImages).toBe(false);
    expect(dropdowns.some((dropdown) => dropdown.disabled)).toBe(true);
  });

  it("updates the Word heading format immediately while keeping the numbering selector focused", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    let finishSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => { finishSave = resolve; });
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const saved: unknown[][] = [];
    plugin.saveSettings = vi.fn(() => {
      saved.push([plugin.settings.mdToDocAddNumbering, plugin.settings.headingNumberingRenderMode]);
      return pendingSave;
    });
    plugin.fetchNumberingSchemes = vi.fn().mockResolvedValue([{ id: "legal", name: "Legal" }]);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const [bar, panel] = (tab.containerEl as unknown as FakeElement).children[0].children;
    bar.children[1].children[2].dispatch("click");
    const format = dropdowns.find((control) => control.options.has("word_native"))!;
    const scheme = dropdowns.find((control) => control.options.has("none"))!;
    await vi.waitFor(() => expect(scheme.options.has("legal")).toBe(true));
    const rows = [...panel.children];
    expect(format.disabled).toBe(true);
    scheme.selectEl.focus();

    const firstChange = scheme.choose("legal");
    expect(format.disabled).toBe(false);
    expect(focusState.activeElement).toBe(scheme.selectEl);
    expect(scheme.disabled).toBe(false);
    expect(panel.children).toHaveLength(rows.length);
    rows.forEach((row, index) => expect(panel.children[index]).toBe(row));
    await format.choose("word_native");
    finishSave();
    await firstChange;
    for (const value of ["default", "legal", "none"]) {
      await scheme.choose(value);
      expect(format.disabled).toBe(value !== "legal");
      expect(format.value).toBe("word_native");
    }
    expect(saved).toEqual([
      ["legal", "default"], ["legal", "word_native"], ["default", "word_native"],
      ["legal", "word_native"], ["none", "word_native"],
    ]);
    expect(plugin.fetchNumberingSchemes).toHaveBeenCalledOnce();
  });

  it("rebuilds translated tab labels after a language change", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    plugin.saveSettings = vi.fn(async () => initI18n(String(plugin.settings.language)));
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();

    await dropdowns[0].choose("zh-CN");
    await vi.waitFor(() => expect(plugin.settings.language).toBe("zh-CN"));

    const tabButtons = (tab.containerEl as unknown as FakeElement).children[0].children[0].children[1].children;
    expect(tabButtons[0].textContent).toBe("常规");
    expect(tabButtons[3].textContent).toBe("校对");
  });

  it("invalidates the verified connection before saving a connection-mode change", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();

    await dropdowns[1].choose("manual");

    expect(plugin.settings.docwenConnectionMode).toBe("manual");
    expect(plugin.resetDocWenRuntime).toHaveBeenCalledOnce();
  });

  it.each(["saved", "rejected"] as const)("checks a selected program only after its setting is saved (%s)", async (outcome) => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const root = mkdtempSync(path.join(tmpdir(), "docwen-settings-surface-"));
    const cliPath = path.join(root, process.platform === "win32" ? "DocWenCLI.exe" : "DocWenCLI");
    writeFileSync(cliPath, "fixture");
    chmodSync(cliPath, 0o755);
    try {
      hostState.files.add(cliPath);
      hostState.dialog = {
        showOpenDialog: vi.fn().mockResolvedValue({ canceled: false, filePaths: [cliPath] }),
      };
      let finishSave!: () => void;
      const save = vi.fn(() => new Promise<void>((resolve, reject) => {
        finishSave = outcome === "saved" ? resolve : () => reject(new Error("cannot persist settings"));
      }));
      const plugin = settingsPlugin({ ...DEFAULT_SETTINGS, docwenConnectionMode: "manual" }, save);
      const tab = new SettingTab({} as never, plugin as never);
      tab.display();
      expect(texts.at(-1)?.value).toBe("");

      const chooseProgram = buttons.find((button) => button.label === "Choose program…");
      expect(chooseProgram?.disabled).toBe(false);
      chooseProgram!.click!();
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
      expect(plugin.settings.docwenCliPath).toBe(cliPath);
      expect(plugin.resetDocWenRuntime).toHaveBeenCalledOnce();
      expect(plugin.runDoctorCheck).not.toHaveBeenCalled();

      finishSave();
      await vi.waitFor(() => expect(texts.at(-1)?.value).toBe(cliPath));
      expect(plugin.runDoctorCheck).toHaveBeenCalledTimes(outcome === "saved" ? 1 : 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(["win32", "linux"] as const)("offers the portable release and platform installation links on %s", async (platform) => {
    const { configureDocWenDownloadSetting } = await import("../src/settings-docwen-location");
    const setting = new FakeSetting(new FakeElement());
    configureDocWenDownloadSetting(setting as never, platform);
    const links = setting.descEl.children.map((child) => child.href).filter(Boolean);
    expect(links).toEqual(platform === "win32" ? [
      "https://apps.microsoft.com/detail/9NR2211SJH97",
      "https://github.com/ZHYX91/docwen/releases",
    ] : ["https://github.com/ZHYX91/docwen/releases"]);
  });

  it("lets the host hide the settings surface before clearing local element references", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const tab = new SettingTab({} as never, plugin as never);
    const internals = tab as unknown as {
      configurePathStatus(setting: FakeSetting): void;
      pathStatusElements: Set<FakeElement>;
    };
    internals.configurePathStatus(new FakeSetting(new FakeElement()));
    lifecycle.length = 0;

    tab.hide();

    expect(lifecycle).toEqual(["base-hide"]);
    expect(internals.pathStatusElements.size).toBe(0);
  });

  it.each([false, true])("displays Base64 placement but preserves the file preference with OCR=%s", async enableOcr => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin({ ...DEFAULT_SETTINGS, enableOcr });
    const tab = new SettingTab({} as never, plugin as never);
    const renderActivePage = vi.fn();
    Object.assign(tab, { tabs: { renderActivePage } });
    await tab.setControlValue("imageMode", "base64");
    expect(tab.getControlValue("ocrPlacement")).toBe("main_md");
    expect(plugin.settings.ocrPlacement).toBe("image_md");
    await tab.setControlValue("imageMode", "embed");
    expect(tab.getControlValue("ocrPlacement")).toBe("image_md");
    expect(renderActivePage).toHaveBeenCalledTimes(2);
  });

  it("does not resurrect a hidden surface after an awaited save", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    let releaseSave!: () => void;
    const save = vi.fn(() => new Promise<void>((resolve) => { releaseSave = resolve; }));
    const plugin = settingsPlugin(DEFAULT_SETTINGS, save);
    const tab = new SettingTab({} as never, plugin as never);

    const pending = tab.setControlValue("extractImages", false);
    tab.hide();
    lifecycle.length = 0;
    releaseSave();
    await pending;

    expect(lifecycle).not.toContain("base-update");
  });

  it("preserves the changed model when persistence fails so Retry can save it", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const save = vi.fn().mockRejectedValue(new Error("disk full"));
    const plugin = settingsPlugin(DEFAULT_SETTINGS, save);
    const tab = new SettingTab({} as never, plugin as never);

    await expect(tab.setControlValue("extractImages", false)).rejects.toThrow("disk full");

    expect(plugin.settings.extractImages).toBe(false);
    expect(save).toHaveBeenCalledOnce();
  });

  it("does not reset the custom tabbed settings page after a successful control save", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const tab = new SettingTab({} as never, plugin as never);
    lifecycle.length = 0;

    await tab.setControlValue("extractImages", false);

    expect(lifecycle).not.toContain("base-update");
  });

  it("offers retry on the current page even after switching pages during a failed save", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    let rejectSave!: (error: Error) => void;
    const plugin = settingsPlugin(DEFAULT_SETTINGS, vi.fn(() => new Promise<void>((_, reject) => { rejectSave = reject; })));
    let state: SettingsSaveState = "saved";
    plugin.getSettingsSaveState.mockImplementation(() => state);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    const root = (tab.containerEl as unknown as FakeElement).children[0];
    const panel = root.children.find((el) => el.attributes.get("role") === "tabpanel")!;
    const tabs = (tab as unknown as { tabs: { buttons: FakeElement[] } }).tabs.buttons;
    tabs[3].dispatch("click");
    await toggles.at(-1)!.choose(!DEFAULT_SETTINGS.proofreadSensitive);
    tabs[1].dispatch("click");
    state = "pending";
    rejectSave(new Error("disk full"));
    const feedback = panel.children[0];
    await vi.waitFor(() => expect(feedback.children).toHaveLength(1));
    expect(settings.find((row) => row.settingEl === feedback.children[0])?.descEl.textContent).toContain("Save unconfirmed.");
    const retry = buttons.find((btn) => btn.label === "Retry" && !btn.buttonEl.hidden)!;
    let rejectRetry!: () => void;
    plugin.retrySettingsSave.mockImplementationOnce(() => {
      state = "saving";
      return new Promise<void>((_, reject) => {
        rejectRetry = () => { state = "pending"; reject(new Error("still full")); };
      });
    });
    const retrying = retry.click?.();
    expect(retry.buttonEl.attributes.get("aria-disabled")).toBe("true");
    await retry.click?.();
    expect(plugin.retrySettingsSave).toHaveBeenCalledOnce();
    rejectRetry();
    await retrying;
    expect(retry.buttonEl.attributes.get("aria-disabled")).toBe("false");
    expect(feedback.children).toHaveLength(1);
    plugin.retrySettingsSave.mockImplementationOnce(async () => { state = "saved"; });
    await retry.click?.();
    expect(plugin.retrySettingsSave).toHaveBeenCalledTimes(2);
    expect(feedback.children).toHaveLength(0);
    expect(plugin.settings.proofreadSensitive).toBe(!DEFAULT_SETTINGS.proofreadSensitive);
    expect(tabs[1].attributes.get("aria-selected")).toBe("true");
  });

  it("reopening settings observes a connection check already in progress", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin({ ...DEFAULT_SETTINGS, docwenConnectionMode: "automatic" });
    let complete!: () => void;
    const pending = new Promise<void>(resolve => { complete = resolve; });
    plugin.getDocWenConnectionStatus.mockReturnValue({ state: "checking", mode: "automatic" });
    plugin.checkDocWenConnectionSilently.mockReturnValue(pending);
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    tab.hide();
    tab.display();
    const current = settings.filter(row => row.nameEl.textContent === "DocWen connection").at(-1)!;
    plugin.getDocWenConnectionStatus.mockReturnValue({ state: "connected", mode: "automatic", productVersion: "0.23.0" });
    complete();
    await vi.waitFor(() => expect(current.descEl.textContent).toContain("0.23.0"));
  });

  it("updates a connected path status row without replacing the current page", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    const tab = new SettingTab({} as never, plugin as never);
    const internals = tab as unknown as {
      configurePathStatus(setting: FakeSetting): void;
      pathStatusElements: Set<FakeElement>;
      refreshPathStatus(): void;
    };
    internals.configurePathStatus(new FakeSetting(new FakeElement()));
    const statusElement = [...internals.pathStatusElements][0];
    const initialText = statusElement.children.map((child) => child.textContent);
    plugin.settings.docwenConnectionMode = "manual";
    plugin.settings.docwenCliPath = "C:\\not-docwen.exe";
    plugin.resetDocWenRuntime();

    internals.refreshPathStatus();

    expect(statusElement.children.map((child) => child.textContent)).not.toEqual(initialText);
    expect(statusElement.children[0].classList.add).toHaveBeenCalledWith("docwen-settings-status-error");
  });

  it("recognizes a nested settings page as current through the host tab owner", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const tab = new SettingTab({} as never, settingsPlugin(DEFAULT_SETTINGS) as never);
    (tab.containerEl as unknown as FakeElement).isConnected = false;
    const internals = tab as unknown as {
      setting: { activeTab: unknown };
      isCurrentSurface(generation: number): boolean;
    };
    internals.setting = { activeTab: tab };

    expect(internals.isCurrentSurface(0)).toBe(true);
  });

  it("exposes loading, error, and retry states for runtime numbering schemes", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    let finishRetry!: (value: { id: string; name: string }[]) => void;
    let rejectFirst!: (error: Error) => void;
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    plugin.fetchNumberingSchemes = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
      .mockRejectedValueOnce(new Error("Still offline"))
      .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
    const tab = new SettingTab({} as never, plugin as never);
    const setting = new FakeSetting(new FakeElement());
    const cleanup = (tab as unknown as {
      configureNumberingScheme(row: FakeSetting, key: "docToMdAddNumbering"): () => void;
    }).configureNumberingScheme(setting, "docToMdAddNumbering");
    const dropdown = dropdowns.at(-1)!;
    const retry = buttons.at(-1)!;

    expect(dropdown.disabled).toBe(true);
    expect(setting.descEl.textContent).toContain("Loading numbering schemes");
    expect(setting.settingEl.attributes.get("aria-busy")).toBe("true");

    rejectFirst(new Error("CLI unavailable"));
    await vi.waitFor(() => expect(retry.buttonEl.hidden).toBe(false));
    expect(dropdown.disabled).toBe(false);
    expect(setting.descEl.textContent).toContain("Failed to load numbering schemes");
    expect(setting.settingEl.attributes.get("aria-busy")).toBe("false");

    retry.buttonEl.focus();
    retry.click?.();
    expect(retry.buttonEl.hidden).toBe(false);
    expect(retry.disabled).toBe(false);
    expect(retry.buttonEl.attributes.get("aria-disabled")).toBe("true");
    retry.click?.();
    expect(plugin.fetchNumberingSchemes).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(retry.buttonEl.attributes.get("aria-disabled")).toBe("false"));
    expect(focusState.activeElement).toBe(retry.buttonEl);
    retry.click?.();
    finishRetry([{ id: "legal", name: "Legal" }]);
    await vi.waitFor(() => expect(dropdown.options.get("legal")).toBe("Legal"));
    expect(retry.buttonEl.hidden).toBe(true);
    expect(dropdown.disabled).toBe(false);
    expect(focusState.activeElement).toBe(dropdown.selectEl);
    cleanup();
    retry.click?.();
    expect(plugin.fetchNumberingSchemes).toHaveBeenCalledTimes(3);
  });

  it("keeps language, direction and page text in sync through a failed save and retry", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const { t } = await import("../src/i18n");
    const plugin = settingsPlugin(DEFAULT_SETTINGS);
    let state: SettingsSaveState = "saved";
    plugin.getSettingsSaveState.mockImplementation(() => state);
    plugin.saveSettings.mockImplementationOnce(async () => {
      initI18n(String(plugin.settings.language));
      state = "pending";
      throw new Error("disk full");
    });
    const tab = new SettingTab({} as never, plugin as never);
    tab.display();
    await dropdowns[0].choose("ar");
    await vi.waitFor(() => expect(buttons.some((btn) => btn.label === t("settingsRetry"))).toBe(true));
    const root = (tab.containerEl as unknown as FakeElement).children[0];
    const tabs = (tab as unknown as { tabs: { buttons: FakeElement[] } }).tabs.buttons;
    expect(root.attributes.get("lang")).toBe("ar");
    expect(root.attributes.get("dir")).toBe("rtl");
    expect(tabs[0].textContent).toBe(t("settingsGeneralTitle"));
    expect(tabs[3].textContent).toBe(t("settingsProofreadTitle"));
    plugin.retrySettingsSave.mockImplementationOnce(async () => { state = "saved"; });
    await buttons.find((btn) => btn.label === t("settingsRetry"))!.click?.();
    expect((tab.containerEl as unknown as FakeElement).children[0]).toBe(root);
    expect(plugin.settings.language).toBe("ar");
  });

  it("keeps an unavailable saved numbering scheme visible without saving until user choice", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const save = vi.fn().mockResolvedValue(undefined);
    const plugin = settingsPlugin({
      ...DEFAULT_SETTINGS,
      docToMdAddNumbering: "unavailable-custom",
    }, save);
    plugin.fetchNumberingSchemes = vi.fn()
      .mockRejectedValueOnce(new Error("CLI unavailable"))
      .mockResolvedValueOnce([
        { id: "unavailable-custom", name: "Available again" },
        { id: "unavailable-custom", name: "Duplicate ignored" },
        { id: "legal", name: "Legal" },
      ]);
    const tab = new SettingTab({} as never, plugin as never);
    const setting = new FakeSetting(new FakeElement());
    const cleanup = (tab as unknown as {
      configureNumberingScheme(row: FakeSetting, key: "docToMdAddNumbering"): () => void;
    }).configureNumberingScheme(setting, "docToMdAddNumbering");
    const dropdown = dropdowns.at(-1)!;
    const retry = buttons.at(-1)!;

    expect(dropdown.options.get("unavailable-custom")).toBe("Saved scheme (unavailable-custom)");
    expect(dropdown.value).toBe("unavailable-custom");
    expect(save).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(retry.buttonEl.hidden).toBe(false));
    expect(dropdown.options.get("unavailable-custom")).toBe("Saved scheme (unavailable-custom)");
    expect(save).not.toHaveBeenCalled();

    retry.click?.();
    await vi.waitFor(() => expect(dropdown.options.get("unavailable-custom")).toBe("Available again"));
    expect([...dropdown.options.keys()]).toEqual(["default", "none", "unavailable-custom", "legal"]);
    expect(save).not.toHaveBeenCalled();

    await dropdown.choose("default");
    await dropdown.choose("none");
    await dropdown.choose("legal");
    expect(save).toHaveBeenCalledTimes(3);
    expect(plugin.settings.docToMdAddNumbering).toBe("legal");
    cleanup();
  });

  it("keeps an orphaned scheme visible after a successful empty response", async () => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const save = vi.fn().mockResolvedValue(undefined);
    const plugin = settingsPlugin({
      ...DEFAULT_SETTINGS,
      mdToDocAddNumbering: "orphaned-id",
    }, save);
    plugin.fetchNumberingSchemes = vi.fn().mockResolvedValue([]);
    const tab = new SettingTab({} as never, plugin as never);
    const setting = new FakeSetting(new FakeElement());
    const cleanup = (tab as unknown as {
      configureNumberingScheme(row: FakeSetting, key: "mdToDocAddNumbering"): () => void;
    }).configureNumberingScheme(setting, "mdToDocAddNumbering");
    const dropdown = dropdowns.at(-1)!;

    await vi.waitFor(() => expect(dropdown.disabled).toBe(false));
    expect(dropdown.options.get("orphaned-id")).toBe("Saved scheme unavailable (orphaned-id)");
    expect([...dropdown.options.keys()]).toEqual(["default", "none", "orphaned-id"]);
    expect(save).not.toHaveBeenCalled();
    cleanup();
  });

  it.each(["dismiss", "newer chooser"] as const)("ignores a late location after %s", async (change) => {
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { SettingTab } = await import("../src/settings");
    const root = mkdtempSync(path.join(tmpdir(), "docwen-dismissed-picker-"));
    try {
      const cli = path.join(root, process.platform === "win32" ? "DocWenCLI.exe" : "DocWenCLI");
      writeFileSync(cli, "fixture", { mode: 0o755 });
      hostState.files.add(cli);
      type Choice = { canceled: boolean; filePaths: string[] };
      let complete!: (result: Choice) => void;
      const choice = new Promise<Choice>((resolve) => { complete = resolve; });
      hostState.dialog = { showOpenDialog: vi.fn(() => choice) };
      const plugin = settingsPlugin({ ...DEFAULT_SETTINGS, docwenConnectionMode: "manual" });
      const tab = new SettingTab({} as never, plugin as never);
      tab.display();
      buttons.find((button) => button.label === "Choose program…")!.click!();
      expect(hostState.dialog.showOpenDialog).toHaveBeenCalledOnce();
      if (change === "dismiss") tab.hide();
      else {
        hostState.dialog = { showOpenDialog: vi.fn().mockResolvedValue({ canceled: true, filePaths: [] }) };
        buttons.find((button) => button.label === "Choose DocWen folder…")!.click!();
        expect(hostState.dialog.showOpenDialog).toHaveBeenCalledOnce();
      }
      complete({ canceled: false, filePaths: [cli] });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(plugin.settings.docwenCliPath).toBe("");
      expect(plugin.saveSettings).not.toHaveBeenCalled();
      expect(plugin.resetDocWenRuntime).not.toHaveBeenCalled();
      expect(plugin.runDoctorCheck).not.toHaveBeenCalled();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

function settingsPlugin(
  defaults: Record<string, unknown>,
  saveSettings = vi.fn().mockResolvedValue(undefined),
  compatibility: Record<string, unknown> = {
    status: "compatible",
    currentSchemaVersion: 2,
    storedSchemaVersion: 2,
  },
) {
  let connectionStatus: Record<string, unknown> = { state: "unchecked" };
  return {
    settings: { ...defaults },
    get connectionMode() { return this.settings.docwenConnectionMode; },
    fetchNumberingSchemes: vi.fn().mockResolvedValue([]),
    getSettingsSaveState: vi.fn((): SettingsSaveState => compatibility.status === "incompatible" ? "blocked" : "saved"),
    getSettingsCompatibility: vi.fn(() => compatibility),
    retrySettingsSave: vi.fn().mockResolvedValue(undefined),
    runDoctorCheck: vi.fn().mockResolvedValue(undefined),
    getGuiConnectionStatus: vi.fn(() => ({ state: "unchecked" })),
    openDocWenApplication: vi.fn(async () => undefined),
    getDocWenConnectionStatus: vi.fn(() => connectionStatus),
    resetDocWenRuntime: vi.fn(() => { connectionStatus = { state: "unchecked" }; }),
    checkDocWenConnectionSilently: vi.fn(async () => {
      connectionStatus = {
        state: "connected",
        mode: String(defaults.docwenConnectionMode ?? "automatic"),
        productVersion: "0.10.0",
      };
    }),
    saveSettings,
  };
}
