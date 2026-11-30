import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function captureSurface(target, directory, name) {
  await mkdir(directory, { recursive: true });
  const { data } = await target.call("Page.captureScreenshot", { format: "png" });
  const { nodes } = await target.call("Accessibility.getFullAXTree");
  if (name.startsWith("settings-") || name.startsWith("dark-narrow-")) {
    assert.ok(nodes.some(n => !n.ignored && n.role?.value === "combobox"), "Captured window lacks plugin settings controls: " + name);
  }
  await writeFile(path.join(directory, name + ".png"), Buffer.from(data, "base64"));
  await writeFile(path.join(directory, name + ".json"), JSON.stringify(nodes.filter(n => !n.ignored).map(n => ({
    role: n.role?.value, label: n.name?.value, properties: n.properties,
  }))));
}

export async function captureNarrowDarkSettings(session, ids, directory, connect) {
  const before = await session.evaluate('({theme: app.vault.getConfig("theme"), size: app.vault.getConfig("baseFontSize")})');
  const results = [];
  async function show(id) {
    const tab = app.setting.openTabById(id);
    const owner = tab.containerEl.ownerDocument.defaultView;
    const selects = () => [...tab.containerEl.querySelectorAll("select")];
    const language = selects().find(select => [...select.options].some(option => option.value === "ar"));
    const original = language?.value;
    const change = (select, value) => {
      select.value = value;
      select.dispatchEvent(new owner.Event("change", { bubbles: true }));
    };
    if (language) {
      change(language, "ar");
      const arabicVisible = () => {
        const surface = app.setting.activeTab.containerEl;
        const lang = surface.lang || surface.querySelector("[lang]")?.lang;
        const navigation = surface.querySelector('[role="tablist"]') ?? surface;
        return lang === "ar" && owner.getComputedStyle(navigation).direction === "rtl";
      };
      for (let attempt = 0; attempt < 150 && !arabicVisible(); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      if (!arabicVisible()) throw new Error("Arabic settings did not finish rendering for " + id);
    }
    // Clear notifications from the preceding export and paste through their own
    // dismiss controls, so their overlays do not conceal the settings capture.
    for (const notice of owner.document.querySelectorAll(".notice")) {
      (notice.querySelector(".docwen-notice-actions button:last-child") ?? notice).click();
    }
    for (let i = 0; i < 60 && [...owner.document.querySelectorAll(".notice")].some(n => n.getBoundingClientRect().width > 0); i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await new Promise(resolve => owner.requestAnimationFrame(() => owner.requestAnimationFrame(resolve)));
    const surface = app.setting.activeTab.containerEl;
    const result = {
      id, dark: owner.document.body.classList.contains("theme-dark"),
      width: surface.clientWidth, scrollWidth: surface.scrollWidth,
      language: surface.lang || surface.querySelector("[lang]")?.lang || null,
      direction: owner.getComputedStyle(surface.querySelector('[role="tablist"]') ?? surface).direction,
      arabicSelected: !!language, original,
    };
    return result;
  }
  try {
    await session.evaluate('app.changeTheme("obsidian"); app.vault.setConfig("baseFontSize", 18); app.setting.open()');
    for (const id of ids) {
      const stamp = JSON.stringify("candidate-settings-" + id);
      await session.evaluate(`app.setting.openTabById(${JSON.stringify(id)}).containerEl.ownerDocument.documentElement.dataset.captureOwner = ${stamp}`);
      let owner = null;
      const matches = "document.documentElement.dataset.captureOwner === " + stamp;
      if (await session.evaluate(matches)) owner = session;
      else {
        const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
        for (const page of pages.filter(p => p.type === "page" && p.webSocketDebuggerUrl)) {
          const candidate = await connect(page.webSocketDebuggerUrl);
          if (await candidate.evaluate(matches)) { owner = candidate; break; }
          candidate.close();
        }
      }
      assert.ok(owner, "Could not find settings window for " + id);
      let result;
      try {
        await owner.call("Emulation.setDeviceMetricsOverride", {width: 800, height: 800, deviceScaleFactor: 1, mobile: false});
        result = await session.evaluate("(" + show.toString() + ")(" + JSON.stringify(id) + ")");
        assert.ok(result.dark && result.width > 0, "Missing visible dark settings for " + id);
        results.push(result);
        await captureSurface(owner, directory, "dark-narrow-" + id);
      } finally {
        await owner.call("Emulation.clearDeviceMetricsOverride");
        if (owner !== session) owner.close();
      }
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
  }
  await writeFile(path.join(directory, "narrow-settings-measurements.json"), JSON.stringify(results, null, 2));
  return results;
}
