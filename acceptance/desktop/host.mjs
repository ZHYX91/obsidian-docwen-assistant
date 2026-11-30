import { verifyVisiblePasteAndUndo } from "./paste-probe.mjs";
import { captureNarrowDarkSettings, captureSurface } from "./visual-probes.mjs";
import { folderRootMenuProbe } from "./folder-root-probe.mjs";
import { numberSuiteBatchProbe, folderNodesAlbumProbe } from "./number-folder-probes.mjs";
import { probePropertyAndCurrentLinks } from "./property-link-probes.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, symlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const work = path.join(process.env.RUNNER_TEMP, "obsidian-desktop-check");
const peers = JSON.parse(await readFile(new URL("./projects.json", import.meta.url), "utf8"));
const executable = path.join(process.env.RUNNER_TEMP, "obsidian-release/opt/Obsidian/obsidian");
const runtime = spawn(executable, [
  "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=9222", "--user-data-dir=" + path.join(work, "profile"),
], { stdio: ["ignore", "pipe", "pipe"] });
let launchError;
runtime.once("error", error => { launchError = error; });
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
    const displayed = [...document.querySelectorAll(".modal, .prompt, .notice")]
      .filter(el => el.getBoundingClientRect().width > 0)
      .map(el => el.innerText?.trim().slice(0, 350));
    throw new Error("Timed out waiting for " + label + " " + JSON.stringify({
      phase: window.desktopProbeInput, displayed, active: document.activeElement?.outerHTML?.slice(0, 150),
    }));
  };
  async function capture(name, owner = window) {
    await new Promise(resolve => owner.requestAnimationFrame(() => owner.requestAnimationFrame(resolve)));
    owner.desktopScreenshot = name;
    await until(() => owner.desktopScreenshot === null, "capture " + name, 15000);
  }
  const checks = [];
  const failures = [];
  // A new vault with community plugins opens Obsidian's official trust dialog.
  // Let the host enable the seven local builds through its normal first-run action.
  const trust = await until(() => Array.from(document.querySelectorAll(".modal button"))
    .find(button => button.textContent.trim() === "Trust author and enable plugins"), "fixture vault trust prompt");
  trust.click();
  await until(() => !trust.isConnected && app.setting.activeTab?.id === "community-plugins",
    "host to finish enabling plugins and open community settings");
  await until(() => ids.every(id => app.plugins.plugins[id]), "all trusted plugins to finish loading");
  checks.push("confirmed the official first-run prompt for the disposable vault");
  for (const id of ids) {
    check(app.plugins.plugins[id], "Plugin was not loaded: " + id);
    check(app.plugins.enabledPlugins.has(id), "Plugin was not enabled: " + id);
  }
  checks.push("all seven plugin instances loaded together");
  for (const id of ids) {
    const tab = app.setting.openTabById(id);
    await until(() => tab && tab.containerEl.isConnected && tab.containerEl.textContent.trim().length > 0, "settings for " + id, 5000);
  }
  app.setting.close();
  const visibleModal = () => [...document.querySelectorAll(".modal-container")].reverse()
    .find(node => node.getBoundingClientRect().width > 0 && getComputedStyle(node).visibility !== "hidden");
  const describeModal = modal => JSON.stringify({
    title: modal.querySelector(".modal-title")?.textContent.trim(),
    buttons: [...modal.querySelectorAll("button")].map(button => button.textContent.trim()),
  });
  const onboarding = visibleModal();
  if (onboarding) {
    const title = onboarding.querySelector(".modal-title")?.textContent.trim();
    const dismiss = [...onboarding.querySelectorAll("button")].find(button => button.textContent.trim() === "Got it");
    check(title === "Quick Start with Chrono Notes" && dismiss, "Unexpected startup dialog: " + describeModal(onboarding));
    dismiss.click();
    await until(() => !onboarding.isConnected, "Chrono first-run guide dismissal", 4000);
    checks.push("dismissed the Chrono first-run guide through its Got it button");
  }
  const remaining = visibleModal();
  if (remaining) throw new Error("Unexpected remaining startup dialog: " + describeModal(remaining));
  checks.push("all seven real settings pages rendered");
  app.setting.open();
  for (const id of ids) {
    const tab = app.setting.openTabById(id);
    await until(() => tab?.containerEl.isShown() && tab.containerEl.textContent.trim(), "visible settings " + id);
    if (id === "docwen-assistant") {
      const status = await until(() => tab.containerEl.querySelector(".docwen-settings-status-valid"), "connected status");
      const drawn = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      function sample(color) {
        drawn.fillStyle = color;
        drawn.fillRect(0, 0, 1, 1);
        return Array.from(drawn.getImageData(0, 0, 1, 1).data).slice(0, 3);
      }
      const chain = [];
      for (let el = status; el; el = el.parentElement) chain.push(getComputedStyle(el).backgroundColor);
      sample("white");
      for (const color of chain.reverse()) sample(color);
      const background = sample("transparent");
      const foreground = sample(getComputedStyle(status).color);
      function luminance(channels) {
        const linear = channels.map(value => {
          const v = value / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
      }
      const values = [luminance(background), luminance(foreground)].sort((a, b) => a - b);
      const ratio = (values[1] + 0.05) / (values[0] + 0.05);
      check(ratio >= 4.5, "Insufficient connection text contrast " + ratio);
      checks.push("connection contrast " + JSON.stringify({ foreground, background, ratio }));
    }
    await capture("settings-" + id, tab.containerEl.ownerDocument.defaultView);
  }
  app.setting.close();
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
  const weekSelector = 'button[aria-label^="Choose a week:"]';
  const picker = doc => doc.querySelector('.chrono-notes-week-picker[role="dialog"]');
  const traces = [];
  const watch = doc => {
    for (const name of ["pointerdown", "click", "keydown", "focusin", "focusout"]) {
      doc.addEventListener(name, event => {
        const label = event.target?.getAttribute?.("aria-label") ?? event.target?.className;
        if (traces.length < 85) traces.push([name, String(label).slice(0, 85), event.isTrusted]);
      }, true);
    }
    doc.defaultView.addEventListener("error", event => traces.push(["error", event.message]));
    doc.defaultView.addEventListener("unhandledrejection", event => traces.push(["rejection", String(event.reason)]));
  };
  const press = async (doc, phase, waitFor, label) => {
    const win = doc.defaultView;
    const trigger = calendar.view.contentEl.querySelector(weekSelector);
    trigger.scrollIntoView({ block: "center" });
    if (phase === "pointer") {
      await until(() => {
        const box = trigger.getBoundingClientRect();
        return trigger.contains(doc.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }, "trigger to receive pointer input in its own document");
      trigger.focus();
    }
    win.desktopProbeInput = phase;
    try {
      await until(waitFor, label, 7000);
    } catch (error) {
      const rect = trigger.getBoundingClientRect();
      const hit = doc.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      throw new Error(error.message + " " + JSON.stringify({
        phase: win.desktopProbeInput, label: trigger.getAttribute("aria-label"),
        expanded: trigger.getAttribute("aria-expanded"), live: trigger.isConnected,
        focus: doc.activeElement?.outerHTML.slice(0, 200), hit: hit?.outerHTML.slice(0, 200),
        rectangle: rect.toJSON(), body: doc.body.className, dialogs: doc.querySelectorAll('[role="dialog"]').length,
        traces,
      }));
    }
  };
  let popWindow;
  try {
    watch(document);
    const weekControl = await until(() => Array.from(calendar.view.contentEl.querySelectorAll("button"))
      .find(control => control.textContent.trim() === "Week"), "week mode button");
    weekControl.click();
    await until(() => calendar.view.contentEl.querySelector(weekSelector), "week view");
    // Wait until the change of view and its focus cleanup have been painted.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await press(document, "pointer", () => picker(document), "week selector opens in original window");
    await press(document, "escape", () => !picker(document), "week selector closes in original window");
    checks.push("week selector opens and closes in the original main window");
    const opened = new Promise(resolve => {
      const ref = app.workspace.on("window-open", (_host, win) => { app.workspace.offref(ref); resolve(win); });
    });
    const popout = app.workspace.moveLeafToPopout(calendar);
    check(popout, "Host did not allocate a pop-out");
    const content = calendar.view.contentEl;
    await until(() => content.ownerDocument !== document && content.isConnected, "calendar moved to separate document");
    popWindow = await Promise.race([opened, delay(5000).then(() => { throw new Error("Missing host window-open"); })]);
    check(popWindow && popWindow !== window && popWindow === content.ownerDocument.defaultView, "Mismatched pop-out document");
    popWindow.focus();
    await new Promise(resolve => popWindow.requestAnimationFrame(() => popWindow.requestAnimationFrame(resolve)));
    const doc = content.ownerDocument;
    watch(doc);
    const trigger = await until(() => content.querySelector(weekSelector), "week selector in pop-out");
    await press(doc, "pointer", () => picker(doc), "week selector opens in migrated window");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await delay(100);
    check(picker(doc), "Main-window Escape dismissed a pop-out dialog");
    await press(doc, "escape", () => !picker(doc), "pop-out Escape dismisses its own picker");
    check(doc.activeElement === trigger, "Week picker did not restore focus to the triggering control");
    checks.push("Chrono migrated to a real pop-out; only pop-out Escape closed its week selector and restored focus");
  } catch (error) {
    failures.push(String(error));
  } finally {
    if (popWindow && !popWindow.closed) {
      popWindow.close();
      await until(() => popWindow.closed, "pop-out close");
    }
  }
  check(app.plugins.plugins["chrono-notes"], "Closing the pop-out unloaded Chrono");
  app.workspace.setActiveLeaf(editing, { focus: true });
  check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Assistant command unavailable");
  await until(() => app.workspace.getLeavesOfType("docwen-proofread-view").some(leaf =>
    leaf.view.contentEl.isConnected && leaf.view.contentEl.querySelector("button")), "Assistant sidebar");
  checks.push("Assistant command opened its populated sidebar after closing the pop-out");
  const sidebar = app.workspace.getLeavesOfType("docwen-proofread-view")[0].view.contentEl;
  sidebar.querySelector('[data-docwen-view-key="tab-actions"]').click();
  const exportButton = await until(() => sidebar.querySelector('[data-docwen-view-key="export-docx"]'), "Word export button");
  await capture("assistant-actions");
  exportButton.click();
  const templateName = "English General Template";
  const template = await until(() => [...document.querySelectorAll(".suggestion-item")].find(item =>
    item.textContent.includes(templateName)), "English Word template");
  await capture("assistant-template-picker");
  window.desktopProbeInput = "folder";
  template.click();
  const summary = await until(() => {
    if (window.desktopFolderError) throw new Error(window.desktopFolderError);
    return document.querySelector(".docwen-export-summary");
  }, "export review with the chosen output directory", 60000);
  await capture("assistant-export-review");
  const values = [...summary.querySelectorAll("dd")].map(row => row.textContent.trim());
  check(values.includes(source.path) && values.includes("DOCX") && values.includes(outputDirectory)
    && values.some(value => value.includes(templateName)), "Unexpected Word export review: " + JSON.stringify(values));
  summary.closest(".modal").querySelector("button.mod-cta").click();
  await until(() => [...document.querySelectorAll(".notice")].some(notice => notice.textContent.includes("Exported: ")),
    "Word export completion notice", 60000);
  checks.push("exported the saved note from the Assistant sidebar through the template, native folder and final review dialogs");
  const clipNote = app.vault.getFileByPath("Clipboard.md");
  await editing.openFile(clipNote, { active: true, state: { mode: "source" } });
  app.workspace.setActiveLeaf(editing, { focus: true });
  editing.view.editor.setCursor({ line: 2, ch: 3 });
  editing.view.editor.focus();
  window.focus();
  check(app.commands.executeCommandById("structural-tables:copy-current-table-as-html"), "Structural Tables HTML copy unavailable");
  return { checks, failures };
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

async function chooseNativePath(titlePattern, selection, beforeConfirm) {
  const xdo = (...args) => spawnSync("xdotool", args, { encoding: "utf8", timeout: 3000 });
  const dialog = () => xdo("search", "--onlyvisible", "--name", titlePattern).stdout?.trim();
  const deadline = Date.now() + 20000;
  let id;
  while (!(id = dialog()) && Date.now() < deadline) await delay(100);
  assert.ok(id, "Native path chooser did not open: " + titlePattern);
  await beforeConfirm?.();
  const send = (...args) => {
    const result = xdo(...args);
    assert.equal(result.status, 0, result.stderr || String(result.error));
  };
  send("windowfocus", "--sync", id);
  send("key", "--clearmodifiers", "ctrl+l");
  await delay(150);
  send("type", "--clearmodifiers", selection);
  send("key", "Return");
  // Some GTK versions navigate to the typed directory before confirming it.
  await delay(600);
  if (dialog() === id) send("key", "Return");
  // Some GTK choosers navigate to the directory without activating Open.
  // The keyboard mnemonic presses the window's own confirmation button.
  for (let i = 0; i < 15 && dialog() === id; i++) await delay(100);
  if (dialog() === id) send("key", "--clearmodifiers", "alt+o");
  for (let i = 0; i < 25 && dialog() === id; i++) await delay(100);
  assert.notEqual(dialog(), id, "Native chooser still open after choosing " + selection);
  console.log("Confirmed native selection " + titlePattern);
}

async function driveDesktop(stopped, outputDirectory) {
  while (!stopped()) {
    const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
    for (const page of pages.filter(page => page.type === "page" && page.webSocketDebuggerUrl)) {
      let target;
      try {
        target = await remote(page.webSocketDebuggerUrl);
        const name = await target.evaluate("globalThis.desktopScreenshot");
        if (name && /^[a-z0-9-]+$/.test(name)) {
          await captureSurface(target, path.join(work, "ui-evidence"), name);
          await target.evaluate("globalThis.desktopScreenshot = null");
        }
        const phase = await target.evaluate("globalThis.desktopProbeInput");
        if (phase === "folder") {
          await target.evaluate("globalThis.desktopProbeInput = 'sent folder'");
          try { await chooseNativePath("^DocWen — DOCX — Choose output folder$", outputDirectory); }
          catch (error) { await target.evaluate("globalThis.desktopFolderError = " + JSON.stringify(error.message)); }
          continue;
        }
        if (phase !== "pointer" && phase !== "escape") continue;
        await target.call("Page.bringToFront");
        await target.evaluate("globalThis.desktopProbeInput = 'sent ' + globalThis.desktopProbeInput");
        if (phase === "pointer") {
          const point = await target.evaluate(`(() => {
            const r = document.querySelector('button[aria-label^="Choose a week:"]').getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          })()`);
          await target.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
          for (const type of ["mousePressed", "mouseReleased"]) {
            await target.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
          }
        } else {
          for (const type of ["keyDown", "keyUp"]) {
            await target.call("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          }
        }
      } catch (error) {
        if (!stopped()) console.error("Desktop input target:", error.message);
      } finally { target?.close(); }
    }
    await delay(100);
  }
}

let session;
try {
  const deadline = Date.now() + 90000;
  let pages = [];
  while (!session && Date.now() < deadline) {
    if (launchError) throw new Error("Could not start Obsidian", { cause: launchError });
    if (runtime.signalCode) throw new Error("Obsidian exited on signal " + runtime.signalCode);
    if (runtime.exitCode !== null) throw new Error("Obsidian exited with code " + runtime.exitCode);
    try { pages = await (await fetch("http://127.0.0.1:9222/json/list")).json(); } catch { /* Booting. */ }
    for (const page of pages.filter(page => page.type === "page" && page.webSocketDebuggerUrl)) {
      const candidate = await remote(page.webSocketDebuggerUrl);
      if (await candidate.evaluate("Boolean(globalThis.app?.workspace?.layoutReady)")) { session = candidate; break; }
      candidate.close();
    }
    if (!session) await delay(400);
  }
  assert.ok(session, "No ready vault renderer. Pages: " + pages.map(page => page.url).join(", "));
  const args = { ids: [...Object.keys(peers), "docwen-assistant"], outputDirectory: path.join(work, "exports") };
  let done = false;
  const driver = driveDesktop(() => done, args.outputDirectory).catch(error => console.error("Pop-out input driver:", error.message));
  const result = await session.evaluate("(" + runInVault.toString() + ")(" + JSON.stringify(args) + ")").finally(() => { done = true; });
  await driver;
  console.log(JSON.stringify({ completed: result.checks, failures: result.failures }));
  const files = (await readdir(args.outputDirectory, { withFileTypes: true })).filter(entry => entry.isFile() && /\.docx$/i.test(entry.name));
  assert.equal(files.length, 1, "Expected one published Word document in the chosen folder");
  const output = path.join(args.outputDirectory, files[0].name);
  const inspect = spawnSync("python3", ["-c", [
    "import sys, zipfile, xml.etree.ElementTree as ET",
    "with zipfile.ZipFile(sys.argv[1]) as document: root = ET.fromstring(document.read('word/document.xml'))",
    "text = ''.join(n.text or '' for n in root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t'))",
    "assert '317592' in text and 'Witness from the Obsidian editor.' in text",
  ].join("\n"), output], { encoding: "utf8" });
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
  const paste = await verifyVisiblePasteAndUndo(session);
  console.log(JSON.stringify({ systemClipboardPaste: paste }));
  const results = [];
  const layouts = await captureNarrowDarkSettings(session, args.ids, path.join(work, "ui-evidence"), remote);
  console.log(JSON.stringify({ layouts }));
  // A native chooser can finish after its originating settings surface closes.
  const alternate = path.join(work, "alternate-cli");
  await mkdir(alternate);
  await symlink(process.env.DOCWEN_TEST_BINARY, path.join(alternate, "DocWenCLI"));
  const originalPath = await session.evaluate(`(() => {
    app.setting.open();
    const tab = app.setting.openTabById("docwen-assistant");
    const choose = [...tab.containerEl.querySelectorAll("button")].find(b => b.textContent.trim() === "Choose program…");
    if (!choose) throw new Error("Missing program picker");
    const original = app.plugins.plugins["docwen-assistant"].settings.docwenCliPath;
    choose.click();
    return original;
  })()`);
  await chooseNativePath("^Choose program", path.join(alternate, "DocWenCLI"), () => session.evaluate("app.setting.close()"));
  for (const probe of [numberSuiteBatchProbe, folderNodesAlbumProbe, folderRootMenuProbe, probePropertyAndCurrentLinks]) {
    try {
      const observed = await session.evaluate("(" + probe.toString() + ")(globalThis.app)");
      results.push({ name: probe.name, observed });
    } catch (error) {
      result.failures.push(probe.name + ": " + error.message);
      for (const type of ["keyDown", "keyUp"]) {
        await session.call("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      }
    }
  }
  assert.equal(await session.evaluate('app.plugins.plugins["docwen-assistant"].settings.docwenCliPath'), originalPath);
  const savedSettings = JSON.parse(await readFile(path.join(work, "vault/.obsidian/plugins/docwen-assistant/data.json"), "utf8"));
  assert.equal(savedSettings.docwenCliPath, originalPath);
  console.log(JSON.stringify({ candidateUserFlows: results, failures: result.failures, lateChooserPreservedSettings: true }));
  console.log(JSON.stringify({ passed: [...result.checks, "reopened the delivered DOCX and verified both editor witnesses",
    "Structural Tables HTML copy exported Unicode plain text and HTML to xclip; Obsidian read multiline Unicode from xclip"] }));
  assert.deepEqual(result.failures, []);
} catch (error) {
  if (session) {
    try {
      const folder = path.join(work, "ui-evidence");
      await captureSurface(session, folder, "failure-renderer");
      const windows = spawnSync("xdotool", ["search", "--onlyvisible", "--name", ".", "getwindowname", "%@"], {encoding:"utf8"});
      console.error("Visible fixture windows", windows.stdout);
      spawnSync("import", ["-window", "root", path.join(folder, "failure-desktop.png")], {timeout:5000});
      console.error("Visible notices", await session.evaluate('[...document.querySelectorAll(".notice")].map(n=>n.innerText)'));
    } catch (snapshotError) { console.error("Could not capture diagnostic", snapshotError.message); }
  }
  console.error(diagnostic);
  throw error;
} finally {
  session?.close();
  runtime.kill();
}
