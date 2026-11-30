export async function numberSuiteBatchProbe(app) {
  const doc = app.workspace.containerEl.ownerDocument;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const wait = async (name, read) => {
    for (let i = 0; i < 150; i++) {
      const result = await read();
      if (result) return result;
      await sleep(80);
    }
    throw Error("Timed out waiting for " + name);
  };
  const root = "QA-NumberBatch-" + Date.now();
  const folder = await app.vault.createFolder(root);
  const records = [];
  for (const stem of ["One", "Two"]) {
    const content = "# " + stem + "\n\n## First topic\n\nBody " + stem + "\n\n## Second topic\n";
    const file = await app.vault.create(folder.path + "/" + stem + ".md", content);
    records.push({ content, file });
  }
  const read = () => Promise.all(records.map(({ file }) => app.vault.read(file)));
  const unchanged = (contents) => contents.every((v, i) => v === records[i].content);
  const choose = async () => {
    if (!app.commands.executeCommandById("number-suite:process-folder-or-vault")) throw Error("Missing folder command");
    const modal = await wait("batch setup", () => doc.querySelector(".number-suite-batch-modal"));
    modal.querySelector('.number-suite-batch-choices button[aria-haspopup="dialog"]').click();
    const picked = await wait("folder picker", () => Array.from(doc.querySelectorAll(".prompt-input")).find(el => el.isConnected && el.getBoundingClientRect().width));
    picked.value = folder.path;
    picked.dispatchEvent(new picked.ownerDocument.defaultView.Event("input", { bubbles: true }));
    const option = await wait("isolated folder " + folder.path, () => Array.from(doc.querySelectorAll(".suggestion-item")).find(el => el.textContent.trim() === folder.path));
    option.click();
    await wait("selected folder", () => modal.querySelector('.number-suite-batch-choices button[aria-pressed="true"]')?.textContent.includes(root));
    const select = modal.querySelector(".number-suite-batch-fields select");
    select.value = "write";
    select.dispatchEvent(new select.ownerDocument.defaultView.Event("change", { bubbles: true }));
    modal.querySelector(".number-suite-batch-actions button.mod-cta").click();
    const preview = await wait("populated preview", () => modal.querySelector(".number-suite-preview-actions button.mod-cta:not(:disabled)"));
    const previewPaths = Array.from(modal.querySelectorAll(".number-suite-preview-path"), (el) => el.textContent).sort();
    if (JSON.stringify(previewPaths) !== JSON.stringify(records.map(({ file }) => file.path).sort())) throw Error("Unexpected scope " + JSON.stringify(previewPaths));
    return { modal, preview, summary: modal.querySelector(".number-suite-preview-summary").textContent };
  };
  const first = await choose();
  if (!unchanged(await read())) throw Error("Preview changed a note");
  first.modal.querySelectorAll(".number-suite-preview-actions button")[1].click();
  await wait("cancel", () => !first.modal.isConnected);
  if (!unchanged(await read())) throw Error("Cancel changed a note");
  const second = await choose();
  second.preview.click();
  const applied = await wait("two complete writes", async () => {
    const c = await read();
    return c.every((v, i) => v !== records[i].content && v.includes("Body " + ["One","Two"][i]) && v.includes("Second topic")) && c;
  });
  await wait("applied modal closed", () => !second.modal.isConnected);
  if (!app.commands.executeCommandById("number-suite:undo-last-batch")) throw Error("Undo command unavailable after completed batch");
  await wait("original files restored byte for byte", async () => unchanged(await read()));
  return { command: "number-suite:process-folder-or-vault", files: records.map(({ file }) => file.path), preview: second.summary, canceledWithoutWrites: true, applied, restoredExactly: true };
}

export async function folderNodesAlbumProbe(app) {
  const doc = app.workspace.containerEl.ownerDocument;
  const win = doc.defaultView;
  const until = async (name, read) => {
    for (let i = 0; i < 150; i++) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw Error("Timed out waiting for " + name);
  };
  const root = "QA-FolderAlbum-" + Date.now();
  const folder = await app.vault.createFolder(root);
  const source = "# Album\n\nTemporary Folder Nodes host test.\n";
  const note = await app.vault.create(root + "/" + root + ".md", source);
  const png = Uint8Array.from(win.atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN9sAAAAASUVORK5CYII="), ch => ch.charCodeAt(0)).buffer;
  const names = ["Card10.png", "Card2.png", "Card1.png"];
  const imageFiles = [];
  for (const name of names) imageFiles.push(await app.vault.createBinary(folder.path + "/" + name, png));
  const leaf = app.workspace.getLeaf(true);
  await leaf.openFile(note);
  if (!app.commands.executeCommandById("folder-nodes:open-contents")) throw Error("Missing Contents command");
  const view = await until("album with three pictures", () => {
    const contents = app.workspace.getLeavesOfType("folder-nodes-contents")[0]?.view.contentEl;
    return contents?.querySelectorAll(".folder-nodes-album-card").length === 3 && contents;
  });
  const find = (k) => Array.from(view.querySelectorAll("[data-folder-nodes-focus-key]")).find(el => el.dataset.folderNodesFocusKey === k);
  find("album:sort").click();
  const menu = await until("sort menu", () => Array.from(doc.querySelectorAll(".menu")).find(el => el.getBoundingClientRect().width && el.querySelectorAll(".menu-item").length >= 4));
  menu.querySelectorAll(".menu-item")[1].click();
  const ordered = ["Card1.png","Card2.png","Card10.png"];
  await until("ascending natural name order", () => JSON.stringify([...view.querySelectorAll(".folder-nodes-album-card")].map(el => el.getAttribute("aria-label"))) === JSON.stringify(ordered));
  find("header:selection").click();
  const path = (name) => "media:" + root + "/" + name;
  find(path(ordered[0])).click();
  find(path(ordered[2])).dispatchEvent(new win.MouseEvent("click", { shiftKey:true, bubbles:true, cancelable:true }));
  const selected = await until("three selected media", () => {
    const found = [...view.querySelectorAll('.folder-nodes-album-card[aria-pressed="true"]')].map(el => el.getAttribute("aria-label"));
    return JSON.stringify(found) === JSON.stringify(ordered) && found;
  });
  const actual = await Promise.all(imageFiles.map(file => app.vault.readBinary(file)));
  if ((await app.vault.read(note)) !== source || actual.some(b => (new Uint8Array(b)).some((v,i) => v !== (new Uint8Array(png))[i]) || b.byteLength !== png.byteLength)) throw Error("Album navigation changed a source file");
  const copyAction = find("album:copy");
  return { command:"folder-nodes:open-contents", root, ordered, selected, originalsPreserved:true, copyActionPresent:Boolean(copyAction && !copyAction.disabled) };
}
