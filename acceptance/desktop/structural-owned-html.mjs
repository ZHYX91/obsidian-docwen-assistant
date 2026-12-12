/** Native HTML copy/paste into the actual cell editor, without custom clipboard formats. */
export async function runStructuralOwnedHtmlHostProbes(app, hooks) {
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
    throw new Error("Owned HTML: timed out waiting for " + label);
  };
  const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    win.desktopProbeKey = { key, code, windowsVirtualKeyCode, modifiers };
    await until(() => win.desktopProbeKey === null, "trusted " + key);
  };
  const root = "Owned clipboard " + Date.now();
  await app.vault.createFolder(root);
  const leaf = app.workspace.getLeaf(true);
  const original = "Before.\n\n| H | V |\n| --- || --- |\n| Keep | Stay |\n\nAfter.\n";
  const payload = { version: 1, rows: 1, columns: 2, owners: [["o0", "o1"]],
    rawByOwner: { o0: "Carrier A", o1: "Carrier B" } };
  for (const scenario of ["clean", "mixed", "changed-cell"]) {
    const record = { scenario, events: [] };
    observations.push(record);
    let sourceElement;
    const observe = event => record.events.push({ type: event.type, trusted: event.isTrusted,
      target: event.target?.tagName, clipboardTypes: [...(event.clipboardData?.types ?? [])] });
    try {
      const file = await app.vault.create(root + "/" + scenario + ".md", original);
      await leaf.openFile(file, { active: true, state: { mode: "source", source: false } });
      app.workspace.setActiveLeaf(leaf, { focus: true });
      const editor = await until(() => leaf.view.file === file && leaf.view.getMode() === "source" &&
        leaf.view.editor?.getValue() === original && leaf.view.editor, "live-preview target");
      editor.setCursor({ line: 0, ch: 0 });
      editor.focus();
      await until(() => app.workspace.activeEditor?.editor === editor && app.workspace.activeEditor.file === file,
        "actual source editor binding");
      win.desktopProbeForeground = true;
      await until(() => win.desktopProbeForeground === null, "native foreground owner");
      check(!win.desktopProbeForegroundResult?.error, "Could not focus the native clipboard owner");
      await until(() => win.activeWindow === win && win.activeDocument === doc, "host clipboard owner context");
      record.nativeOwner = win.desktopProbeForegroundResult;

      // Render an ordinary external-page selection using the published HTML
      // carrier format. The system builds text/plain + text/html through Ctrl+C;
      // neither plugin methods nor navigator.clipboard are replaced.
      sourceElement = doc.createElement("div");
      sourceElement.contentEditable = "true";
      sourceElement.style.cssText = "position:fixed;top:16px;left:16px;padding:12px;z-index:100000;background:var(--background-primary);";
      const table = doc.createElement("table");
      table.setAttribute("data-structural-tables-range", JSON.stringify(payload));
      const row = table.createTBody().insertRow();
      for (const value of ["Carrier A", "Carrier B"]) {
        const cell = doc.createElement("th");
        cell.textContent = value;
        row.append(cell);
      }
      if (scenario === "mixed") {
        const before = doc.createElement("p"); before.textContent = "Before copied paragraph.";
        const after = doc.createElement("p"); after.textContent = "After copied paragraph.";
        sourceElement.append(before, table, after);
      } else sourceElement.append(table);
      if (scenario === "changed-cell") row.cells[0].textContent = "Edited on another page.";
      doc.body.append(sourceElement);
      sourceElement.focus();
      doc.getSelection().selectAllChildren(sourceElement);
      for (const type of ["copy", "paste"]) doc.addEventListener(type, observe, true);
      await key("c", "KeyC", 67, 2);
      record.clipboard = await until(async () => {
        const item = (await win.navigator.clipboard.read())[0];
        if (!item?.types.includes("text/html") || !item.types.includes("text/plain")) return null;
        const plain = await (await item.getType("text/plain")).text();
        const html = await (await item.getType("text/html")).text();
        const ready = scenario === "mixed" ? plain.includes("Before copied paragraph.") && plain.includes("After copied paragraph.")
          : scenario === "changed-cell" ? plain.includes("Edited on another page.")
            : plain.includes("Carrier A") && plain.includes("Carrier B");
        return ready && html.includes("data-structural-tables-range") ? { types: item.types, plain, html } : null;
      }, "native HTML/plain clipboard");
      check(record.clipboard.types.every(type => ["text/plain", "text/html"].includes(type)),
        "The fixture unexpectedly copied a custom range format");
      sourceElement.remove();
      doc.getSelection().removeAllRanges();

      const cell = await until(() => leaf.view.containerEl.querySelector(
        '[data-structural-row="1"][data-structural-column="0"]'), "rendered target cell");
      cell.scrollIntoView({ block: "nearest" });
      await hooks.paint(doc);
      const rect = cell.getBoundingClientRect();
      check(rect.width > 0 && rect.height > 0, "The target cell is not visible");
      await until(() => cell.contains(doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)),
        "unobstructed target cell");
      win.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
        button: "left", clickCount: 2 };
      await until(() => win.desktopProbePointer === null, "trusted cell double click");
      const textarea = await until(() => leaf.view.containerEl.querySelector("textarea.structural-tables-cell-editor"),
        "unchanged cell textarea");
      check(textarea.value === "Keep", "The target draft changed before paste");
      textarea.focus();
      record.draftBefore = { value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd };
      const notices = new Set(doc.querySelectorAll(".notice"));
      await key("v", "KeyV", 86, 2);
      if (scenario === "clean") {
        await until(() => editor.getValue().includes("Carrier A") && editor.getValue().includes("Carrier B"),
          "compatible native range paste");
        const accepted = editor.getValue();
        // The released serializer pads the first cell before the double barrier.
        // Keep a literal oracle, independently checked with the public range
        // operation; never derive the expected result from the running plugin.
        const expected = "Before.\n\n| H          | V         |\n" +
          "| ---       || ---       |\n| Carrier A  | Carrier B |\n\nAfter.\n";
        check(accepted === expected, "Compatible range paste did not preserve the complete expected note: " + accepted);
        editor.undo(); await until(() => editor.getValue() === original, "single-step native paste undo");
        editor.redo(); await until(() => editor.getValue() === accepted, "exact native paste redo");
        editor.undo(); await until(() => editor.getValue() === original, "restored original note");
        record.acceptedText = accepted;
        checks.push("Structural Tables: native copying of an unchanged HTML range pastes both cells and preserves exact undo/redo and surrounding prose");
      } else {
        const notice = await until(() => [...doc.querySelectorAll(".notice")].find(item => !notices.has(item) &&
          item.textContent.includes("This clipboard does not contain a compatible Structural Tables cell range.")),
        "incompatible native range recovery guidance");
        record.notice = notice.textContent;
        record.draftAfter = { value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd };
        check(editor.getValue() === original && textarea.isConnected,
          "An incompatible native range modified the note or closed the draft");
        check(JSON.stringify(record.draftBefore) === JSON.stringify(record.draftAfter),
          "An incompatible native range changed the draft or selection");
        await hooks.screenshot("structural-owned-html-" + scenario + "-refused");
        await key("Escape", "Escape", 27);
        await until(() => !textarea.isConnected, "explicitly closed unchanged draft");
        checks.push("Structural Tables: native HTML " + scenario + " range refuses stale metadata without dropping selected content or changing the existing draft");
      }
      await leaf.view.save();
      check(await app.vault.read(file) === original, "The final original note did not remain byte-for-byte intact");
      check(record.events.some(event => event.type === "copy" && event.trusted) &&
        record.events.some(event => event.type === "paste" && event.trusted), "The clipboard events were not trusted native events");
      record.finalText = editor.getValue();
    } catch (error) {
      record.error = String(error);
      error.hostProbeResult = { checks, observations, fixtureRoot: root };
      throw error;
    } finally {
      sourceElement?.remove();
      for (const type of ["copy", "paste"]) doc.removeEventListener(type, observe, true);
    }
  }
  return { checks, observations, fixtureRoot: root };
}
