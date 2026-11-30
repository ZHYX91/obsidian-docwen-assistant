// Run this function inside the renderer of a real Obsidian disposable vault.
// Use the documented command registry, then operate the controls displayed by the plugins.
export async function probePropertyAndCurrentLinks(app) {
  async function waitFor(read, label) {
    const end = performance.now() + 20000;
    while (performance.now() < end) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error("Timed out waiting for " + label);
  }
  const suffix = Date.now().toString(36);
  const source = "---\naliases: [alpha, beta, gamma]\n---\nBody from fixture\n";
  const file = await app.vault.create("Property and links " + suffix + ".md", source);
  const leaf = app.workspace.getLeaf("tab");
  await leaf.openFile(file, {state: {mode: "source", source: false}, active: true});
  const view = leaf.view;
  const editor = view.editor;
  await waitFor(() => Array.from(view.containerEl.querySelectorAll(".metadata-property .multi-select-pill"))
    .find(pill => pill.textContent.includes("alpha") && pill.getClientRects().length), "visible list pills in Live Preview with Properties shown");
  const token = "Missing integration target " + suffix;
  const draft = "Unsaved paragraph with [[" + token + "]].";
  editor.replaceRange(draft, editor.offsetToPos(editor.getValue().length));
  const initial = editor.getValue();
  if (!app.commands.executeCommandById("property-order:reorder-property-values")) throw new Error("Property Order command unavailable");
  const modal = await waitFor(() => document.querySelector(".property-order-keyboard-reorder"), "Property Order command dialog");
  const selects = modal.querySelectorAll("select");
  selects[0].value = "aliases"; selects[0].dispatchEvent(new Event("change", {bubbles:true}));
  selects[1].value = "0"; selects[1].dispatchEvent(new Event("change", {bubbles:true}));
  // The public action is “Move to last” (the fourth action, across all translations).
  const move = modal.querySelectorAll(".property-order-keyboard-actions button")[3];
  if (!move || move.disabled) throw new Error("Cannot move first value to last");
  move.click();
  const expected = initial.replace("[alpha, beta, gamma]", "[beta, gamma, alpha]");
  await waitFor(() => editor.getValue() === expected, "ordered aliases and preserved editor draft");
  await waitFor(async () => await app.vault.read(file) === expected, "identical saved Markdown");
  await waitFor(() => app.metadataCache.getFileCache(file)?.links?.some(link => link.link === token), "host indexed link");
  // The plugin ensures an index if it is dormant. A pending dialog can be dismissed via
  // Cancel and the command repeated after indexing; use the exposed results as the gate.
  let diagnostic = null;
  for(let attempt=0; attempt<5 && !diagnostic; attempt++) {
    if (!app.commands.executeCommandById("link-integrity:broken-links-current-note")) throw new Error("Current note command unavailable");
    const dialog = await waitFor(() => document.querySelector("dialog.link-integrity-body-diagnostics"), "current note results");
    diagnostic = [...dialog.querySelectorAll(".link-integrity-body-diagnostic")].find(button => button.querySelector("strong")?.textContent.includes(token));
    if (!diagnostic) { dialog.querySelector("button").click(); await new Promise(resolve=>setTimeout(resolve,500)); }
  }
  if (!diagnostic) throw new Error("Expected broken link missing from current-note diagnostics");
  diagnostic.click();
  await waitFor(() => editor.getSelection().includes(token), "selected exact missing link");
  if (editor.getValue() !== expected || await app.vault.read(file) !== expected) throw new Error("Link navigation changed fixture content");
  return {path:file.path, aliases:["beta","gamma","alpha"], draftPreserved:true, selected:editor.getSelection()};
}
