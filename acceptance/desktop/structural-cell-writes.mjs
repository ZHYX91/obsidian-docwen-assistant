/** Live-preview cell drafts in the real host, including rejected and rewritten edits. */
export async function runStructuralCellWriteHostProbes(app, hooks) {
  const checks = [];
  const observations = [];
  const doc = app.workspace.containerEl.ownerDocument;
  const win = doc.defaultView;
  const check = (value, message) => { if (!value) throw new Error(message); };
  const delay = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (read, label) => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const value = await read();
      if (value) return value;
      await delay(50);
    }
    throw new Error("Structural cell: timed out waiting for " + label);
  };
  const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    win.desktopProbeKey = { key, code, windowsVirtualKeyCode, modifiers };
    await until(() => win.desktopProbeKey === null, "trusted " + key + " key");
  };
  const root = "Cell writes " + Date.now();
  await app.vault.createFolder(root);
  const leaf = app.workspace.getLeaf(true);
  const plugin = app.plugins.getPlugin("structural-tables");
  check(plugin, "Structural Tables is not loaded");
  const extensions = [];
  let active = null;
  let registered = false;
  try {
    for (const behavior of ["reject", "rewrite"]) {
      const original = "Before witness 😀.\n\n| H | V |\n| --- || --- |\n| A | B |\n\nAfter witness.\n";
      const file = await app.vault.create(root + "/" + behavior + ".md", original);
      await leaf.openFile(file, { active: true, state: { mode: "source", source: false } });
      app.workspace.setActiveLeaf(leaf, { focus: true });
      const editor = await until(() => leaf.view.file === file && leaf.view.getMode() === "source" &&
        leaf.view.editor?.getValue() === original && leaf.view.editor, "live-preview editor");
      editor.setCursor({ line: 0, ch: 0 });
      const cm = editor.cm;
      check(cm?.state?.constructor?.transactionFilter, "The real CodeMirror transaction filter is unavailable");
      if (!registered) {
        extensions.push(cm.state.constructor.transactionFilter.of(transaction => {
          if (!active || transaction.startState !== active.cm.state || !transaction.docChanged) return transaction;
          active.attempts++;
          if (active.behavior === "reject") return [];
          return { changes: { from: 0, to: transaction.startState.doc.length, insert: active.rewritten } };
        }));
        plugin.registerEditorExtension(extensions);
        registered = true;
      }
      const cell = await until(() => leaf.view.containerEl.querySelector(
        '[data-structural-row="1"][data-structural-column="1"]'), "rendered body cell");
      cell.scrollIntoView({ block: "nearest" });
      await hooks.paint(doc);
      const rect = cell.getBoundingClientRect();
      check(rect.width > 0 && rect.height > 0, "The table cell is not visible");
      win.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
        button: "left", clickCount: 2 };
      await until(() => win.desktopProbePointer === null, "trusted cell double click");
      const textarea = await until(() => leaf.view.containerEl.querySelector("textarea.structural-tables-cell-editor"),
        "actual cell textarea");
      const draft = "Unsaved " + behavior + " cell draft 😀";
      textarea.focus();
      textarea.select();
      await navigator.clipboard.writeText(draft);
      await key("v", "KeyV", 86, 2);
      check(textarea.value === draft, "Trusted paste did not fill the actual cell draft");
      const rewritten = "# Concurrent table change\n\nPreserve this external result 😀.\n";
      const attempt = { cm, behavior, rewritten, attempts: 0 };
      active = attempt;
      try {
        await key("Enter", "Enter", 13);
        await until(() => attempt.attempts > 0, "actual cell transaction filter");
      } finally { active = null; }
      check(attempt.attempts === 1, "The unconfirmed cell commit dispatched more than once");
      const retained = behavior === "reject" ? original : rewritten;
      check(editor.getValue() === retained, "The draft commit overwrote the actual host editor result");
      if (behavior === "reject") {
        check(textarea.isConnected && textarea.value === draft, "A rejected write lost its editable draft");
        await hooks.screenshot("structural-cell-rejected-draft");
        textarea.focus();
        await key("Enter", "Enter", 13);
        // A normal Enter commit pads this table and creates its next body row.
        // This literal oracle was checked independently through the same public
        // cell control with no transaction filter installed.
        const expected = "Before witness 😀.\n\n| H    | V                            |\n" +
          "| --- || ---                          |\n| A    | Unsaved reject cell draft 😀 |\n" +
          "|      |                              |\n\nAfter witness.\n";
        await until(() => editor.getValue() === expected, "exact retried cell content");
        await leaf.view.save();
        check(await app.vault.read(file) === expected, "The confirmed cell retry did not save exactly");
        editor.undo();
        await until(() => editor.getValue() === original, "single-step cell undo");
        await leaf.view.save();
        check(await app.vault.read(file) === original, "Cell undo changed the original table or surrounding text");
        checks.push("Structural Tables: a trusted cell edit rejected by the actual CodeMirror filter keeps its editable draft, retries exactly and undoes in one step");
      } else {
        const recovered = await until(() => [...doc.querySelectorAll("textarea.structural-tables-recovered-draft")]
          .find(input => input.value === draft), "recovered rewritten cell draft");
        check(recovered.readOnly, "Recovery should expose a read-only copy of the interrupted draft");
        await hooks.screenshot("structural-cell-rewritten-recovery");
        await key("Escape", "Escape", 27);
        await until(() => !recovered.isConnected, "closed recovery dialog");
        check(app.commands.executeCommandById("structural-tables:recover-cell-drafts"), "Recovery command is unavailable");
        const reopened = await until(() => [...doc.querySelectorAll("textarea.structural-tables-recovered-draft")]
          .find(input => input.value === draft), "same draft reopened through the registered command");
        const discard = [...reopened.closest("label").parentElement.querySelectorAll("button")]
          .find(button => button.textContent.trim() === "Discard draft");
        check(discard, "Explicit discard action is unavailable");
        discard.click();
        await until(() => !reopened.isConnected, "explicitly discarded fixture draft");
        await leaf.view.save();
        check(await app.vault.read(file) === rewritten, "Draft recovery overwrote the host's concurrent content");
        checks.push("Structural Tables: a trusted cell edit rewritten by the actual CodeMirror filter preserves concurrent content and exposes the intact draft after closing and reopening recovery");
      }
      observations.push({ behavior, filterAttempts: attempt.attempts, draft, retainedText: retained });
    }
    const original = "Preview source witness.\n\n| H | V |\n| --- || --- |\n| A | B |\n\nAfter preview witness.\n";
    const file = await app.vault.create(root + "/preview-reading.md", original);
    await leaf.openFile(file, { active: true, state: { mode: "source", source: false } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    const editor = await until(() => leaf.view.file === file && leaf.view.getMode() === "source" &&
      leaf.view.editor?.getValue() === original && leaf.view.editor, "preview source editor");
    editor.setCursor({ line: 2, ch: 2 });
    check(app.commands.executeCommandById("structural-tables:format-current-structural-table"), "Format table command is unavailable");
    const preview = await until(() => doc.querySelector("pre.structural-tables-conversion-preview"), "format preview");
    const modal = preview.closest(".modal");
    check(preview.textContent !== original.split("\n\n")[1], "The fixture must propose an actual formatting change");
    const state = leaf.getViewState();
    await leaf.setViewState({ ...state, state: { ...state.state, file: file.path, mode: "preview" } });
    await until(() => leaf.view.getMode() === "preview" && leaf.view.getViewData() === original, "Reading mode before confirmation");
    const previousNotices = new Set(doc.querySelectorAll(".notice"));
    const confirm = modal.querySelector("button.mod-cta");
    check(confirm && !confirm.disabled, "Format preview confirmation is unavailable");
    const rect = confirm.getBoundingClientRect();
    win.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, button: "left" };
    await until(() => win.desktopProbePointer === null, "trusted format confirmation");
    await until(() => [...doc.querySelectorAll(".notice")].some(notice => !previousNotices.has(notice) &&
      notice.textContent.includes("The table changed. Reopen the cell or menu and try again.")), "stale preview feedback");
    check(leaf.view.getMode() === "preview" && leaf.view.getViewData() === original && editor.getValue() === original,
      "Format confirmation wrote through the hidden Reading editor");
    check(await app.vault.read(file) === original, "Refused formatting changed the original note");
    await hooks.screenshot("structural-format-reading-refused");
    observations.push({ behavior: "format-preview-reading", displayedAndDiskText: original });
    checks.push("Structural Tables: a real format preview confirmed after the pane enters Reading view refuses the hidden editor write and preserves exact source bytes");
  } finally {
    active = null;
    extensions.length = 0;
    if (registered) app.workspace.updateOptions();
  }
  return { checks, observations, fixtureRoot: root };
}
