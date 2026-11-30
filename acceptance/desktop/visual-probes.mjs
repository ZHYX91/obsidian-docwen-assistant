import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function captureSurface(target, directory, name) {
  await mkdir(directory, { recursive: true });
  const { data } = await target.call("Page.captureScreenshot", { format: "png" });
  const { nodes } = await target.call("Accessibility.getFullAXTree");
  await writeFile(path.join(directory, name + ".png"), Buffer.from(data, "base64"));
  await writeFile(path.join(directory, name + ".json"), JSON.stringify(nodes.filter(n => !n.ignored).map(n => ({
    role: n.role?.value, label: n.name?.value, properties: n.properties,
  }))));
}

export async function captureNarrowDarkSettings(session, ids, directory) {
  const { windowId, bounds } = await session.call("Browser.getWindowForTarget");
  const before = await session.evaluate('({theme: app.vault.getConfig("theme"), size: app.vault.getConfig("baseFontSize")})');
  const results = [];
  async function show(id) {
    const tab = app.setting.openTabById(id);
    const selects = () => [...tab.containerEl.querySelectorAll("select")];
    const language = selects().find(select => [...select.options].some(option => option.value === "ar"));
    const original = language?.value;
    const change = (select, value) => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    if (language) change(language, "ar");
    await new Promise(resolve => setTimeout(resolve, 300));
    const surface = app.setting.activeTab.containerEl;
    const result = {
      id, dark: document.body.classList.contains("theme-dark"),
      width: surface.clientWidth, scrollWidth: surface.scrollWidth,
      language: surface.querySelector("[lang]")?.lang ?? null,
      arabicSelected: !!language, original,
    };
    return result;
  }
  try {
    await session.call("Browser.setWindowBounds", { windowId, bounds: { width: 800, height: 800 } });
    await session.evaluate('app.changeTheme("obsidian"); app.vault.setConfig("baseFontSize", 18); app.setting.open()');
    for (const id of ids) {
      const result = await session.evaluate("(" + show.toString() + ")(" + JSON.stringify(id) + ")");
      assert.ok(result.dark && result.width > 0, "Missing visible dark settings for " + id);
      results.push(result);
      await captureSurface(session, directory, "dark-narrow-" + id);
      if (result.arabicSelected) {
        await session.evaluate(`(() => {
          const select = [...app.setting.activeTab.containerEl.querySelectorAll("select")].find(s => [...s.options].some(o => o.value === "ar"));
          if (!select) throw new Error("Could not restore fixture language");
          select.value = ${JSON.stringify(result.original)};
          select.dispatchEvent(new Event("change", {bubbles:true}));
        })()`);
      }
    }
  } finally {
    await session.evaluate(`app.setting.close(); app.changeTheme(${JSON.stringify(before.theme ?? "moonstone")}); app.vault.setConfig("baseFontSize", ${JSON.stringify(before.size ?? 16)})`);
    await session.call("Browser.setWindowBounds", { windowId, bounds: { width: bounds.width, height: bounds.height } });
  }
  await writeFile(path.join(directory, "narrow-settings-measurements.json"), JSON.stringify(results, null, 2));
  return results;
}
