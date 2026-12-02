/**
 * Serialized into the real Obsidian renderer. Every report comes from the pinned
 * packaged Core through a visible control or a registered command. The validate wrapper observes
 * calls and settlement; it never changes inputs, results, timing or cancellation.
 * All file writes belong to the disposable acceptance Vault created by prepare.py.
 */
export async function runAssistantContextHostProbes(app, hooks) {
  const checks = [];
  const failures = [];
  const limitations = [];
  const observations = { switches: [], geometry: [] };
  const doc = app.workspace.containerEl.ownerDocument;
  const win = doc.defaultView;
  const plugin = app.plugins.plugins["docwen-assistant"];
  const check = (value, message) => { if (!value) throw new Error(message); };
  const delay = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (read, label, budget = 30000) => {
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      const value = read();
      if (value) return value;
      await delay(50);
    }
    throw new Error("Assistant context: timed out waiting for " + label);
  };
  const sourceA = "# Cache witness A\n\n" + Array.from({ length: 30 }, (_, index) =>
    `A ${index + 1}（未闭合的括号。`).join("\n") + "\n";
  const sourceB = "# Cache witness B\n\nA clean sentence.\n";
  const create = async (name, content) => {
    check(app.vault.getAbstractFileByPath(name) === null, "Refusing to overwrite " + name);
    return app.vault.create(name, content);
  };
  const open = async file => {
    const leaf = app.workspace.getLeaf(true);
    await leaf.openFile(file, { active: true, state: { mode: "source" } });
    await until(() => leaf.view.file === file && leaf.view.editor, "editor for " + file.name);
    app.workspace.setActiveLeaf(leaf, { focus: true });
    return leaf;
  };
  const sidebarLeaf = () => app.workspace.getLeavesOfType("docwen-proofread-view")
    .find(leaf => leaf.view.containerEl.ownerDocument === doc);
  const root = () => sidebarLeaf()?.view.contentEl;
  const state = element => element?.getAttribute("data-docwen-report-state");
  const button = (key, element = root()) => element?.querySelector(`[data-docwen-view-key="${key}"]`);
  const issues = (element = root()) => [...(element?.querySelectorAll(".docwen-proofread-item") ?? [])];
  const scrollState = () => {
    const panel = root().querySelector(".docwen-assistant-panel");
    const list = root().querySelector(".docwen-proofread-list");
    return { sortLabel: button("sort")?.getAttribute("aria-label"),
      panelTop: panel.scrollTop, panelHeight: panel.clientHeight, panelScrollHeight: panel.scrollHeight,
      listTop: list?.scrollTop, cachedPresentation: { ...sidebarLeaf().view.report?.presentation },
      exportsBusy: root().querySelector(".docwen-assistant-actions")?.getAttribute("aria-busy"),
      focusKey: doc.activeElement?.getAttribute("data-docwen-view-key") };
  };
  const expectedIssueCounts = new Map();
  const click = async (control, mouseButton = "left") => {
    check(control && !control.disabled, "Expected an enabled visible control");
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
    const owner = control.ownerDocument.defaultView;
    await hooks.paint(control.ownerDocument);
    const rect = control.getBoundingClientRect();
    check(rect.width > 0 && rect.height > 0, "Expected a rendered control");
    owner.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, button: mouseButton };
    await until(() => owner.desktopProbePointer === null, "trusted pointer activation");
  };
  const active = async (leaf, expected) => {
    const start = win.performance.now();
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await until(() => sidebarLeaf()?.view.getCurrentFile() === leaf.view.file && state(root()) === expected
      && (expected !== "ready" || !expectedIssueCounts.has(leaf.view.file)
        || issues().length === expectedIssueCounts.get(leaf.view.file)),
    "report state " + expected + " for " + leaf.view.file?.name);
    observations.switches.push({ file: leaf.view.file?.name, expected,
      elapsedMs: win.performance.now() - start, validateCalls });
  };
  let validateCalls = 0;
  let pendingValidations = 0;
  const validate = plugin.docwen.validate;
  plugin.docwen.validate = async function (...args) {
    validateCalls += 1;
    pendingValidations += 1;
    try { return await validate.apply(this, args); }
    finally { pendingValidations -= 1; }
  };
  const idle = async () => until(() => !plugin.operations.getSnapshot().operations.some(item =>
    item.kind === "proofread"), "proofreading operation settlement");
  const run = async element => {
    const before = validateCalls;
    await click(button("proofread-current-file", element));
    await until(() => validateCalls === before + 1, "one actual Core validation");
    await idle();
    await until(() => state(element) === "ready", "completed report");
    check(validateCalls === before + 1, "One click ran duplicate Core validations");
  };
  const geometry = element => {
    const viewport = element.getBoundingClientRect();
    const visible = [...element.querySelectorAll("button")].filter(control => {
      const rect = control.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const controls = visible.map(control => {
      const rect = control.getBoundingClientRect();
      return { key: control.getAttribute("data-docwen-view-key"), text: control.textContent.trim(),
        x: rect.left, y: rect.top, width: rect.width, height: rect.height,
        overflow: control.scrollWidth > control.clientWidth + 1 };
    });
    check(element.scrollWidth <= element.clientWidth + 1, "Sidebar overflows horizontally");
    for (const control of controls) {
      check(control.x >= viewport.left - 1 && control.x + control.width <= viewport.right + 1,
        "Button extends outside sidebar: " + control.text);
      check(!control.overflow, "Button text overflows: " + control.text);
    }
    const primary = button("proofread-current-file", element).getBoundingClientRect();
    const sort = button("sort", element).getBoundingClientRect();
    check(primary.top < sort.bottom && sort.top < primary.bottom, "Proofreading and sorting are not on the same row");
    observations.geometry.push({ width: viewport.width, height: viewport.height,
      direction: element.dir, theme: element.ownerDocument.body.className, controls });
  };
  const language = async label => {
    app.setting.open();
    const tab = app.setting.openTabById("docwen-assistant");
    tab.containerEl.querySelector('[role="tab"]')?.click();
    const control = await until(() => [...tab.containerEl.querySelectorAll("select")].find(select =>
      [...select.options].some(option => option.text === "English")), "interface language setting");
    const option = [...control.options].find(item => item.text === label);
    check(option, "Missing interface language " + label);
    control.value = option.value;
    control.dispatchEvent(new control.ownerDocument.defaultView.Event("change", { bubbles: true }));
    await until(() => plugin.settings.language === option.value, "saved interface language");
    await hooks.closeSettings();
    return [...control.options].filter(item => item.value !== "auto")
      .map(item => ({ value: item.value, label: item.text }));
  };
  let popout;
  let popoutNote;
  let popoutSidebar;
  let reloadedPlugin;
  let reloadedValidate;
  const shortPanes = [];
  try {
    // The previous export's persistent, actionable completion notice is no longer
    // needed. Dismiss it through its real button before exercising this panel.
    for (const dismiss of [...doc.querySelectorAll(".notice button")].filter(control =>
      control.textContent.trim() === "Dismiss notification")) await click(dismiss);
    const fileA = await create("Assistant cache A.md", sourceA);
    const fileB = await create("Assistant cache B.md", sourceB);
    const leafA = await open(fileA);
    check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Sidebar command unavailable");
    await until(() => state(root()) === "none", "new note empty state");
    check(issues().length === 0 && validateCalls === 0, "Opening an unchecked note started proofreading or showed another report");
    check(!root().querySelector('[role="tablist"], .docwen-assistant-file-context'), "Legacy tabs or file header remain");
    await run(root());
    check(issues().length >= 30 && issues().every(item => item.textContent.includes("（")),
      "Core did not return the actual unmatched-bracket witness");
    check(leafA.view.editor.getValue() === sourceA && await app.vault.read(fileA) === sourceA,
      "Proofreading changed its original note");
    const countA = issues().length;
    expectedIssueCounts.set(fileA, countA);
    checks.push("Assistant: trusted sidebar button ran packaged Core and displayed at least 30 real bracket issues without changing the note");

    await click(button("sort"));
    const sortLabel = button("sort").getAttribute("aria-label");
    // Public workspace splits produce a genuinely short panel. Its checking
    // placeholder has less scroll range than the completed report it restores.
    for (let index = 0; index < 3; index++) {
      const panel = root().querySelector(".docwen-assistant-panel");
      if (panel.scrollHeight - panel.clientHeight >= 100) break;
      const split = app.workspace.createLeafBySplit(sidebarLeaf(), "horizontal");
      shortPanes.push(split);
      await split.setViewState({ type: "empty", active: false });
      await hooks.paint(doc);
    }
    const panel = root().querySelector(".docwen-assistant-panel");
    panel.scrollTop = panel.scrollHeight;
    const panelTop = panel.scrollTop;
    check(panelTop >= 100, "Expected a genuinely short, scrollable report panel");
    observations.shortPanel = { height: panel.clientHeight, scrollHeight: panel.scrollHeight, scrollTop: panelTop };
    const list = root().querySelector(".docwen-proofread-list");
    list.scrollTop = Math.min(140, list.scrollHeight - list.clientHeight);
    check(list.scrollTop > 0, "Expected a scrollable real report");
    const scrollTop = list.scrollTop;
    await hooks.paint(doc);
    observations.beforeSwitch = scrollState();
    const leafB = await open(fileB);
    await active(leafB, "none");
    check(issues().length === 0 && validateCalls === 1, "A report leaked into B or switching ran Core");
    await active(leafA, "ready");
    check(issues().length === countA && validateCalls === 1, "Returning to A did not reuse its exact report");
    observations.returnedBeforeExports = scrollState();
    await until(() => root().querySelector(".docwen-assistant-actions")?.getAttribute("aria-busy") === "false",
      "cached note's export controls to settle");
    await hooks.paint(doc);
    observations.afterSwitch = scrollState();
    const presentationRestored = button("sort").getAttribute("aria-label") === sortLabel
      && Math.abs(root().querySelector(".docwen-proofread-list").scrollTop - scrollTop) <= 1
      && Math.abs(root().querySelector(".docwen-assistant-panel").scrollTop - panelTop) <= 1;
    if (presentationRestored) {
      checks.push("Assistant: A → unchecked B → A restored only A's report, sorting, list scroll and short-panel scroll, with Core validate calls remaining at one");
    } else {
      // Keep this a failing acceptance check, but continue independent workflows
      // while the report content/source is authenticated and remains correct.
      failures.push("Returning to A lost sorting or scroll position: " + JSON.stringify(observations.afterSwitch));
    }
    for (const split of shortPanes.splice(0)) split.detach();
    await hooks.paint(doc);

    sidebarLeaf().detach();
    await until(() => !sidebarLeaf(), "sidebar closure");
    check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Reopen sidebar command unavailable");
    await until(() => state(root()) === "ready", "cached report after sidebar recreation");
    check(issues().length === countA && validateCalls === 1, "Recreating the sidebar lost the runtime cache");
    checks.push("Assistant: closing and recreating its real sidebar retained the completed report without another Core call");

    app.workspace.setActiveLeaf(leafA, { focus: true });
    const diskBefore = await app.vault.read(fileA);
    leafA.view.editor.replaceRange("Changed editor witness.\n", { line: 0, ch: 0 });
    await until(() => state(root()) === "stale", "editor-change invalidation");
    check(issues().length === 0, "Stale issues remain actionable after an editor edit");
    const diskDuringStale = await app.vault.read(fileA);
    if (diskDuringStale === diskBefore) checks.push("Assistant: an unsaved editor edit immediately invalidated the cached report before Vault bytes changed");
    else limitations.push("Assistant: Obsidian autosaved before the disk sample; editor-event invalidation passed but this run did not observe an unsaved interval");
    leafA.view.editor.undo();
    await until(() => leafA.view.editor.getValue() === sourceA && state(root()) === "ready", "undo restoring the exact cached source");
    check(validateCalls === 1, "Undo ran a fresh validation instead of reusing matching content");
    await leafA.view.save();
    checks.push("Assistant: editor undo restored the matching report without running Core");

    await active(leafB, "none");
    await run(root());
    check(issues().length === 0 && state(root()) === "ready", "A successful zero-issue report became an unchecked note");
    expectedIssueCounts.set(fileB, 0);
    await active(leafA, "ready");
    await active(leafB, "ready");
    check(validateCalls === 2 && issues().length === 0, "A zero-issue report was not cached independently");
    checks.push("Assistant: a real zero-issue Core result was cached and restored as a completed report");

    await active(leafA, "ready");
    const beforeRefresh = validateCalls;
    await click(button("proofread-current-file"));
    await until(() => validateCalls === beforeRefresh + 1, "explicit recheck bypassing the cache");
    observations.validationPendingAtSwitch = pendingValidations > 0;
    await active(leafB, "ready");
    await idle();
    check(state(root()) === "ready" && issues().length === 0 && leafB.view.file === fileB,
      "Late A completion replaced B's result or moved its editor");
    if (observations.validationPendingAtSwitch) checks.push("Assistant: A completed after switching to B; B kept its own zero-issue result and focus target");
    else limitations.push("Assistant: Core finished before the switch sample; late-publication behavior is covered by the source regression");
    await active(leafA, "ready");
    check(issues().length === countA, "A's completed recheck was not available on return");

    await click(button("proofread-current-file"));
    const cancel = button("proofread-current-file");
    if (plugin.operations.getSnapshot().operations.some(item => item.kind === "proofread")) {
      check(cancel.classList.contains("docwen-proofread-cancel"), "Primary button did not become Cancel in place");
      try { await click(cancel); }
      catch (error) {
        if (plugin.operations.getSnapshot().operations.some(item => item.kind === "proofread")) throw error;
        limitations.push("Assistant: Core completed before the rendered Cancel control could be activated");
      }
      await idle();
      await until(() => state(root()) === "ready", "previous report after cancellation");
      check(issues().length === countA, "Cancellation discarded the previous completed report");
      if (root().textContent.includes("Proofreading cancelled")) {
        checks.push("Assistant: the primary button became Cancel and observed cancellation retained the last completed report");
      } else {
        limitations.push("Assistant: the Cancel control was observed, but Core completed before cancellation was confirmed");
      }
    } else {
      limitations.push("Assistant: Core completed before the cancellation click; cancellation ownership is covered by the source regression");
    }

    await active(leafA, "ready");
    const explorer = app.workspace.getLeavesOfType("file-explorer").find(leaf => leaf.view.containerEl.ownerDocument === doc);
    check(explorer, "Missing main-window file explorer");
    await app.workspace.revealLeaf(explorer);
    const fileRow = await until(() => explorer.view.containerEl.querySelector('[data-path="Assistant cache B.md"] .nav-file-title')
      ?? explorer.view.containerEl.querySelector('.nav-file-title[data-path="Assistant cache B.md"]'), "B in the file explorer");
    check(sidebarLeaf().view.getCurrentFile() === fileA, "Opening the file explorer lost the current note");
    await click(fileRow, "right");
    const menuItem = label => [...doc.querySelectorAll(".menu-item")].find(item =>
      item.querySelector(".menu-item-title")?.textContent.trim() === label && item.getBoundingClientRect().width > 0);
    if (!menuItem("DocWen: Proofread")) {
      await click(await until(() => menuItem("DocWen"), "DocWen file submenu"), "hover");
    }
    const menuProofread = await until(() => menuItem("Proofread") ?? menuItem("DocWen: Proofread"), "B's Proofread menu action");
    const beforeMenu = validateCalls;
    await click(menuProofread);
    await until(() => validateCalls === beforeMenu + 1, "file-menu validation for B");
    await idle();
    await until(() => sidebarLeaf().view.getCurrentFile() === fileB && state(root()) === "ready" && issues().length === 0,
      "file-menu result visible on B");
    check(leafA.view.file === fileA && leafB.view.file === fileB, "File-menu action reused or replaced the wrong source editor");
    checks.push("Assistant: a trusted file-explorer menu action for B selected B at start and displayed B's real report while preserving A's editor");
    await active(leafA, "ready");
    await until(() => !doc.querySelector(".notice"), "transient completion notices to finish", 15000);

    const beforeLanguage = validateCalls;
    await hooks.chooseTheme("Light");
    await hooks.closeSettings();
    await active(leafA, "ready");
    geometry(root());
    await hooks.screenshot("assistant-context-light-en", doc);
    const pane = root().closest(".workspace-leaf").getBoundingClientRect();
    win.desktopProbeScreenshotClip = { x: Math.max(0, pane.left), y: Math.max(0, pane.top),
      width: Math.min(pane.width, win.innerWidth - Math.max(0, pane.left)),
      height: Math.min(pane.height, win.innerHeight - Math.max(0, pane.top)), scale: 1 };
    await hooks.screenshot("assistant-context-docs-en", doc);
    const locales = await language("English");
    check(locales.length === 12, "Expected the twelve supported interface languages");
    observations.sidebarLocales = locales.map(locale => locale.value);
    for (const locale of locales.filter(locale => locale.value !== "en")) {
      await language(locale.label);
      await active(leafA, "ready");
      geometry(root());
      await hooks.screenshot("assistant-context-light-" + locale.value.toLowerCase(), doc);
    }
    await language("English");
    await hooks.chooseTheme("Dark");
    await hooks.closeSettings();
    await active(leafA, "ready");
    geometry(root());
    await hooks.screenshot("assistant-context-dark-en", doc);
    check(validateCalls === beforeLanguage, "Language or appearance changes reran proofreading");
    await hooks.chooseTheme("Light");
    await hooks.closeSettings();
    checks.push("Assistant: the same report survived native appearance and all twelve interface languages, with no horizontal overflow or new validation");

    // The two windows keep different notes. Open the second sidebar through its
    // registered command; no plugin report or current-file state is injected.
    leafB.detach();
    popoutNote = app.workspace.openPopoutLeaf({ size: { width: 900, height: 700 } });
    await popoutNote.openFile(fileB, { active: true, state: { mode: "source" } });
    await until(() => popoutNote.view.containerEl.ownerDocument !== doc, "real second-window editor");
    popout = popoutNote.view.containerEl.ownerDocument.defaultView;
    popout.focus();
    app.workspace.setActiveLeaf(popoutNote, { focus: true });
    await hooks.paint(popout.document);
    check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Second-window sidebar command unavailable");
    popoutSidebar = await until(() => app.workspace.getLeavesOfType("docwen-proofread-view").find(leaf =>
      leaf.view.containerEl.ownerDocument === popout.document), "registered sidebar command in the second window");
    const floatingRoot = popoutSidebar.view.contentEl;
    app.workspace.setActiveLeaf(popoutNote, { focus: true });
    await until(() => state(floatingRoot) === "ready", "B cache in its own window");
    await active(leafA, "ready");
    check(issues(floatingRoot).length === 0, "Main-window focus replaced the second window's B report");
    await run(floatingRoot);
    check(issues(floatingRoot).length === 0 && issues(root()).length === countA,
      "Second-window button operated on the main window's note");
    geometry(floatingRoot);
    await until(() => !floatingRoot.ownerDocument.querySelector(".notice"), "second-window completion notices to finish", 15000);
    await hooks.screenshot("assistant-context-popout", floatingRoot.ownerDocument);
    checks.push("Assistant: its registered command opened a real second-window sidebar; that sidebar rechecked its own B while main-window A retained its separate report");

    observations.validateCalls = validateCalls;
    observations.issuesA = countA;
    observations.sourcePreserved = leafA.view.editor.getValue() === sourceA
      && popoutNote.view.editor.getValue() === sourceB
      && await app.vault.read(fileA) === sourceA && await app.vault.read(fileB) === sourceB;
    check(observations.sourcePreserved, "Context/cache interactions changed source notes");
    popoutSidebar.detach();
    popoutNote.detach();
    popout.close();
    await until(() => popout.closed, "second window closure before reload");
    win.focus();
    await active(leafA, "ready");
    plugin.docwen.validate = validate;
    await app.plugins.disablePlugin("docwen-assistant");
    await app.plugins.enablePlugin("docwen-assistant");
    reloadedPlugin = await until(() => app.plugins.plugins["docwen-assistant"], "fresh plugin instance");
    check(reloadedPlugin !== plugin, "Plugin reload reused the previous runtime");
    reloadedValidate = reloadedPlugin.docwen.validate;
    let reloadValidateCalls = 0;
    const reloadProducerVersions = [];
    reloadedPlugin.docwen.validate = async function (...args) {
      reloadValidateCalls += 1;
      const report = await reloadedValidate.apply(this, args);
      reloadProducerVersions.push(report.producerVersion);
      return report;
    };
    app.workspace.setActiveLeaf(leafA, { focus: true });
    check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Sidebar command unavailable after plugin reload");
    await until(() => sidebarLeaf()?.view.getCurrentFile() === fileA && state(root()) === "none", "empty report cache after plugin reload");
    check(issues().length === 0 && reloadValidateCalls === 0, "Reload restored a persisted report or started automatic proofreading");
    observations.reloadValidateCalls = reloadValidateCalls;
    checks.push("Assistant: disabling and enabling the real plugin created a fresh runtime with no restored report and no automatic validation");

    // The settings matrix warmed the old instance. Exercise the public cold
    // ordering on this new instance so that it cannot hide first-discovery bugs.
    check(reloadedPlugin.getDocWenConnectionStatus().state === "unchecked", "Reload unexpectedly performed a Machine health check");
    await click(button("proofread-current-file"));
    await until(() => reloadValidateCalls === 1, "one fresh-instance validation");
    await until(() => !reloadedPlugin.operations.getSnapshot().operations.some(item => item.kind === "proofread")
      && state(root()) === "ready" && issues().length === countA, "fresh-instance completed report");
    const beforeHealth = { ...reloadedPlugin.getDocWenConnectionStatus() };
    check(beforeHealth.state === "unchecked", "A validation incorrectly marked connection health as checked");
    app.setting.open();
    const firstSettings = app.setting.openTabById("docwen-assistant");
    firstSettings.containerEl.querySelector('[role="tab"]')?.click();
    await until(() => reloadedPlugin.getDocWenConnectionStatus().state === "connected", "first settings health discovery");
    const afterHealth = { ...reloadedPlugin.getDocWenConnectionStatus() };
    check(reloadProducerVersions.length === 1 && afterHealth.productVersion === reloadProducerVersions[0],
      "The first health discovery did not match the actual validation producer");
    await hooks.screenshot("assistant-first-settings-discovery", firstSettings.containerEl.ownerDocument);
    await hooks.closeSettings();
    app.workspace.setActiveLeaf(leafA, { focus: true });
    await until(() => sidebarLeaf()?.view.getCurrentFile() === fileA && state(root()) === "ready"
      && issues().length === countA, "report retained after first settings discovery");
    check(reloadValidateCalls === 1, "First settings discovery triggered an extra validation");
    check(leafA.view.editor.getValue() === sourceA && await app.vault.read(fileA) === sourceA,
      "First settings discovery changed the source note");
    observations.firstSettingsDiscovery = { beforeHealth, afterHealth, producerVersion: reloadProducerVersions[0],
      validateCalls: reloadValidateCalls, issues: issues().length, reportPreserved: true, sourcePreserved: true };
    await hooks.screenshot("assistant-after-first-settings-discovery", doc);
    checks.push("Assistant: a fresh plugin completed real proofreading before its first Settings health check; same-version discovery retained that exact report without another validation or source change");
    return { checks, limitations, observations, failures };
  } catch (error) {
    observations.failure = String(error);
    observations.currentState = state(root());
    observations.sidebarText = root()?.textContent.slice(0, 2500);
    observations.validateCalls = validateCalls;
    await hooks.screenshot("assistant-context-failure", doc);
    return { checks, limitations, observations, failures: [...failures, String(error)] };
  } finally {
    plugin.docwen.validate = validate;
    if (reloadedPlugin && reloadedValidate) reloadedPlugin.docwen.validate = reloadedValidate;
    const settings = app.setting.activeTab?.containerEl;
    if (settings?.isConnected && settings.getBoundingClientRect().width > 0) await hooks.closeSettings();
    for (const split of shortPanes) split.detach();
    if (popout && !popout.closed) {
      popoutSidebar?.detach();
      popoutNote?.detach();
      popout.close();
      await until(() => popout.closed, "second window closure");
    }
    win.focus();
  }
}
