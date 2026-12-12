/** Exercise the registered insertion command against a real Markdown editor and history. */
export async function runStructuralInsertHostProbes(app, hooks) {
  const result = { checks: [], observations: [], fixtureRoot: "Table insertion " + Date.now() };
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
    throw new Error("Structural insertion: timed out waiting for " + label);
  };
  const command = "structural-tables:insert-structural-table";
  check(app.plugins.getPlugin("structural-tables"), "Structural Tables is not loaded");
  await app.vault.createFolder(result.fixtureRoot);
  const leaf = app.workspace.getLeaf(true);
  const open = async (name, original) => {
    const file = await app.vault.create(result.fixtureRoot + "/" + name + ".md", original);
    await leaf.openFile(file, { active: true, state: { mode: "source", source: true } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    const editor = await until(() => leaf.view.file === file && leaf.view.getMode() === "source"
      && leaf.view.editor?.getValue() === original && leaf.view.editor, "owned Source editor");
    editor.focus();
    await hooks.paint(doc);
    return { file, editor };
  };
  const noticeAfter = (previous, text) => until(() => [...doc.querySelectorAll(".notice")]
    .find(notice => !previous.has(notice) && notice.textContent.includes(text)), "command feedback: " + text);
  const nativeUndo = async editor => {
    editor.focus();
    await hooks.paint(doc);
    win.desktopProbeKey = { key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 };
    await until(() => win.desktopProbeKey === null, "one trusted Ctrl+Z");
  };
  try {
    const prefix = "KEEP-BEFORE 😀.\n\n";
    const suffix = "\n\nKEEP-AFTER 😀.\n";
    const original = prefix + suffix;
    const { file, editor } = await open("safe-empty-line", original);
    editor.setCursor(editor.offsetToPos(prefix.length));
    check(editor.listSelections().length === 1 && editor.getSelection() === ""
      && editor.getLine(editor.getCursor().line) === "", "The insertion fixture is not a single empty-line caret");
    const notices = new Set(doc.querySelectorAll(".notice"));
    check(app.commands.executeCommandById(command), "The registered insertion command is unavailable");
    const notice = await noticeAfter(notices, "Structural table inserted.");
    // This is the documented Region/Sales sample, including its two header rows
    // and horizontal/vertical merges. The oracle is never read from plugin code.
    const table = "| Region | Sales | < |\n| Quarter | Q1 | Q2 |\n| --- || --- | --- |\n"
      + "| North | 10 | 12 |\n| ^ | 8 | 11 |";
    const inserted = prefix + table + suffix;
    await until(() => editor.getValue() === inserted, "one complete table with unchanged surrounding prose");
    await leaf.view.save();
    check(await app.vault.read(file) === inserted, "Insertion did not save the complete expected note");
    await hooks.screenshot("structural-insert-success");
    await nativeUndo(editor);
    await until(() => editor.getValue() === original, "one native Undo restoring the complete original note");
    await leaf.view.save();
    check(await app.vault.read(file) === original, "Single-step insertion Undo changed the saved original");
    result.observations.push({ scenario: "safe-empty-line", command, original, inserted,
      afterUndo: editor.getValue(), notice: notice.textContent, nativeUndoCount: 1 });
    result.checks.push("Structural Tables: its registered insert command adds the complete sample at a real empty-line caret, saves surrounding prose exactly, and one native Undo restores the original note");

    for (const fixture of [
      { name: "selection", original: "KEEP selected before 😀.\n\nKEEP selected after.\n",
        anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 4 } },
      { name: "fence", original: "KEEP fenced before 😀.\n\n```md\n\n```\n\nKEEP fenced after.\n",
        anchor: { line: 3, ch: 0 }, head: { line: 3, ch: 0 } },
    ]) {
      const { file, editor } = await open("refused-" + fixture.name, fixture.original);
      editor.setSelection(fixture.anchor, fixture.head);
      const selection = editor.listSelections();
      if (fixture.name === "selection") check(editor.getSelection() === "KEEP", "Nonempty selection fixture is not reachable");
      else check(editor.getSelection() === "" && editor.getLine(editor.getCursor().line) === "",
        "The fence fixture must satisfy the empty-line precondition before document-scope refusal");
      const previous = new Set(doc.querySelectorAll(".notice"));
      check(app.commands.executeCommandById(command), "The registered insertion command is unavailable for " + fixture.name);
      const refused = await noticeAfter(previous,
        "Place a single cursor on an empty line outside any existing table or protected block, then try again.");
      check(editor.getValue() === fixture.original, "Refused " + fixture.name + " insertion modified editor content");
      check(JSON.stringify(editor.listSelections()) === JSON.stringify(selection),
        "Refused " + fixture.name + " insertion moved the original selection");
      await leaf.view.save();
      check(await app.vault.read(file) === fixture.original, "Refused " + fixture.name + " insertion changed disk bytes");
      await hooks.screenshot("structural-insert-" + fixture.name + "-refused");
      await nativeUndo(editor);
      await hooks.paint(doc);
      check(editor.getValue() === fixture.original, "Refused " + fixture.name + " insertion left changed text after Undo");
      result.observations.push({ scenario: fixture.name, command, original: fixture.original,
        selectionBefore: selection, afterRefusalAndUndo: editor.getValue(), notice: refused.textContent });
      result.checks.push("Structural Tables: its registered insert command refuses a real "
        + (fixture.name === "selection" ? "nonempty selection" : "empty line inside a fenced code block")
        + " with guidance and preserves the exact note, selection and saved bytes; one subsequent native Undo also leaves the original text unchanged");
    }
  } catch (error) {
    error.hostProbeResult = result;
    throw error;
  }
  return result;
}
