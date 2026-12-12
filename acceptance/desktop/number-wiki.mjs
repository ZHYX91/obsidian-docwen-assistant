/** Render authored WikiLinks in the real host before testing optional numbering. */
export async function runNumberWikiHostProbes(app, { screenshot, paint, closeSettings }) {
  const checks = [];
  const observations = [];
  const transitions = [];
  const started = performance.now();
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
  let settingsTab = null;
  const snapshot = async stage => {
    const view = leaf.view;
    const container = view?.containerEl;
    const preview = container?.querySelector(".markdown-preview-view");
    const settings = settingsTab?.containerEl;
    const doc = settings?.ownerDocument;
    const bounds = element => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const observation = { stage, elapsedMs: Math.round(performance.now() - started), mode: view?.getMode?.(), file: view?.file?.path,
      activeFile: app.workspace.getActiveFile()?.path,
      metadata: app.metadataCache.getFileCache(file),
      setting: app.plugins.plugins["number-suite"]?.settings.enhanceNativeWikiHeadingLinks,
      saveStatus: app.plugins.plugins["number-suite"]?.settingsSaveStatus?.(),
      preview: { connected: preview?.isConnected, bounds: bounds(preview),
        sectionCount: preview?.querySelectorAll(".markdown-preview-section").length,
        headingCount: preview?.querySelectorAll("h1").length,
        headings: [...(preview?.querySelectorAll("h1") ?? [])].map(heading => heading.outerHTML),
        links: [...(container?.querySelectorAll("a.internal-link") ?? [])].map(link => ({ text: link.textContent,
          href: link.getAttribute("href"), dataHref: link.getAttribute("data-href"), classes: link.className })),
        sections: [...(preview?.querySelectorAll(".markdown-preview-section > div") ?? [])]
          .map(section => ({ classes: section.className, data: { ...section.dataset } })),
        html: preview?.innerHTML.slice(0, 32000) ?? null },
      settings: { connected: settings?.isConnected, bounds: bounds(settings),
        hasOwnerWindow: Boolean(doc?.defaultView), ownerClosed: doc?.defaultView?.closed ?? null, ownerFocused: doc?.hasFocus(),
        ownerTitle: doc?.title, ownerIsMain: doc === document,
        activeWindowIsOwner: window.activeWindow === doc?.defaultView,
        activeWindowClosed: window.activeWindow?.closed } };
    try { observation.source = await app.vault.read(file); }
    catch (error) { observation.sourceReadError = String(error); }
    transitions.push(observation);
  };
  const setEnhancement = async enabled => {
    app.setting.open();
    const tab = app.setting.openTabById("number-suite");
    settingsTab = tab;
    await snapshot("settings-open-" + enabled);
    const liveContainer = () => {
      // Obsidian initially creates settings in a detached HTMLDocument. Read the
      // current element and owner on every poll; the host may adopt or replace it.
      const element = tab?.containerEl;
      const owner = element?.ownerDocument.defaultView;
      return element?.isConnected && owner && !owner.closed
        && element.getBoundingClientRect().width > 0 && element.textContent.trim() ? element : null;
    };
    const visible = element => element?.isConnected && element.ownerDocument.defaultView
      && !element.ownerDocument.defaultView.closed && element.getBoundingClientRect().width > 0;
    const currentRow = () => [...(liveContainer()?.querySelectorAll(".setting-item") ?? [])].find(item =>
      item.querySelector(".setting-item-name")?.textContent === "Enhance ordinary same-note Wiki heading links");
    const currentDocument = () => liveContainer()?.ownerDocument;
    await paint(await until(currentDocument, "visible Number settings in their owner window"));
    const references = await until(() => {
      const element = liveContainer()?.querySelector("#number-suite-settings-tab-references");
      return visible(element) && element.ownerDocument === currentDocument() ? element : null;
    },
      "Number references settings tab");
    references.click();
    await until(() => visible(currentRow()),
      "visible Number ordinary Wiki enhancement control");
    await paint(await until(currentDocument, "Number control owner window"));
    await snapshot("before-toggle-" + enabled);
    const control = await until(() => {
      const row = currentRow();
      const input = row?.querySelector('input[type="checkbox"]');
      const element = visible(input) ? input : row?.querySelector(".checkbox-container");
      return visible(element) && element.ownerDocument === currentDocument() ? element : null;
    }, "live Number Wiki enhancement toggle");
    if (app.plugins.plugins["number-suite"].settings.enhanceNativeWikiHeadingLinks !== enabled) control.click();
    await until(() => app.plugins.plugins["number-suite"].settings.enhanceNativeWikiHeadingLinks === enabled,
      "selected Number ordinary Wiki enhancement setting");
    await snapshot("after-toggle-" + enabled);
    await closeSettings();
    await paint(document);
    await snapshot("after-close-" + enabled);
  };
  const path = "Number escaped Wiki acceptance.md";
  check(app.vault.getAbstractFileByPath(path) === null, "Refusing to overwrite " + path);
  const source = "---\nnumber-suite:\n  - heading.scheme=hierarchical\n  - heading.virtual=true\n---\n# Heading\n\n"
    + "\\![[#Heading|chapter]]\n\n\\@[[#Heading|chapter]]\n";
  const file = await app.vault.create(path, source);
  const leaf = app.workspace.getLeaf(true);
  const links = () => [...leaf.view.containerEl.querySelectorAll('a.internal-link[data-href="#Heading"]')];
  const observe = async (stage, expected) => {
    let anchors;
    try {
      anchors = await until(() => {
        const found = links();
        return found.length === 2 && found.every(link => link.textContent === expected) ? found : null;
      }, "Number Wiki labels " + stage);
    } catch (error) {
      try { await snapshot("timeout-" + stage); }
      catch (diagnostic) { transitions.push({ stage: "timeout-snapshot-error", error: String(diagnostic) }); }
      throw error;
    }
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
  let probeError = null;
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
    probeError = error;
    try { await snapshot("failure-before-recovery"); }
    catch (diagnostic) { transitions.push({ stage: "failure-snapshot-error", error: String(diagnostic) }); }
    try { await screenshot("number-wiki-before-recovery"); }
    catch (diagnostic) { transitions.push({ stage: "failure-screenshot-error", error: String(diagnostic) }); }
    error.hostProbeResult = { checks, observations, transitions };
    throw error;
  } finally {
    try {
      if (!app.plugins.plugins["number-suite"]) await app.plugins.enablePlugin("number-suite");
      await setEnhancement(originalSetting);
    } catch (error) {
      transitions.push({ stage: "restore-setting-error", error: String(error) });
      if (!probeError) {
        error.hostProbeResult = { checks, observations, transitions };
        throw error;
      }
    }
  }
  return { checks, observations, transitions };
}
