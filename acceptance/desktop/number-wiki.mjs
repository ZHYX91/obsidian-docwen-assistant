/** Render authored WikiLinks in the real host before testing optional numbering. */
export async function runNumberWikiHostProbes(app, { screenshot, paint, closeSettings }) {
  const checks = [];
  const observations = [];
  const check = (value, message) => { if (!value) throw new Error(message); };
  const until = async (read, label) => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => window.setTimeout(resolve, 100));
    }
    throw new Error("Timed out waiting for " + label);
  };
  const originalSetting = app.plugins.plugins["number-suite"].settings.enhanceNativeWikiHeadingLinks;
  const setEnhancement = async enabled => {
    app.setting.open();
    const tab = app.setting.openTabById("number-suite");
    const references = await until(() => tab.containerEl.querySelector("#number-suite-settings-tab-references"),
      "Number references settings tab");
    references.click();
    const row = await until(() => [...tab.containerEl.querySelectorAll(".setting-item")].find(item =>
      item.querySelector(".setting-item-name")?.textContent === "Enhance ordinary same-note Wiki heading links"),
    "Number ordinary Wiki enhancement control");
    const control = row.querySelector('input[type="checkbox"]') ?? row.querySelector(".checkbox-container");
    check(control, "Number Wiki enhancement toggle missing");
    if (app.plugins.plugins["number-suite"].settings.enhanceNativeWikiHeadingLinks !== enabled) control.click();
    await until(() => app.plugins.plugins["number-suite"].settings.enhanceNativeWikiHeadingLinks === enabled,
      "saved Number ordinary Wiki enhancement setting");
    await closeSettings();
    await paint(document);
  };
  const path = "Number escaped Wiki acceptance.md";
  check(app.vault.getAbstractFileByPath(path) === null, "Refusing to overwrite " + path);
  const source = "---\nnumber-suite:\n  - heading.scheme=hierarchical\n  - heading.virtual=true\n---\n# Heading\n\n"
    + "\\![[#Heading|chapter]]\n\n\\@[[#Heading|chapter]]\n";
  const file = await app.vault.create(path, source);
  const leaf = app.workspace.getLeaf(true);
  const links = () => [...leaf.view.containerEl.querySelectorAll('a.internal-link[data-href="#Heading"]')];
  const observe = async (stage, expected) => {
    const anchors = await until(() => {
      const found = links();
      return found.length === 2 && found.every(link => link.textContent === expected) ? found : null;
    }, "Number Wiki labels " + stage);
    check(anchors.every(link => !link.closest(".internal-embed")), "Escaped punctuation became an embed");
    check(anchors.map(link => link.parentElement.textContent.trim()).join("|") === "!" + expected + "|@" + expected,
      "Number altered the authored punctuation or native alias");
    if (observations.length) check(anchors.every((link, index) => link.getAttribute("href") === observations[0].links[index].href),
      "Number changed an authored Wiki link target");
    observations.push({ stage, links: anchors.map(link => ({ text: link.textContent,
      href: link.getAttribute("href"), dataHref: link.getAttribute("data-href"),
      badge: link.querySelector(".number-suite-native-wiki-number")?.textContent ?? null })) });
    await screenshot("number-escaped-wiki-" + stage);
  };
  try {
    await setEnhancement(false);
    await leaf.openFile(file, { active: true, state: { mode: "preview" } });
    await observe("native", "chapter");
    const metadata = await until(() => app.metadataCache.getFileCache(file)?.links?.filter(link =>
      link.original === "[[#Heading|chapter]]").length === 2 && app.metadataCache.getFileCache(file),
    "two real host ordinary Wiki metadata references");
    check(!metadata.embeds?.length, "The host cache classified escaped punctuation as an embed");
    checks.push("Number: authored escaped ! and @ both render as ordinary same-note Wiki anchors with the original aliases and real host metadata");
    await setEnhancement(true);
    await observe("numbered", "1 chapter");
    check(links().every(link => link.querySelector(".number-suite-native-wiki-number")?.textContent === "1 "),
      "Number failed to attach inert native Wiki badges");
    checks.push("Number: the public ordinary Wiki toggle adds target heading numbers to escaped ! and @ links without changing their native targets or aliases");
    await app.plugins.disablePlugin("number-suite");
    await observe("unloaded", "chapter");
    check(links().every(link => !link.querySelector(".number-suite-native-wiki-number")),
      "Number unload left native Wiki badge elements behind");
    await app.plugins.enablePlugin("number-suite");
    await until(() => app.plugins.plugins["number-suite"], "Number plugin reload");
    await setEnhancement(false);
    await leaf.setViewState({ type: "markdown", state: { file: path, mode: "source" }, active: true });
    check(leaf.view.editor.getValue() === source, "Number native Wiki enhancement changed the original editor source");
    await leaf.setViewState({ type: "markdown", state: { file: path, mode: "preview" }, active: true });
    await observe("disabled", "chapter");
    check(await app.vault.read(file) === source, "Number native Wiki enhancement changed the original file");
    checks.push("Number: unload and the public off setting remove Wiki badges, restore native aliases and preserve the exact original Markdown");
  } catch (error) {
    error.hostProbeResult = { checks, observations };
    throw error;
  } finally {
    if (!app.plugins.plugins["number-suite"]) await app.plugins.enablePlugin("number-suite");
    await setEnhancement(originalSetting);
  }
  return { checks, observations };
}
