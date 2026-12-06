/** Real Contents buttons against the host's actual CodeMirror transaction filters. */
export async function runFolderContentsWriteHostProbes(app, hooks) {
  const checks = [];
  const observations = [];
  const diagnostics = [];
  const doc = app.workspace.containerEl.ownerDocument;
  const win = doc.defaultView;
  let currentCase;
  let currentEditor;
  let currentFile;
  let currentContents;
  let stage = "setup";
  const elementIds = new WeakMap();
  let elementSerial = 0;
  const elementId = element => {
    if (!element) return null;
    if (!elementIds.has(element)) elementIds.set(element, ++elementSerial);
    return elementIds.get(element);
  };
  const describe = element => ({ tag: element?.tagName ?? element?.constructor?.name,
    class: typeof element?.className === "string" ? element.className : element?.className?.baseVal,
    key: element?.getAttribute?.("data-folder-nodes-focus-key"), label: element?.getAttribute?.("aria-label") });
  const atPoint = (x, y) => doc.elementsFromPoint(x, y).slice(0, 8).map(describe);
  const context = () => ({
    case: currentCase, stage, activeLeafType: app.workspace.activeLeaf?.view.getViewType(),
    activeFile: app.workspace.activeEditor?.file?.path,
    activeEditorMatches: app.workspace.activeEditor?.editor === currentEditor,
    activeFileMatches: app.workspace.activeEditor?.file === currentFile,
    sourceMode: currentEditor && app.workspace.getLeavesOfType("markdown")
      .find(candidate => candidate.view.editor === currentEditor)?.view.getMode(),
    contentsEditorMatches: currentContents?.view.lastEditor?.editor === currentEditor,
    contentsFile: currentContents?.view.lastEditor?.file?.path,
    selectionPressed: currentContents?.view.contentEl.querySelector('[data-folder-nodes-focus-key="header:selection"]')
      ?.getAttribute("aria-pressed"),
  });
  const observeInput = event => {
    const target = event.target?.closest?.("[data-folder-nodes-focus-key]");
    const headerRect = currentContents?.view.contentEl.querySelector('[data-folder-nodes-focus-key="header:selection"]')
      ?.getBoundingClientRect();
    diagnostics.push({ ...context(), type: event.type, trusted: event.isTrusted, time: win.performance.now(),
      defaultPrevented: event.defaultPrevented, pointerId: event.pointerId, button: event.button, buttons: event.buttons,
      targetHasPointerCapture: event.pointerId !== undefined && typeof event.target?.hasPointerCapture === "function"
        ? event.target.hasPointerCapture(event.pointerId) : null,
      headerRect: headerRect?.toJSON(), draggingElements: [...doc.querySelectorAll(".is-dragging")].slice(0, 8).map(describe),
      key: target?.getAttribute("data-folder-nodes-focus-key"), targetId: elementId(target),
      connected: target?.isConnected, x: event.clientX, y: event.clientY,
      target: describe(event.target), path: event.composedPath().slice(0, 8).map(describe),
      hitStack: atPoint(event.clientX, event.clientY) });
  };
  const inputEvents = ["pointerover", "mousemove", "pointerdown", "mousedown", "pointerup", "mouseup", "click"];
  for (const type of inputEvents) doc.addEventListener(type, observeInput, true);
  let contentsObserver;
  const check = (value, message) => { if (!value) throw new Error(message); };
  const delay = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (read, label) => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const value = await read();
      if (value) return value;
      await delay(50);
    }
    throw new Error("Folder Contents: timed out waiting for " + label);
  };
  const click = async (read, label) => {
    stage = label;
    const current = (requireHitTarget = false) => {
      const element = read();
      const rect = element?.getBoundingClientRect();
      if (!element?.isConnected || rect.width <= 0 || rect.height <= 0 || element.disabled) return null;
      if (requireHitTarget && !element.contains(doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) return null;
      return element;
    };
    (await until(current, label + " control")).scrollIntoView({ block: "nearest" });
    await hooks.paint(doc);
    // Contents asynchronously refreshes on active-file/metadata changes. Resolve
    // the current button after paint instead of clicking a detached old render.
    // Notices from an earlier user flow can cover the next toolbar. Wait for
    // the actual pointer target, so a trusted click cannot dismiss a toast
    // while the fixture mistakenly assumes that selection mode was entered.
    const point = await until(async () => {
      const before = current(true);
      if (!before) return null;
      const rect = before.getBoundingClientRect();
      const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      win.desktopProbePointer = { ...point, button: "hover" };
      await until(() => win.desktopProbePointer === null, "trusted " + label + " hover");
      await hooks.paint(doc);
      const element = current(true);
      const after = element?.getBoundingClientRect();
      diagnostics.push({ ...context(), type: "after-hover", targetId: elementId(element),
        point, target: describe(element), hitStack: atPoint(point.x, point.y) });
      if (!after || Math.abs(after.left + after.width / 2 - point.x) > 0.5
        || Math.abs(after.top + after.height / 2 - point.y) > 0.5
        || !element.contains(doc.elementFromPoint(point.x, point.y))) return null;
      return point;
    }, label + " stable unobstructed hover target");
    diagnostics.push({ ...context(), type: "before-click", point, hitStack: atPoint(point.x, point.y) });
    // Hover has already established the actual target. Send one press/release,
    // without another mouseMoved that can trigger an intervening host overlay.
    win.desktopProbePointer = { ...point, button: "left", skipMove: true };
    await until(() => win.desktopProbePointer === null, "trusted " + label + " click");
  };
  const root = "Contents writes " + Date.now();
  await app.vault.createFolder(root);
  const imageText = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#2769ad"/></svg>';
  const image = await app.vault.create(root + "/selected-image.svg", imageText);
  const leaf = app.workspace.getLeaf(true);
  const plugin = app.plugins.getPlugin("folder-nodes");
  check(plugin, "Folder Nodes is not loaded");
  const extensions = [];
  let active = null;
  let registered = false;
  try {
    for (const action of ["insert", "links"]) {
      for (const behavior of ["reject", "rewrite"]) {
        const original = "# Contents write witness\n\nBefore witness 😀.\n\nReplace this selection.\n\nAfter witness.\n";
        const file = await app.vault.create(root + "/" + action + "-" + behavior + ".md", original);
        currentCase = action + "-" + behavior;
        currentFile = file;
        stage = "open source editor";
        await leaf.openFile(file, { active: true, state: { mode: "source" } });
        app.workspace.setActiveLeaf(leaf, { focus: true });
        const editor = await until(() => leaf.view.file === file && leaf.view.getMode() === "source" &&
          leaf.view.editor?.getValue() === original && leaf.view.editor, "source editor");
        const cm = editor.cm;
        currentEditor = editor;
        check(cm?.state?.constructor?.transactionFilter, "The real CodeMirror transaction filter is unavailable");
        if (!registered) {
          // This is the documented Obsidian editor-extension entry point. The
          // filter belongs to this disposable fixture and never replaces a
          // plugin method, editor method, Vault method, or persisted setting.
          extensions.push(cm.state.constructor.transactionFilter.of(transaction => {
            if (!active || transaction.startState !== active.cm.state || !transaction.docChanged) return transaction;
            active.attempts++;
            if (active.behavior === "reject") return [];
            return { changes: { from: 0, to: transaction.startState.doc.length, insert: active.rewritten } };
          }));
          plugin.registerEditorExtension(extensions);
          registered = true;
        }
        await hooks.paint(doc);
        editor.focus();
        await until(() => app.workspace.activeLeaf === leaf && app.workspace.activeEditor?.editor === editor
          && app.workspace.activeEditor.file === file, "focused source editor binding");
        const start = original.indexOf("Replace this selection.");
        editor.setSelection(editor.offsetToPos(start), editor.offsetToPos(start + "Replace this selection.".length));
        diagnostics.push({ ...context(), type: "source-editor-ready" });
        check(app.commands.executeCommandById("folder-nodes:open-contents"), "Contents command is unavailable");
        const contents = await until(() => app.workspace.getLeavesOfType("folder-nodes-contents")
          .find(candidate => candidate.view.contentEl.ownerDocument === doc), "Contents pane");
        currentContents = contents;
        const control = key => contents.view.contentEl.querySelector('[data-folder-nodes-focus-key="' + key + '"]');
        await until(() => app.workspace.activeLeaf === contents && contents.view.currentFolderPath() === root
          && control("media:" + image.path)?.getBoundingClientRect().width > 0, "completed Contents activation");
        contentsObserver?.disconnect();
        let previousHeader = control("header:selection");
        contentsObserver = new win.MutationObserver(() => {
          const nextHeader = control("header:selection");
          if (nextHeader !== previousHeader) {
            diagnostics.push({ ...context(), type: "selection-header-replaced", previousId: elementId(previousHeader),
              currentId: elementId(nextHeader) });
            previousHeader = nextHeader;
          }
        });
        contentsObserver.observe(contents.view.contentEl, { childList: true, subtree: true });
        await click(() => control("header:selection"), "start selection");
        await until(() => control("header:selection")?.getAttribute("aria-pressed") === "true", "active selection mode");
        const card = () => control("media:" + image.path);
        await click(card, "select image");
        await until(() => card()?.getAttribute("aria-pressed") === "true", "selected image");
        const rewritten = "# Concurrent editor content\n\nAnother extension retained this witness 😀.\n";
        const attempt = { cm, behavior, rewritten, attempts: 0 };
        const previousNotices = new Set(doc.querySelectorAll(".notice"));
        active = attempt;
        try {
          await click(() => control("selection:" + action), action + " " + behavior);
          await until(() => attempt.attempts > 0, "actual transaction filter");
        } finally { active = null; }
        check(attempt.attempts === 1, "Unconfirmed insertion dispatched more than once");
        const retained = behavior === "reject" ? original : rewritten;
        check(editor.getValue() === retained, "Unconfirmed insertion overwrote the actual editor result");
        check(card()?.getAttribute("aria-pressed") === "true" && control("selection:" + action),
          "Unconfirmed insertion cleared the selected image or recovery toolbar");
        await until(() => [...doc.querySelectorAll(".notice")].some(notice => !previousNotices.has(notice) &&
          notice.textContent.includes("Could not confirm the insertion. Your selection is kept; check the note before retrying.")),
        "new unconfirmed-insertion recovery notice");
        await hooks.screenshot("folder-contents-" + action + "-" + behavior);

        // Correct the obstruction, then retry the same selection using the same
        // public button. The exact authored suffix and both result forms matter.
        editor.setCursor(editor.offsetToPos(retained.length));
        const link = app.fileManager.generateMarkdownLink(image, file.path);
        const inserted = action === "insert" && !link.startsWith("!") ? "!" + link : link;
        const expected = retained + inserted;
        await click(() => control("selection:" + action), action + " retry");
        await until(() => editor.getValue() === expected && !control("selection:" + action), "confirmed retry");
        check(card()?.getAttribute("aria-pressed") !== "true", "Confirmed insertion retained a stale selection");
        await leaf.view.save();
        check(await app.vault.read(file) === expected, "Confirmed insertion did not save the exact editor result");
        if (behavior === "reject") {
          editor.undo();
          await until(() => editor.getValue() === retained, "one-step retry undo");
          await leaf.view.save();
          check(await app.vault.read(file) === retained, "Undo did not preserve the original source");
        }
        observations.push({ action, behavior, filterAttempts: attempt.attempts, selectedImage: image.path,
          refusedText: retained, confirmedText: expected });
        checks.push("Folder Nodes: trusted Contents " + action + " preserves selection and real editor content after " +
          behavior + ", then confirms an exact retry" + (behavior === "reject" ? " and one-step undo" : ""));
      }
    }
    check(await app.vault.read(image) === imageText, "Contents insertion changed the source image");
  } catch (error) {
    diagnostics.push({ ...context(), type: "failure", error: String(error) });
    // A failed synthetic input remains a failure. This independent native
    // control records whether X11 reaches the same button; it cannot turn a
    // failed case into a passing case or silently retry its transaction.
    const header = currentContents?.view.contentEl.querySelector('[data-folder-nodes-focus-key="header:selection"]');
    if (stage === "start selection" && header?.getAttribute("aria-pressed") === "false") {
      try {
        await hooks.screenshot("folder-contents-before-native-control");
        const currentHeader = currentContents.view.contentEl.querySelector('[data-folder-nodes-focus-key="header:selection"]');
        const rect = currentHeader?.getBoundingClientRect();
        check(rect?.width > 0 && rect.height > 0, "Native control has no visible current header");
        stage = "native selection control after failed case";
        win.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
          button: "left", native: true };
        await until(() => win.desktopProbePointer === null, "single diagnostic native click");
        await hooks.paint(doc);
        diagnostics.push({ ...context(), type: "native-control-result", native: win.desktopProbeNativePointerResult });
        await hooks.screenshot("folder-contents-native-control");
      } catch (controlError) { diagnostics.push({ ...context(), type: "native-control-error", error: String(controlError) }); }
    }
    error.hostProbeResult = { checks, observations, diagnostics, fixtureRoot: root };
    throw error;
  } finally {
    active = null;
    extensions.length = 0;
    if (registered) app.workspace.updateOptions();
    contentsObserver?.disconnect();
    for (const type of inputEvents) doc.removeEventListener(type, observeInput, true);
  }
  return { checks, observations, diagnostics, fixtureRoot: root };
}
