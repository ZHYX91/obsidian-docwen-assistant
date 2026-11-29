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
  const failures = [];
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
  check(app.commands.executeCommandById("chrono-notes:open-daily-note"), "Daily note command unavailable");
  const daily = await until(() => app.vault.getMarkdownFiles().find(file => /^Daily\/\d{4}-\d{2}-\d{2}\.md$/u.test(file.path)), "daily note creation");
  check(await app.vault.adapter.exists(daily.path), "Daily note did not reach disk");
  checks.push("Chrono daily-note command created a new Markdown file in the real vault");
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
  let popWindow;
  try {
  const weekControl = await until(() => Array.from(calendar.view.contentEl.querySelectorAll("button"))
    .find(control => control.textContent.trim() === "Week"), "week mode button");
  weekControl.click();
  await until(() => calendar.view.contentEl.querySelector('button[aria-label^="Choose a week:"]'), "week mode");
  const before = calendar.view.contentEl.querySelector('button[aria-label^="Choose a week:"]');
  before.focus(); before.click();
  await until(() => calendar.view.contentEl.querySelector('[role="dialog"]'), "week selector in main window", 4000);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await until(() => !calendar.view.contentEl.querySelector('[role="dialog"]'), "main selector dismisses", 4000);
  checks.push("week selector opens and closes in the original main window");
  const opened = new Promise(resolve => {
    const ref = app.workspace.on("window-open", (_host, win) => { app.workspace.offref(ref); resolve(win); });
  });
  const popout = app.workspace.moveLeafToPopout(calendar);
  check(popout, "Host did not allocate a pop-out");
  const content = calendar.view.contentEl;
  await until(() => content.ownerDocument !== document && content.isConnected, "calendar moved to separate document");
  popWindow = await Promise.race([opened, delay(5000).then(() => { throw new Error("Missing host window-open"); })]);
  check(popWindow === content.ownerDocument.defaultView, "Mismatched pop-out document");
  popWindow.focus();
  await new Promise(resolve => popWindow.requestAnimationFrame(() => popWindow.requestAnimationFrame(resolve)));
  check(popWindow && popWindow !== window, "Calendar remained in main window");
  const button = await until(() => content.querySelector("button:not(:disabled)"), "calendar button in pop-out");
  button.focus();
  check(content.ownerDocument.activeElement === button, "Pop-out calendar button lost focus");
  const pickerTrigger = await until(() => content.querySelector('button[aria-label^="Choose a week:"]'), "week selector in pop-out");
  const events = [];
  for (const name of ["pointerdown","pointerup","click","focusin","focusout","keydown"]) {
    content.ownerDocument.addEventListener(name, event => {
      const label = event.target?.getAttribute?.("aria-label") ?? event.target?.className;
      if (events.length < 45) events.push([name, String(label).slice(0,85), event.isTrusted]);
    }, true);
  }
  const changes = new popWindow.MutationObserver(items => {
    for (const item of items) if (item.type === "attributes" && events.length < 45) {
      events.push(["expanded", item.oldValue, item.target.getAttribute("aria-expanded")]);
    }
  });
  changes.observe(content, { attributes: true, attributeOldValue: true, subtree: true, attributeFilter: ["aria-expanded"] });
  pickerTrigger.scrollIntoView({ block: "center" });
  pickerTrigger.focus();
  popWindow.desktopProbeInput = "pointer";
  const selectorDialog = () => content.querySelector('.chrono-notes-week-picker-popover, [role="dialog"]');
  try {
    await until(selectorDialog, "week selector dialog", 13000);
  } catch (error) {
    throw new Error(error.message + " " + JSON.stringify({
      triggerLabel: pickerTrigger.getAttribute("aria-label"), expanded: pickerTrigger.getAttribute("aria-expanded"),
      triggerConnected: pickerTrigger.isConnected, active: content.ownerDocument.activeElement?.className,
      focused: content.ownerDocument.hasFocus(), events,
      box: pickerTrigger.getBoundingClientRect().toJSON(), live: calendar.view.contentEl === content,
      driver: popWindow.desktopProbeInput, documents: [document.title, content.ownerDocument.title],
      mainDialogs: document.querySelectorAll('[role="dialog"]').length,
      popDialogs: content.ownerDocument.querySelectorAll('[role="dialog"]').length,
      weekButtons: [...content.querySelectorAll('[aria-haspopup="dialog"]')].map(node => [node.getAttribute("aria-label"), node.getAttribute("aria-expanded")]),
    }));
  }
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await delay(75);
  check(content.ownerDocument.querySelector('[role="dialog"]'), "Main-window Escape dismissed a pop-out dialog");
  popWindow.desktopProbeInput = "escape";
  await until(() => !content.ownerDocument.querySelector('[role="dialog"]'), "pop-out Escape dismisses its own picker");
  check(content.ownerDocument.activeElement === pickerTrigger, "Picker did not restore focus to its own window");
  checks.push("Chrono migrated to a real pop-out; only pop-out Escape closed its week selector and restored focus");
  changes.disconnect();
  } catch (error) {
    failures.push(String(error));
  } finally {
    if (popWindow && !popWindow.closed) {
      popWindow.close();
      await until(() => popWindow.closed, "pop-out close");
    }
  }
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
  const clipNote = app.vault.getFileByPath("Clipboard.md");
  await editing.openFile(clipNote, { active: true, state: { mode: "source" } });
  app.workspace.setActiveLeaf(editing, { focus: true });
  editing.view.editor.setCursor({ line: 2, ch: 3 });
  editing.view.editor.focus();
  window.focus();
  check(app.commands.executeCommandById("structural-tables:copy-current-table-as-html"), "Structural Tables HTML copy unavailable");
  return { checks, failures, output: result.output };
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
  function call(method, params = {}) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return {
    call, close: () => socket.close(),
    async evaluate(expression) {
      const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    },
  };
}

async function drivePopout(stopped) {
  let driver;
  try {
    while (!stopped()) {
      if (!driver) {
        const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
        for (const page of pages.filter(p => p.type === "page" && p.webSocketDebuggerUrl)) {
          const candidate = await remote(page.webSocketDebuggerUrl);
          if (await candidate.evaluate("globalThis.desktopProbeInput === 'pointer'")) { driver = candidate; break; }
          candidate.close();
        }
      }
      if (driver) {
        const phase = await driver.evaluate("globalThis.desktopProbeInput");
        if (phase === "pointer") {
          await driver.call("Page.bringToFront");
          const point = await driver.evaluate(`(() => {
            const r = document.querySelector('button[aria-label^="Choose a week:"]').getBoundingClientRect();
            globalThis.desktopProbeInput = 'sent pointer';
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          })()`);
          await driver.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
          for (const type of ["mousePressed","mouseReleased"]) {
            await driver.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
          }
        } else if (phase === "escape") {
          await driver.evaluate("globalThis.desktopProbeInput = 'sent Escape'");
          for (const type of ["keyDown","keyUp"]) {
            await driver.call("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          }
          return;
        }
      }
      await delay(120);
    }
  } finally { driver?.close(); }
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
  let done = false;
  const driver = drivePopout(() => done).catch(error => console.error("Pop-out input driver:", error.message));
  const result = await session.evaluate("(" + runInVault.toString() + ")(" + JSON.stringify(args) + ")").finally(() => { done = true; });
  await driver;
  console.log(JSON.stringify({ completed: result.checks, failures: result.failures }));
  assert.equal(path.dirname(result.output), args.outputDirectory);
  const inspect = spawnSync("python3", ["-c", [
    "import sys, zipfile, xml.etree.ElementTree as ET",
    "with zipfile.ZipFile(sys.argv[1]) as document: root = ET.fromstring(document.read('word/document.xml'))",
    "text = ''.join(n.text or '' for n in root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t'))",
    "assert '317592' in text and 'Witness from the Obsidian editor.' in text",
  ].join("\n"), result.output], { encoding: "utf8" });
  assert.equal(inspect.status, 0, inspect.stderr);
  const externalRead = type => spawnSync("xclip", ["-selection", "clipboard", "-out", "-target", type], {
    encoding: "utf8", timeout: 3500,
  }).stdout ?? "";
  let plain = "", html = "";
  for (let attempt = 0; attempt < 50; attempt++) {
    plain = externalRead("UTF8_STRING");
    html = externalRead("text/html");
    if (plain.includes("Καφές") && html.includes("Καφές")) break;
    await delay(100);
  }
  assert.ok(plain.includes("文本") && plain.includes("🪴") && plain.includes("\n"), "external X11 reader did not receive multiline Unicode plain text");
  assert.ok(/<table[\s>]/iu.test(html) && html.includes("文本") && html.includes("🪴"), "external X11 reader did not receive table HTML");
  const externalText = "External X11 owner\n另一行 Καφές 🪴";
  const owner = spawn("xclip", ["-selection", "clipboard", "-in", "-target", "UTF8_STRING", "-quiet"], { stdio: ["pipe", "ignore", "ignore"] });
  try {
    owner.stdin.end(externalText);
    for (let attempt = 0; attempt < 30 && externalRead("UTF8_STRING") !== externalText; attempt++) await delay(100);
    const fromSystem = await session.evaluate("Promise.race([navigator.clipboard.readText(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Clipboard read timed out')),6000))])");
    assert.equal(fromSystem, externalText, "Obsidian did not read the externally owned X11 clipboard");
  } finally { owner.kill(); }
  console.log(JSON.stringify({ passed: [...result.checks, "reopened the delivered DOCX and verified both editor witnesses",
    "Structural Tables HTML copy exported Unicode plain text and HTML to xclip; Obsidian read multiline Unicode from xclip"] }));
  assert.deepEqual(result.failures, []);
} catch (error) {
  console.error(diagnostic);
  throw error;
} finally {
  session?.close();
  runtime.kill();
}
