export async function folderRootMenuProbe(app) {
  const wait = async (label, read) => {
    for (let attempt = 0; attempt < 140; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw new Error('Timed out waiting for ' + label);
  };
  const vaultName = app.vault.getName();
  const name = 'QA-FolderMenus-' + Date.now();
  const folder = await app.vault.createFolder(name);
  const childNote = await app.vault.create(folder.path + '/' + name + '.md', '# Menu check\n');
  const rootNotePath = vaultName + '.md';
  const rootNote = app.vault.getAbstractFileByPath(rootNotePath) ?? await app.vault.create(rootNotePath, '# Root\n');
  const leaf = app.workspace.getLeaf(true);
  const result = { rootPath: app.vault.getRoot().path, rootBasename: app.vault.getRoot().name, vaultName };
  const before = await Promise.all([rootNote, childNote].map(note => app.vault.read(note)));
  for (const [key, note, displayName] of [['root',rootNote,vaultName],['child',childNote,name]]) {
    await leaf.openFile(note);
    app.workspace.setActiveLeaf(leaf, { focus:true });
    if (!app.commands.executeCommandById('folder-nodes:open-contents')) throw Error('Folder Nodes contents command unavailable');
    const view = await wait(key + ' Node Contents', () => {
      const pane = app.workspace.getLeavesOfType('folder-nodes-contents')[0]?.view.contentEl;
      return pane?.querySelector('.folder-nodes-current-title')?.textContent === displayName &&
        pane.querySelector('button[data-folder-nodes-focus-key="header:menu"]') && pane;
    });
    const menu = view.querySelector('button[data-folder-nodes-focus-key="header:menu"]');
    const label = menu.getAttribute('aria-label') || '';
    if (!label.includes(displayName)) throw Error(key + ' has an incomplete menu name: ' + JSON.stringify({displayName,label}));
    result[key] = {heading:view.querySelector('.folder-nodes-current-title').textContent,label};
  }
  const after = await Promise.all([rootNote, childNote].map(note => app.vault.read(note)));
  if (before.some((v,i) => v !== after[i])) throw Error('Navigation changed a source note');
  return result;
}
