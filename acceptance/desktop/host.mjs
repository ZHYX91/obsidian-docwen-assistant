import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const work = path.join(process.env.RUNNER_TEMP, "obsidian-desktop-check");
const projects = JSON.parse(await readFile(new URL("./projects.json", import.meta.url), "utf8"));
const executable = path.join(process.env.RUNNER_TEMP, "obsidian-release/opt/Obsidian/obsidian");
const runtime = spawn(executable, [
  "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=9222", "--user-data-dir=" + path.join(work, "profile"),
], { stdio: ["ignore", "pipe", "pipe"] });
let diagnostic = "";
for (const stream of [runtime.stdout, runtime.stderr]) stream.on("data", chunk => {
  diagnostic = (diagnostic + chunk.toString()).slice(-8000);
});

async function runInVault({ ids, outputDirectory }) {
  const app = globalThis.app;
  const delay = ms => new Promise(resolve => window.setTimeout(resolve, ms));
  const check = (value, message) => { if (!value) throw new Error(message); };
  const until = async (read, label, milliseconds = 30000) => {
    const start = Date.now();
    while (Date.now() - start < milliseconds) {
      const value = read();
      if (value) return value;
      await delay(100);
    }
    throw new Error("Timed out waiting for " + label);
  };
  const checks = [];
  await app.plugins.setEnable(true);
  for (const id of ids) {
    check(app.plugins.plugins[id], "Plugin was not loaded: " + id);
    check(app.plugins.enabledPlugins.has(id), "Plugin was not enabled: " + id);
  }
  checks.push("all seven plugin instances loaded together");
  app.setting.open();
  for (const id of ids) {
    const tab = app.setting.openTabById(id);
    await until(() => tab && tab.containerEl.isConnected && tab.containerEl.textContent.trim().length > 0, "settings for " + id, 5000);
  }
  app.setting.close();
  checks.push("all seven real settings pages rendered");
  const source = app.vault.getFileByPath("Desktop check.md");
  check(source, "Missing disposable Markdown note");
  const editing = app.workspace.getLeaf(true);
  await editing.openFile(source, { active: true, state: { mode: "source" } });
  app.workspace.setActiveLeaf(editing, { focus: true });
  const old = editing.view.editor.getValue();
  check(old.includes("317592"), "Unexpected initial editor buffer");
  const changed = old + "\nWitness from the Obsidian editor.\n";
  editing.view.editor.setValue(changed);
  await editing.view.save();
  check((await app.vault.read(source)) === changed, "Renderer editor changes did not persist to Vault");
  checks.push("Markdown editor transaction persisted to the vault");
  check(app.commands.executeCommandById("chrono-notes:open-calendar"), "Chrono command unavailable");
  const calendar = await until(() => app.workspace.getLeavesOfType("chrono-notes-calendar")[0], "calendar command");
  await until(() => calendar.view.contentEl.querySelector("button"), "calendar content");
  const popout = app.workspace.moveLeafToPopout(calendar);
  check(popout, "Host did not allocate a pop-out");
  const content = calendar.view.contentEl;
  await until(() => content.ownerDocument !== document && content.isConnected, "calendar moved to separate document");
  const popWindow = content.ownerDocument.defaultView;
  check(popWindow && popWindow !== window, "Calendar remained in main window");
  const button = await until(() => content.querySelector("button:not(:disabled)"), "calendar button in pop-out");
  button.focus();
  check(content.ownerDocument.activeElement === button, "Pop-out calendar button lost focus");
  checks.push("Chrono command opened calendar and keyboard focus moved to a real secondary window");
  popWindow.close();
  await until(() => popWindow.closed, "pop-out close");
  check(app.plugins.plugins["chrono-notes"], "Closing the pop-out unloaded Chrono");
  const assistant = app.plugins.plugins["docwen-assistant"];
  check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Assistant command unavailable");
  await until(() => app.workspace.getLeavesOfType("docwen-proofread-view").some(leaf =>
    leaf.view.contentEl.isConnected && leaf.view.contentEl.querySelector("button")), "Assistant sidebar");
  checks.push("Assistant command opened its populated sidebar after closing the pop-out");
  const sourceInput = {
    path: app.vault.adapter.getFullPath(source.path), kind: "document", role: "source",
    logicalPath: source.path, mediaType: "text/markdown",
  };
  const result = await assistant.docwen.convert({
    sourceInput, inputs: [sourceInput], outputDirectory, target: "docx",
    capabilityId: "convert.markdown_source.to_docx",
  });
  check(result.output && result.bundleId, "DOCX conversion did not deliver a bundle");
  checks.push("installed Assistant conversion client delivered a real Core DOCX from the saved note");
  return { checks, output: result.output };
}

async function remote(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const pending = new Map();
  let serial = 0;
  socket.addEventListener("message", event => {
    const data = JSON.parse(event.data);
    const handler = pending.get(data.id);
    if (!handler) return;
    pending.delete(data.id);
    if (data.error) handler.reject(new Error(data.error.message));
    else handler.resolve(data.result);
  });
  socket.addEventListener("close", () => {
    for (const { reject } of pending.values()) reject(new Error("Desktop DevTools session closed"));
    pending.clear();
  });
  return {
    close: () => socket.close(),
    async evaluate(expression) {
      const id = ++serial;
      const result = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    },
  };
}

let session;
try {
  const deadline = Date.now() + 90000;
  let pages = [];
  while (!session && Date.now() < deadline) {
    if (runtime.exitCode !== null) throw new Error("Obsidian exited with " + runtime.exitCode);
    try { pages = await (await fetch("http://127.0.0.1:9222/json/list")).json(); } catch { /* Booting. */ }
    for (const page of pages.filter(page => page.type === "page" && page.webSocketDebuggerUrl)) {
      const candidate = await remote(page.webSocketDebuggerUrl);
      if (await candidate.evaluate("Boolean(globalThis.app?.workspace?.layoutReady)")) { session = candidate; break; }
      candidate.close();
    }
    if (!session) await delay(400);
  }
  assert.ok(session, "No ready vault renderer. Pages: " + pages.map(page => page.url).join(", "));
  const args = { ids: Object.keys(projects), outputDirectory: path.join(work, "exports") };
  const result = await session.evaluate("(" + runInVault.toString() + ")(" + JSON.stringify(args) + ")");
  assert.equal(path.dirname(result.output), args.outputDirectory);
  const inspect = spawnSync("python3", ["-c", [
    "import sys, zipfile, xml.etree.ElementTree as ET",
    "with zipfile.ZipFile(sys.argv[1]) as document: root = ET.fromstring(document.read('word/document.xml'))",
    "text = ''.join(n.text or '' for n in root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t'))",
    "assert '317592' in text and 'Witness from the Obsidian editor.' in text",
  ].join("\n"), result.output], { encoding: "utf8" });
  assert.equal(inspect.status, 0, inspect.stderr);
  console.log(JSON.stringify({ passed: [...result.checks, "reopened the delivered DOCX and verified both editor witnesses"] }));
} catch (error) {
  console.error(diagnostic);
  throw error;
} finally {
  session?.close();
  runtime.kill();
}
