import { describe, expect, it, vi } from "vitest";
import { openSettingsStorage } from "../src/host/settings-storage";
import { createSettingsSnapshot, normalizeSettings } from "../src/settings-model";

const directory = ".config-test/plugins/docwen-assistant";
const key = "docwen-assistant:before-v2:" + directory;
const legacy = {
  executablePath: "C:\\Sample\\DocWen.exe", cliExecutablePath: "C:\\Sample\\DocWenCLI.exe",
  extractImages: false, enableOcr: true, docToMdCleanNumbering: "remove",
  docToMdAddNumbering: "custom-scheme", mdToDocCleanNumbering: "keep", mdToDocAddNumbering: "none",
  template: { selected: "sample", order: ["custom", "standard"] },
};

function fixture(initial: unknown) {
  const state = { data: structuredClone(initial), present: initial !== null, local: new Map<string, unknown>() };
  const plugin = {
    manifest: { id: "docwen-assistant", dir: directory },
    app: {
      vault: { adapter: { exists: vi.fn(async () => state.present) } },
      loadLocalStorage: vi.fn((id: string) => state.local.get(id) ?? null),
      saveLocalStorage: vi.fn((id: string, value: unknown) => { state.local.set(id, structuredClone(value)); }),
    },
    loadData: vi.fn(async () => state.data),
    saveData: vi.fn(async (value: unknown) => {
      state.data = structuredClone(value);
      state.present = true;
    }),
  };
  const open = () => openSettingsStorage(plugin as never);
  return { plugin, state, open };
}

describe("host settings storage", () => {
  it("does not write during first load or restart and uses v2 for the first user edit", async () => {
    const { state, open, plugin } = fixture(null);
    await open();
    const first = await open();
    expect(plugin.saveData).not.toHaveBeenCalled();
    expect(plugin.app.vault.adapter.exists).toHaveBeenCalledWith(directory + "/data.json");
    const snapshot = createSettingsSnapshot({ ...first.settings, renderDpi: 340 });
    await first.persist(snapshot);
    await (await open()).persist(snapshot);
    expect(state.data).toEqual(snapshot);
    expect(plugin.saveData).toHaveBeenCalledOnce();
    expect(state.local.size).toBe(0);
  });

  it.each(["null", "broken", "unreadable", "future", "different-plugin"])("blocks %s rather than treating it as first use", async (failure) => {
    const { state, open, plugin } = fixture(null);
    state.present = true;
    if (failure === "broken") state.data = { extractImages: 0 };
    if (failure === "unreadable") plugin.loadData.mockRejectedValueOnce(new Error("read failure"));
    if (failure === "future") state.data = { schemaVersion: 10, extension: "new" };
    if (failure === "different-plugin") plugin.manifest.id = "other";
    const session = await open();
    expect(session.compatibility.status).toBe("incompatible");
    await expect(session.persist(createSettingsSnapshot(session.settings))).rejects.toMatchObject({
      code: "settings_schema_incompatible",
    });
    expect(plugin.saveData).not.toHaveBeenCalled();
    expect(state.local.size).toBe(0);
  });

  it.each([legacy, { ...legacy, schemaVersion: 1, tableMergeStrategy: "replicate" }])(
    "preserves original, retired and unknown fields through upgrade, restart and rollback %#", async (original) => {
      const { state, open, plugin } = fixture(original);
      const first = await open();
      expect(state.local.size).toBe(0);
      expect(plugin.saveData).not.toHaveBeenCalled();
      const edited = createSettingsSnapshot({ ...first.settings, language: "ar" });
      await first.persist(edited);
      expect(state.local.get(key)).toEqual(original);
      expect(state.data).toEqual({ ...original, ...edited });
      expect((await open()).settings).toEqual({ ...first.settings, language: "ar" });
      const upgraded = structuredClone(state.data);
      state.data = structuredClone(state.local.get(key));
      const restored = await open();
      expect(restored.settings).toEqual(first.settings);
      expect(state.data).toEqual(original);
      await restored.persist(edited);
      expect(state.data).toEqual(upgraded);
      expect(plugin.app.saveLocalStorage).toHaveBeenCalledOnce();
    },
  );

  it("keeps a sparse v2 document untouched until an edit and preserves unknown extensions", async () => {
    const original = { schemaVersion: 2, docwenConnectionMode: "automatic", ...legacy };
    const { open, plugin, state } = fixture(original);
    const session = await open();
    expect(plugin.saveData).not.toHaveBeenCalled();
    state.data = Object.fromEntries(Object.entries(original).reverse());
    await session.persist(createSettingsSnapshot({ ...session.settings, renderDpi: 600 }));
    expect(state.data).toMatchObject({ ...original, renderDpi: 600 });
    expect(state.local.size).toBe(0);
  });

  it("round-trips every customized release field without creating a backup for a current document", async () => {
    const original = createSettingsSnapshot({
      language: "ar", docwenConnectionMode: "automatic", docwenCliPath: "C:\\Sample\\DocWenCLI.exe",
      extractImages: false, enableOcr: true, ocrLanguage: "chinese_cht", imageMode: "embed",
      imageLinkStyle: "markdown_link", tableMergeStrategy: "marker", ocrPlacement: "main_md",
      renderDpi: 422, headingMergeMode: "never", headingNumberingRenderMode: "word_native",
      docToMdCleanNumbering: "remove", docToMdAddNumbering: "custom-scheme", mdToDocCleanNumbering: "keep",
      mdToDocAddNumbering: "none", proofreadOnConvert: false, proofreadTypo: false, proofreadSymbol: false,
      proofreadPunct: false, proofreadSensitive: false,
    });
    const { open, state } = fixture(original);
    const first = await open();
    const edited = createSettingsSnapshot({ ...first.settings, proofreadPunct: true });
    await first.persist(edited);
    expect(state.data).toEqual({ ...original, proofreadPunct: true });
    expect(createSettingsSnapshot((await open()).settings)).toEqual(edited);
    expect(state.local.size).toBe(0);
  });

  it.each(["full", "lost", "occupied", "changed", "owner"])("stops before writing if recovery is %s", async (failure) => {
    const { state, open, plugin } = fixture(legacy);
    const session = await open();
    if (failure === "full") plugin.app.saveLocalStorage.mockImplementation(() => { throw new Error("full"); });
    if (failure === "lost") plugin.app.saveLocalStorage.mockImplementation(() => undefined);
    if (failure === "occupied") state.local.set(key, { original: true });
    if (failure === "changed") plugin.app.saveLocalStorage.mockImplementation((id, value) => {
      state.local.set(id, value);
      state.data = { schemaVersion: 10 };
    });
    if (failure === "owner") plugin.manifest.dir = "another-directory";
    await expect(session.persist(createSettingsSnapshot(session.settings))).rejects.toThrow();
    expect(plugin.saveData).not.toHaveBeenCalled();
    if (failure === "occupied") expect(state.local.get(key)).toEqual({ original: true });
  });

  it("reuses the original backup after an interruption and does not repeat a committed write", async () => {
    const { state, open, plugin } = fixture(legacy);
    const before = await open();
    const snapshot = createSettingsSnapshot(before.settings);
    plugin.saveData.mockRejectedValueOnce(new Error("interrupted"));
    await expect(before.persist(snapshot)).rejects.toThrow("interrupted");
    expect(state.data).toEqual(legacy);
    expect(state.local.get(key)).toEqual(legacy);
    const after = await open();
    plugin.saveData.mockImplementationOnce(async (next: unknown) => {
      state.data = next;
      throw new Error("late failure");
    });
    await expect(after.persist(snapshot)).rejects.toThrow("late failure");
    await after.persist(snapshot);
    expect(plugin.saveData).toHaveBeenCalledTimes(2);
    expect(plugin.app.saveLocalStorage).toHaveBeenCalledOnce();
  });

  it("rejects a silent no-op, checks the target again on retry and leaves the replacement intact", async () => {
    const { state, open, plugin } = fixture(createSettingsSnapshot(normalizeSettings({})));
    const session = await open();
    const snapshot = createSettingsSnapshot({ ...session.settings, enableOcr: true });
    plugin.saveData.mockImplementationOnce(async () => undefined);
    await expect(session.persist(snapshot)).rejects.toThrow("verified");
    state.data = { schemaVersion: 3 };
    await expect(session.persist(snapshot)).rejects.toThrow("changed");
    expect(state.data).toEqual({ schemaVersion: 3 });
    expect(plugin.saveData).toHaveBeenCalledOnce();
  });
});
