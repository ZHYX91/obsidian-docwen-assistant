/** Real-host task writes through rendered controls, using only disposable notes. */
export async function runChronoTaskWriteHostProbes(app, hooks) {
  const checks = [];
  const observations = {};
  const doc = app.workspace.containerEl.ownerDocument;
  const win = doc.defaultView;
  const check = (value, message) => { if (!value) throw new Error(message); };
  const delay = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (read, label) => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const result = await read();
      if (result) return result;
      await delay(50);
    }
    throw new Error("Chrono task: timed out waiting for " + label);
  };
  const path = "Chrono Reading task acceptance.md";
  const initial = "- [ ] Reading task witness 671903 📅 2026-10-02\n\nOriginal body.\n";
  const displayed = initial.replace("Original body.", "External edit preserved in Reading view 😀.");
  check(app.vault.getAbstractFileByPath(path) === null, "Refusing to replace an existing task note");
  const file = await app.vault.create(path, initial);
  const leaf = app.workspace.getLeaf(true);
  await leaf.openFile(file, { active: true, state: { mode: "source" } });
  await until(() => leaf.view.file === file && leaf.view.editor?.getValue() === initial, "initial task editor");
  await leaf.setViewState({ ...leaf.getViewState(), state: { file: path, mode: "preview" } });
  await until(() => leaf.view.getMode() === "preview", "Reading mode");
  // A public Vault change reproduces the normal external-edit/sync notification.
  // Do not fabricate or replace the hidden editor's state.
  await app.vault.modify(file, displayed);
  await until(() => leaf.view.getViewData() === displayed, "updated Reading-view text");
  observations.hiddenEditorMatchedReading = leaf.view.editor?.getValue() === displayed;

  check(app.commands.executeCommandById("chrono-notes:open-calendar"), "Calendar command is unavailable");
  const calendar = await until(() => app.workspace.getLeavesOfType("chrono-notes-calendar")
    .find(candidate => candidate.view.contentEl.ownerDocument === doc), "calendar pane");
  check(app.commands.executeCommandById("chrono-notes:jump-to-date"), "Jump to date is unavailable");
  const date = await until(() => doc.querySelector('.modal input[aria-label="Date"]'), "date dialog");
  date.value = "2026-10-02";
  date.dispatchEvent(new win.Event("input", { bubbles: true }));
  date.closest(".modal").querySelector("button.mod-cta").click();
  const week = await until(() => [...calendar.view.contentEl.querySelectorAll("button")]
    .find(button => button.textContent.trim() === "Week"), "Week view button");
  week.click();
  const row = () => [...calendar.view.contentEl.querySelectorAll(".chrono-notes-week-task")]
    .find(element => element.textContent.includes("Reading task witness 671903"));
  const checkbox = await until(() => row()?.querySelector('input[type="checkbox"]'), "indexed task checkbox");
  check(leaf.view.getMode() === "preview", "Task probe left Reading mode before the user edit");
  await hooks.screenshot("chrono-reading-task-before");
  checkbox.scrollIntoView({ block: "nearest" });
  await hooks.paint(doc);
  const rect = checkbox.getBoundingClientRect();
  check(rect.width > 0 && rect.height > 0 && !checkbox.disabled, "Task checkbox is not operable");
  win.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, button: "left" };
  await until(() => win.desktopProbePointer === null, "trusted checkbox click");
  const toggled = displayed.replace("[ ]", "[x]");
  await until(() => leaf.view.getMode() === "source" && leaf.view.editor.getValue() === toggled,
    "same-pane task edit");
  await until(async () => await app.vault.read(file) === toggled, "exact saved task and unrelated body");
  await hooks.screenshot("chrono-reading-task-after");
  leaf.view.editor.undo();
  await until(() => leaf.view.editor.getValue() === displayed, "single-step undo");
  await leaf.view.save();
  check(await app.vault.read(file) === displayed, "Undo did not restore the exact current body");
  checks.push("Chrono: trusted calendar checkbox from Reading view preserves the displayed external edit, saves exactly, and undoes in one step");

  await leaf.setViewState({ ...leaf.getViewState(), state: { file: path, mode: "preview" } });
  await until(() => leaf.view.getMode() === "preview", "Reading mode before due-date change");
  const select = await until(() => {
    const control = row()?.querySelector("select.chrono-notes-week-task-due");
    return control && !control.disabled && row().dataset.completed === "false" ? control : null;
  }, "task due-date selector after undo");
  check([...select.options].some(option => option.value === "2026-10-03"), "Expected same-week target date");
  select.value = "2026-10-03";
  select.dispatchEvent(new win.Event("change", { bubbles: true }));
  const rescheduled = displayed.replace("2026-10-02", "2026-10-03");
  await until(() => leaf.view.getMode() === "source" && leaf.view.editor.getValue() === rescheduled,
    "Reading-view task reschedule");
  await until(async () => await app.vault.read(file) === rescheduled, "exact rescheduled task on disk");
  observations.finalText = await app.vault.read(file);
  checks.push("Chrono: the rendered due-date selector binds the Reading note to its editor and preserves all unrelated text");
  return { checks, observations };
}
