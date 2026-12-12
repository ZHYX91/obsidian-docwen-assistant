/**
 * Inject runGraphTableHostProbes.toString() into the disposable Obsidian renderer.
 * The existing desktop input driver must handle desktopProbeInput ===
 * "graph-table-paste": bring that target to front, mark the phase sent, then
 * dispatch trusted Control+V keyDown/keyUp (modifiers: 2, key: "v", code: "KeyV",
 * windowsVirtualKeyCode: 86). No plugin internals or fake Vault are used.
 */
export async function runGraphTableHostProbes(app, { screenshot, paint }) {
  const checks = [];
  const failures = [];
  let graphFit = null;
  const pause = ms => new Promise(resolve => window.setTimeout(resolve, ms));
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const until = async (read, label, timeout = 15000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = await read();
      if (value) return value;
      await pause(75);
    }
    throw new Error("Timed out: " + label);
  };
  const run = async (label, action) => {
    try { await action(); checks.push(label); }
    catch (error) { failures.push(label + ": " + String(error)); }
  };
  const root = "Graph acceptance " + Date.now();
  await app.vault.createFolder(root);
  const rootNote = await app.vault.create(root + "/" + root + ".md", "# Host graph acceptance\n\nOriginal witness.\n");
  const leaf = app.workspace.getLeaf(true);
  const open = async file => {
    await leaf.openFile(file, { active: true, state: { mode: "source" } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await until(() => leaf.view.editor && leaf.view.file === file, "source editor ownership");
    return leaf.view.editor;
  };
  const submitPrompt = async value => {
    const modal = await until(() => [...document.querySelectorAll(".modal")].find(element =>
      element.querySelector("input[type=text]") && element.querySelector("button.mod-cta")), "node prompt");
    const input = modal.querySelector("input[type=text]");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    modal.querySelector("button.mod-cta").click();
    await until(() => !modal.isConnected, "node operation completion");
  };
  await run("Folder Nodes: create child and change parent through real command dialogs", async () => {
    await open(rootNote);
    check(app.commands.executeCommandById("folder-nodes:create-child-node"), "create command unavailable");
    await submitPrompt("Child");
    const child = await until(() => app.vault.getFileByPath(root + "/Child/Child.md"), "canonical child pair");
    const childBody = await app.vault.read(child);
    const destinationPath = root + "/Destination";
    await app.vault.createFolder(destinationPath);
    await app.vault.create(destinationPath + "/Destination.md", "# Destination\n");
    await open(child);
    check(app.commands.executeCommandById("folder-nodes:move-node"), "move command unavailable");
    await submitPrompt(destinationPath);
    const moved = await until(() => app.vault.getFileByPath(destinationPath + "/Child/Child.md"), "moved canonical child pair");
    check(!app.vault.getAbstractFileByPath(root + "/Child"), "old child folder remained");
    check(await app.vault.read(moved) === childBody, "move changed original note content");
    check(await app.vault.read(rootNote) === "# Host graph acceptance\n\nOriginal witness.\n", "move modified original parent content");
  });
  await run("Folder Nodes: graph command renders synthetic nodes and native controls", async () => {
    await open(rootNote);
    check(app.commands.executeCommandById("folder-nodes:open-node-graph-subtree"), "graph command unavailable");
    const graph = await until(() => app.workspace.getLeavesOfType("folder-nodes-node-graph")[0], "graph view");
    await until(() => [...graph.view.contentEl.querySelectorAll("[data-node-path]")].some(element =>
      element.dataset.nodePath === root), "synthetic graph node");
    await until(() => app.workspace.activeLeaf === graph, "completed graph activation");
    const doc = graph.view.contentEl.ownerDocument;
    await paint(doc);
    await until(() => ![...doc.querySelectorAll(".notice")].some(notice =>
      notice.getBoundingClientRect().width > 0), "prior feedback to leave the graph screenshot", 10000);
    const fit = graph.view.contentEl.querySelector("[data-node-graph-action=fit]");
    check(fit && !fit.disabled, "graph fit control unavailable");
    fit.click();
    check(graph.view.contentEl.getBoundingClientRect().width > 0, "graph view is not rendered");
    await paint(doc);
    const canvas = await until(() => {
      const current = graph.view.contentEl.querySelector(".folder-nodes-node-graph-canvas");
      return current?.style.transform.startsWith("scale(") ? current : null;
    }, "rendered graph fit transform");
    graphFit = {
      zoom: graph.view.contentEl.querySelector("[data-node-graph-action=zoom-reset]").textContent,
      transform: canvas.style.transform,
      nodes: [...canvas.querySelectorAll("[data-node-path]")].map(element => element.dataset.nodePath),
    };
    await screenshot("folder-node-graph", doc);
  });
  await run("Folder Nodes: set an image as the node visual through the real Contents album menu", async () => {
    const image = await app.vault.create(root + "/menu-cover.svg",
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#3669ad"/></svg>');
    await open(rootNote);
    check(app.commands.executeCommandById("folder-nodes:open-contents"), "contents command unavailable");
    const contents = await until(() => app.workspace.getLeavesOfType("folder-nodes-contents")[0], "Contents view for image assignment");
    const card = await until(() => [...contents.view.contentEl.querySelectorAll(".folder-nodes-album-card")]
      .find(item => item.dataset.folderNodesFocusKey === "media:" + image.path), "cover image album card");
    card.scrollIntoView({ block: "nearest" });
    const rect = card.getBoundingClientRect();
    check(rect.width > 0 && rect.height > 0, "cover image album card is not visible");
    window.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, button: "right" };
    await until(() => window.desktopProbePointer === null, "trusted album context-menu right click");
    const action = await until(() => [...document.querySelectorAll(".menu-item")].find(item =>
      item.querySelector(".menu-item-title")?.textContent.trim() === "Use as current node icon"),
    "Use as current node icon menu item");
    action.click();
    const icon = await until(() => {
      const value = app.metadataCache.getFileCache(rootNote)?.frontmatter?.icon;
      return typeof value === "string" && value.includes("menu-cover.svg") ? value : null;
    }, "saved node image link");
    check(app.metadataCache.getFirstLinkpathDest("menu-cover.svg", rootNote.path) === image,
      "saved visual does not resolve to the selected image");
    check((await app.vault.read(rootNote)).includes(icon), "node note did not persist the selected image link");
    check(app.vault.getAbstractFileByPath(image.path) === image, "setting the visual changed the source image");
  });
  await run("Folder Nodes: album copy uses the real separate window clipboard", async () => {
    await app.vault.create(root + "/witness.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#3669ad"/></svg>');
    await open(rootNote);
    check(app.commands.executeCommandById("folder-nodes:open-contents"), "contents command unavailable");
    const contents = await until(() => app.workspace.getLeavesOfType("folder-nodes-contents")[0], "contents view");
    await until(() => contents.view.contentEl.querySelector('[data-folder-nodes-focus-key="album:copy"]'), "album copy button");
    let separate;
    try {
      app.workspace.moveLeafToPopout(contents);
      await until(() => contents.view.contentEl.ownerDocument !== document && contents.view.contentEl.isConnected, "contents pop-out");
      separate = contents.view.contentEl.ownerDocument.defaultView;
      separate.focus();
      const clipboard = separate.navigator.clipboard;
      await clipboard.writeText("before-album-copy");
      contents.view.contentEl.querySelector('[data-folder-nodes-focus-key="album:copy"]').click();
      const text = await until(async () => {
        const value = await clipboard.readText();
        return value.includes("witness.svg") ? value : null;
      }, "pop-out album clipboard");
      check(text.includes("![[") || text.includes("!["), "default image embeds were not copied");
    } finally { if (separate && !separate.closed) separate.close(); }
  });
  await run("Link Integrity: current-note diagnosis follows real incremental metadata changes", async () => {
    const target = "Host missing target 317592";
    const original = "# Link source\n\n[[" + target + "]]\n";
    const source = await app.vault.create(root + "/Link source.md", original);
    const events = [];
    const record = (name, file) => {
      events.push({ name, path: file?.path ?? null, time: Date.now() });
      if (events.length > 30) events.shift();
    };
    const subscriptions = [
      [app.workspace, app.workspace.on("active-leaf-change", current => record("active-leaf", current?.view?.file))],
      [app.metadataCache, app.metadataCache.on("changed", file => record("metadata-changed", file))],
      [app.metadataCache, app.metadataCache.on("resolve", file => record("metadata-resolve", file))],
      [app.metadataCache, app.metadataCache.on("resolved", () => record("metadata-resolved"))],
    ];
    let sidebar;
    let phase = "open sidebar";
    try {
      await open(source);
      check(app.commands.executeCommandById("link-integrity:open-results"), "results command unavailable");
      sidebar = await until(() => app.workspace.getLeavesOfType("link-integrity-results")[0], "link sidebar");
      // onOpen renders its tablist before awaiting the index. activateView only
      // reveals the sidebar after that promise, so a tablist alone is not an
      // activation-completion signal and can steal focus from an early command.
      await until(() => app.workspace.activeLeaf === sidebar &&
        sidebar.view.contentEl.querySelector('[role=tablist]'), "completed link sidebar activation");
      sidebar.view.contentEl.querySelector('[data-sidebar-tab="broken-links"]').click();
      const waitForResult = async expectedMissing => {
        phase = expectedMissing ? "missing target indexed" : "new target incrementally resolved";
        let stableSince = 0;
        let previousCache;
        await until(() => {
          const cache = app.metadataCache.getFileCache(source);
          const resolved = app.metadataCache.getFirstLinkpathDest(target, source.path);
          const publicMissing = (app.metadataCache.unresolvedLinks?.[source.path]?.[target] ?? 0) > 0;
          const known = /^\d+$/u.test(sidebar.view.contentEl.querySelector(
            '[data-sidebar-tab="broken-links"] .link-integrity-tab-count')?.textContent ?? "");
          const found = [...sidebar.view.contentEl.querySelectorAll(".link-integrity-result-main")]
            .some(button => (button.textContent + " " + button.getAttribute("aria-label")).includes(target));
          const ready = cache?.links?.some(link => link.link === target) && known &&
            !sidebar.view.contentEl.querySelector(".link-integrity-status-row") &&
            (resolved === null) === expectedMissing && publicMissing === expectedMissing && found === expectedMissing;
          if (!ready || cache !== previousCache) stableSince = 0;
          previousCache = cache;
          if (ready && !stableSince) stableSince = Date.now();
          return ready && Date.now() - stableSince >= 300;
        }, phase);
      };
      const diagnosis = async expectedMissing => {
        await waitForResult(expectedMissing);
        await open(source);
        leaf.view.editor.focus();
        await until(() => app.workspace.activeLeaf === leaf && leaf.view.getMode() === "source", "focused source editor");
        phase = "one current-note command missing=" + expectedMissing;
        check(app.commands.executeCommandById("link-integrity:broken-links-current-note"), "current-note command unavailable");
        const dialog = await until(() => leaf.view.containerEl.ownerDocument.querySelector(
          ".link-integrity-body-diagnostics"), "current-note dialog");
        const hints = [...dialog.querySelectorAll(".link-integrity-body-diagnostic")];
        const found = hints.some(button => button.textContent.includes(target));
        // A ready empty result has its explanation and the explicit empty-state
        // paragraph. A pending result only has its help paragraph; it cannot pass.
        const readyEmpty = hints.length === 0 && dialog.querySelectorAll("p").length === 2;
        check(expectedMissing ? found : readyEmpty,
          "Current-note diagnosis is not ready with expected missing=" + expectedMissing + ": " + dialog.textContent);
        dialog.querySelector("button").click();
      };
      await diagnosis(true);
      await app.vault.create(root + "/" + target + ".md", "# New target\n");
      await diagnosis(false);
      check(await app.vault.read(source) === original, "diagnosis changed source");
    } catch (error) {
      throw new Error(String(error) + " " + JSON.stringify({ phase, sourcePath: source.path,
        activeView: app.workspace.activeLeaf?.view?.getViewType(),
        activePath: app.workspace.activeLeaf?.view?.file?.path,
        mode: leaf.view.getMode?.(),
        sidebar: sidebar?.view.contentEl.textContent?.slice(0, 1500), events }));
    } finally {
      for (const [emitter, reference] of subscriptions) emitter.offref(reference);
    }
  });
  await run("Structural Tables: trusted native HTML paste preserves plain text and exact undo/redo", async () => {
    const original = "Before witness 317592\n\nOriginal selection\n\nAfter witness 317592\n";
    const source = await app.vault.create(root + "/Paste source.md", original);
    const editor = await open(source);
    const html = "<ol start=3><li><table><tr><td>First</td></tr></table></li></ol>";
    const plain = "3. First";
    editor.setSelection(editor.offsetToPos(0), editor.offsetToPos(original.length));
    editor.focus(); window.focus();
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([plain], { type: "text/plain" }),
    })]);
    window.desktopProbeInput = "graph-table-paste";
    await until(() => editor.getValue() === plain, "native semantic plain fallback");
    editor.undo();
    await until(() => editor.getValue() === original, "exact native undo");
    editor.redo();
    await until(() => editor.getValue() === plain, "exact native redo");
    editor.undo();
    await leaf.view.save();
    check(await app.vault.read(source) === original, "restored source did not persist exactly");
  });
  return { checks, failures, fixtureRoot: root, graphFit };
}
