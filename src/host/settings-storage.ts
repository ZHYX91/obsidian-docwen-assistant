import { isDeepStrictEqual } from "node:util";
import type { Plugin } from "obsidian";
import {
  CURRENT_SETTINGS_SCHEMA_VERSION,
  loadSettingsData,
  SettingsSchemaIncompatibleError,
  type PersistedPluginSettings,
} from "../settings-model";

/** Called inside the per-App queue. Only the host reads or writes data.json. */
export async function openSettingsStorage(plugin: Pick<Plugin, "app" | "manifest" | "loadData" | "saveData">) {
  const { app, manifest } = plugin;
  const { vault } = app;
  const directory = manifest.dir;
  const assertOwner = () => {
    if (plugin.app !== app || app.vault !== vault || plugin.manifest.dir !== directory
      || plugin.manifest.id !== "docwen-assistant") {
      throw new Error("The settings owner changed. Reload the plugin.");
    }
  };
  const read = async (): Promise<unknown> => {
    assertOwner();
    const value: unknown = await plugin.loadData();
    // A literal null in an existing file must not authorize first-run writes.
    if (value === null && (!directory || await app.vault.adapter.exists(directory + "/data.json"))) {
      throw new Error("Cannot verify an empty settings file. Preserve data.json and restore a valid copy.");
    }
    assertOwner();
    return structuredClone(value);
  };

  // A read/parse failure is never a first installation. Keep controls
  // read-only until the owner repairs storage and reloads the plugin.
  const original = await read().catch(() => undefined);
  const { settings, compatibility } = loadSettingsData(original);
  let baseline = original;
  let unverified: PersistedPluginSettings | undefined;
  let needsRecoveryCopy = original !== null && compatibility.status === "compatible"
    && (compatibility.storedSchemaVersion < CURRENT_SETTINGS_SCHEMA_VERSION
      || (original as Record<string, unknown>).tableMergeStrategy === "replicate");

  async function persist(snapshot: PersistedPluginSettings): Promise<void> {
    if (compatibility.status === "incompatible") throw new SettingsSchemaIncompatibleError(compatibility);
    const current = await read();
    // The host may have committed the previous write even if its promise
    // rejected or the verification read was interrupted.
    if (unverified && isDeepStrictEqual(current, unverified)) {
      baseline = unverified;
      needsRecoveryCopy = false;
      unverified = undefined;
    }
    if (!isDeepStrictEqual(current, baseline)) throw new Error("Settings changed outside this session.");
    // Unknown extensions and retired fields belong to the original document,
    // never to runtime controls. Only replace current, validated preferences.
    const next = Object.assign(structuredClone(baseline ?? {}), snapshot);
    const checked = loadSettingsData(next);
    if (checked.compatibility.status === "incompatible") throw new SettingsSchemaIncompatibleError(checked.compatibility);
    if (isDeepStrictEqual(next, baseline)) return;
    if (needsRecoveryCopy) {
      if (!directory) throw new Error("Cannot identify the settings recovery scope.");
      // Vault-local, never synchronized through plugin data or exported. Never
      // replace a different recovery point after a rollback or interrupted save.
      const key = "docwen-assistant:before-v2:" + directory;
      const before: unknown = app.loadLocalStorage(key);
      if (before === null) app.saveLocalStorage(key, structuredClone(original));
      if (!isDeepStrictEqual(await read(), baseline)) throw new Error("Settings changed during migration.");
      if (!isDeepStrictEqual(structuredClone(app.loadLocalStorage(key)), original)) {
        throw new Error("Cannot confirm the original settings recovery copy.");
      }
    }
    assertOwner();
    unverified = next;
    await plugin.saveData(structuredClone(next));
    if (!isDeepStrictEqual(await read(), next)) throw new Error("Settings save could not be verified.");
    unverified = undefined;
    baseline = next;
    needsRecoveryCopy = false;
  }
  return { settings, compatibility, persist };
}
