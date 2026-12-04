/**
 * Self-contained renderer function: serialize with .toString() into real Obsidian.
 * Uses newly-created files in the disposable acceptance vault, registered commands,
 * real Markdown editors and visible UI controls. No mocked Obsidian behavior.
 * Returns honest limitations if two real editors synchronize before submission.
 */
export async function runNumberPropertyHostProbes(app) {
  const checks = [];
  const limitations = [];
  const outputs = {};
  const doc = app.workspace.containerEl.ownerDocument;
  const delay = (ms) => new Promise((resolve) => doc.defaultView.setTimeout(resolve, ms));
  const check = (value, message) => { if (!value) throw new Error(message); };
  const until = async (read, label) => {
    const end = Date.now() + 15000;
    while (Date.now() < end) { const value = read(); if (value) return value; await delay(100); }
    throw new Error(`Timed out: ${label}`);
  };
  const untilAsync = async (read, label, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const value = await read(); if (value) return value; await delay(100); }
    throw new Error("Timed out: " + label);
  };
  const create = async (path, text) => {
    check(app.vault.getAbstractFileByPath(path) === null, `Refusing to overwrite ${path}`);
    return app.vault.create(path, text);
  };
  const open = async (file, source = true) => {
    const leaf = app.workspace.getLeaf(true);
    await leaf.openFile(file, { active: true, state: { mode: "source", source } });
    await until(() => leaf.view.editor && leaf.view.file === file, `editor for ${file.path}`);
    return leaf;
  };
  const command = (id) => check(app.commands.executeCommandById(id), `Command unavailable: ${id}`);

  const numberOriginal = '---\nnumber-suite:\n  - heading.scheme=hierarchical\n---\n# Alpha\nAlpha body.\n\n# Beta\nBeta body.\n';
  const numberFile = await create('Number acceptance.md', numberOriginal);
  const numberLeaf = await open(numberFile);
  command('number-suite:write-numbers-current-note');
  const preview = await until(() => doc.querySelector('.number-suite-preview'), 'Number current-note preview');
  check(preview.textContent.includes('Alpha') && preview.textContent.includes('Beta'), 'Number preview omitted headings');
  const apply = preview.querySelector('.number-suite-preview-actions button:last-child');
  check(apply && !apply.disabled, 'Number preview Apply unavailable');
  check(numberLeaf.view.editor.getValue() === numberOriginal, 'Number preview wrote before confirmation');
  apply.click();
  await until(() => numberLeaf.view.editor.getValue() !== numberOriginal, 'Number preview writeback');
  const numbered = numberLeaf.view.editor.getValue();
  const visible = numbered.replaceAll('\u2060', '');
  check(/^# 1[.。]? Alpha$/mu.test(visible) && /^# 2[.。]? Beta$/mu.test(visible), 'Unexpected heading numbering');
  check(visible.includes('Alpha body.\n\n') && visible.endsWith('Beta body.\n'), 'Numbering damaged note bodies');
  await numberLeaf.view.save();
  check(await app.vault.read(numberFile) === numbered, 'Numbering did not persist exact preview result');
  checks.push('Number: real command → read-only preview → confirmation → exact saved headings and original bodies');

  const batchFolder = "Number batch acceptance";
  await app.vault.createFolder(batchFolder);
  const batchOriginalA = "---\nnumber-suite:\n  - heading.scheme=hierarchical\n---\n# Batch Alpha\nAlpha body.\n";
  const batchOriginalB = "---\nnumber-suite:\n  - heading.scheme=hierarchical\n---\n# Batch Beta\nBeta body.\n";
  const batchFileA = await create(batchFolder + "/Alpha.md", batchOriginalA);
  const batchFileB = await create(batchFolder + "/Beta.md", batchOriginalB);
  await open(batchFileA);
  command("number-suite:process-folder-or-vault");
  const batchModal = await until(() => doc.querySelector(".number-suite-batch-modal"), "batch setup dialog");
  batchModal.querySelector(".number-suite-batch-choices button:first-child").click();
  const folderChoice = await until(() => [...doc.querySelectorAll(".suggestion-item")].find(item =>
    item.textContent.includes(batchFolder)), "dedicated batch folder choice");
  folderChoice.click();
  const operation = batchModal.querySelector("select.dropdown");
  operation.value = "write";
  operation.dispatchEvent(new Event("change", { bubbles: true }));
  check(batchModal.querySelector(".number-suite-batch-actions button.mod-cta")?.disabled === false,
    "batch preview did not enable after choosing a folder and operation");
  batchModal.querySelector(".number-suite-batch-actions button.mod-cta").click();
  const batchPreview = await until(() => doc.querySelector(".number-suite-preview"), "batch read-only preview");
  check(batchPreview.querySelector(".number-suite-preview-summary")?.textContent.includes("2"),
    "batch preview did not include both selected files");
  check(await app.vault.read(batchFileA) === batchOriginalA && await app.vault.read(batchFileB) === batchOriginalB,
    "batch preview wrote before explicit confirmation");
  const batchApply = batchPreview.querySelector(".number-suite-preview-actions button:last-child");
  check(batchApply && !batchApply.disabled, "batch confirmation was unavailable");
  batchApply.click();
  await untilAsync(async () => !batchPreview.isConnected &&
    (await app.vault.read(batchFileA)) !== batchOriginalA &&
    (await app.vault.read(batchFileB)) !== batchOriginalB, "confirmed batch writeback");
  const batchWrittenA = await app.vault.read(batchFileA);
  const batchWrittenB = await app.vault.read(batchFileB);
  const batchExpectedA = batchOriginalA.replace("# Batch Alpha", "# 1 Batch Alpha");
  const batchExpectedB = batchOriginalB.replace("# Batch Beta", "# 1 Batch Beta");
  check(batchWrittenA === batchExpectedA && batchWrittenB === batchExpectedB,
    "batch writeback did not preserve both notes with exactly one hierarchical heading number: " +
    JSON.stringify([batchWrittenA, batchWrittenB]));
  command("number-suite:undo-last-batch");
  await untilAsync(async () => await app.vault.read(batchFileA) === batchOriginalA &&
    await app.vault.read(batchFileB) === batchOriginalB, "batch recovery Undo");
  checks.push("Number: folder-scoped batch preview is read-only until confirmation; exact writes and recovery Undo restore both originals");


  app.workspace.setActiveLeaf(numberLeaf, { focus: true });
  command('number-suite:open-heading-mind-map');
  const map = await until(() => doc.querySelector('.number-suite-heading-map-view'), 'Number heading map');
  const rearrange = map.querySelector('.number-suite-heading-map-rearrange');
  check(rearrange, 'Number map Adjust structure control missing');
  rearrange.click();
  const moveUp = await until(() => {
    const card = [...map.querySelectorAll('.number-suite-heading-map-card')]
      .find((element) => element.querySelector('.number-suite-heading-map-body')?.textContent.includes('Beta'));
    const button = card?.querySelector('[data-map-action="up"]');
    return button && !button.disabled ? button : null;
  }, 'Beta Move section up');
  moveUp.click();
  await until(() => numberLeaf.view.editor.getValue().indexOf('Beta\n') < numberLeaf.view.editor.getValue().indexOf('Alpha\n'), 'whole-section move');
  const moved = numberLeaf.view.editor.getValue();
  check(moved.includes('Beta\nBeta body.') && moved.includes('Alpha\nAlpha body.'), 'Number map split headings from bodies');
  check(moved.length === numbered.length, 'Number map lost or duplicated text');
  await numberLeaf.view.save();
  check(await app.vault.read(numberFile) === moved, 'Heading move not persisted');
  outputs[numberFile.path] = moved;
  checks.push('Number: actual heading map Adjust structure and Move section up preserve complete sections');

  const propertyOriginal = '---\nacceptance-items: [alpha, beta, gamma]\n---\nOriginal property body.\n';
  const propertyFile = await create('Property acceptance.md', propertyOriginal);
  const propertyLeaf = await open(propertyFile, false);
  await until(() => propertyLeaf.view.containerEl.querySelectorAll('.metadata-property .multi-select-pill').length >= 3, 'native Properties list');
  const propertyView = propertyLeaf.view;
  const draft = propertyOriginal + 'Unsaved body before reorder.\n';
  propertyView.editor.setValue(draft);
  const diskBeforeReorder = await app.vault.read(propertyFile);
  await delay(150);
  command('property-order:reorder-property-values');
  const modal = await until(() => doc.querySelector('.property-order-keyboard-reorder'), 'Property keyboard reorder dialog');
  const down = modal.querySelectorAll('.property-order-keyboard-actions button')[1];
  check(down && !down.disabled, 'Property Move down unavailable');
  down.click();
  await until(() => !modal.isConnected, 'Property reorder confirmation');
  const reordered = propertyView.editor.getValue();
  check(reordered.indexOf('beta') < reordered.indexOf('alpha') && reordered.indexOf('alpha') < reordered.indexOf('gamma'), 'Property values not reordered as requested');
  check(reordered.endsWith('Original property body.\nUnsaved body before reorder.\n'), 'Property reorder replaced the newer editor body');
  await propertyView.save();
  check(await app.vault.read(propertyFile) === reordered, 'Property reorder result not persisted exactly');
  checks.push('Property: native Properties → registered keyboard command → Move down → exact saved YAML and newer body');
  if (diskBeforeReorder !== draft) checks.push('Property: the successful reorder preserved an editor body newer than the file read from Vault');
  else limitations.push('Property: host had already autosaved before disk snapshot; editor/disk disagreement was not observed in this run');

  // A public editor edit while the modal is open must invalidate its snapshot.
  app.workspace.setActiveLeaf(propertyLeaf, { focus: true });
  command('property-order:reorder-property-values');
  const staleModal = await until(() => doc.querySelector('.property-order-keyboard-reorder'), 'Property stale-preview dialog');
  const changed = reordered + 'Edited while reorder dialog was open.\n';
  propertyView.editor.setValue(changed);
  staleModal.querySelectorAll('.property-order-keyboard-actions button')[1].click();
  await until(() => staleModal.querySelector('[role="status"]')?.textContent.includes('Close this dialog'), 'Property stale draft feedback');
  check(propertyView.editor.getValue() === changed, 'Stale Property dialog wrote into changed editor');
  staleModal.querySelectorAll('.property-order-keyboard-actions button')[6].click();
  checks.push('Property: editing the note with a reorder dialog open refuses writeback and keeps the newer body');
  await propertyView.save();

  // Only claim peer-disagreement coverage when native editors really diverge.
  const peer = await open(propertyFile, false);
  await until(() => peer.view.editor.getValue() === propertyView.editor.getValue(), 'initially synchronized split editors');
  app.workspace.setActiveLeaf(propertyLeaf, { focus: true });
  command('property-order:reorder-property-values');
  const peerModal = await until(() => doc.querySelector('.property-order-keyboard-reorder'), 'Property split-preview dialog');
  const ownerBefore = propertyView.editor.getValue();
  peer.view.editor.replaceRange('Second pane pending edit.\n', { line: peer.view.editor.lastLine() + 1, ch: 0 });
  const peerBefore = peer.view.editor.getValue();
  const observedDivergence = peerBefore !== propertyView.editor.getValue();
  if (observedDivergence) {
    peerModal.querySelectorAll('.property-order-keyboard-actions button')[1].click();
    await until(() => peerModal.querySelector('[role="status"]')?.textContent.includes('Close this dialog'), 'Property peer-conflict feedback');
    check(!propertyView.editor.getValue().includes('[alpha, beta, gamma]'), 'Peer conflict unexpectedly reordered values');
    check(propertyView.editor.getValue() === ownerBefore || propertyView.editor.getValue() === peerBefore, 'Peer conflict damaged owner text');
    check(peer.view.editor.getValue() === peerBefore, 'Peer conflict damaged peer draft');
    checks.push('Property: two real split editors temporarily differed; modal rejected reordering and retained both texts');
  } else {
    limitations.push('Property: real Obsidian synchronized split editors synchronously, so differing-peer rejection remains unit/integration evidence');
  }
  peerModal.querySelectorAll('.property-order-keyboard-actions button')[6].click();
  await peer.view.save();
  peer.detach();
  outputs[propertyFile.path] = await app.vault.read(propertyFile);
  return { checks, limitations, outputs };
}
