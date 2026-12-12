import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { runNumberPropertyHostProbes } from "./number-property.mjs";
import { runNumberWikiHostProbes } from "./number-wiki.mjs";
import { runGraphTableHostProbes } from "./graph-tables.mjs";
import { runAssistantOutputHostProbes } from "./assistant-output-conflicts.mjs";
import { runAssistantContextHostProbes } from "./assistant-context.mjs";
import { runChronoTaskWriteHostProbes } from "./chrono-task-writes.mjs";
import { runChronoModalDirectionHostProbes } from "./chrono-modal-direction.mjs";
import { runFolderContentsWriteHostProbes } from "./folder-contents-writes.mjs";
import { runStructuralCellWriteHostProbes } from "./structural-cell-writes.mjs";
import { runStructuralInsertHostProbes } from "./structural-insert.mjs";
import { runStructuralOwnedHtmlHostProbes } from "./structural-owned-html.mjs";
import { shouldCaptureSettingsPage, visitSettingsPages } from "./settings-evidence.mjs";

const settingsScreenshotMode = process.env.OBSIDIAN_SETTINGS_SCREENSHOTS ?? "representative";
assert.ok(["representative", "full"].includes(settingsScreenshotMode), "Unknown settings screenshot mode");
const work = path.join(process.env.RUNNER_TEMP, "obsidian-desktop-check");
const evidence = path.join(work, "evidence");
await mkdir(evidence, { recursive: true });
const { wikiLine, coreKind, core, coreArchiveSha256 } = JSON.parse(await readFile(path.join(evidence, "builds.json"), "utf8"));
const historical = coreKind === "published-release" && core === "0.24.2"
  && coreArchiveSha256 === "a3d054f62024296bbb076ccf370fae0d892c075ca123d687bdbbc8f83ea33211";
const sourceCore = Boolean(process.env.DOCWEN_SOURCE_CORE_SHA);
assert.equal(coreKind, sourceCore ? "source-checkout-not-release-bundle" : "published-release");
assert.ok(["[[Wiki navigation target]]", "\\![[Wiki navigation target]]"].includes(wikiLine));
if (sourceCore) assert.equal(wikiLine, "\\![[Wiki navigation target]]");
const captures = [];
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

async function runInVault({ wikiLine, extendedPeers, ids, outputDirectory, chronoBaselineCss, settingsScreenshotMode, historicalFixture },
  visitSettingsPages, shouldCaptureSettingsPage) {
  const app = globalThis.app;
  const delay = ms => new Promise(resolve => window.setTimeout(resolve, ms));
  const check = (value, message) => { if (!value) throw new Error(message); };
  const until = async (read, label, milliseconds = 30000) => {
    const start = Date.now();
    while (Date.now() - start < milliseconds) {
      const value = await read();
      if (value) return value;
      await delay(100);
    }
    throw new Error("Timed out waiting for " + label);
  };
  const checks = [];
  const failures = [];
  const settingsCoverage = [];
  const toggleGeometryFailures = [];
  const limitations = [];
  const peerResults = {};
  const contrast = [];
  const timingsMs = { settingsMatrix: 0, settingsScreenshots: 0 };
  const result = { checks, failures, settingsCoverage, toggleGeometryFailures, limitations, peerResults, contrast,
    extendedPeers, settingsScreenshotMode, timingsMs, settingsClosures: [], foregroundRequests: [] };
  window.desktopProbeResult = result;
  const focusedWindowContext = () => ({
    mainFocused: document.hasFocus(),
    activeWindowIsMain: window.activeWindow === window,
    activeWindowClosed: window.activeWindow?.closed ?? null,
    activeWindowTitle: window.activeWindow?.document?.title ?? null,
    activeDocumentIsMain: window.activeDocument === document,
    activeDocumentTitle: window.activeDocument?.title ?? null,
    activeDocumentOwnerClosed: window.activeDocument?.defaultView?.closed ?? null,
  });
  const paint = async (doc = document) => {
    const win = doc.defaultView;
    // An occluded Electron window can pause rAF. Activate it through the desktop
    // driver before waiting for paint, instead of waiting to request activation.
    win.desktopProbeForeground = true;
    await until(() => win.desktopProbeForeground === null, "target window to become foreground", 10000);
    const observed = { ...win.desktopProbeForegroundResult, beforeOwnerCheck: focusedWindowContext() };
    result.foregroundRequests.push(observed);
    check(!observed.error, "Native foreground failed: " + observed.error);
    // CDP can focus a WebContents while Obsidian still routes dialogs to a
    // closed native Settings window. Require the actual owner selected by the
    // OS focus event; never assign Obsidian's active-window globals ourselves.
    await until(() => window.activeWindow === win && window.activeDocument === doc,
      "host active window and document to match the native foreground owner", 10000);
    observed.afterOwnerCheck = focusedWindowContext();
    let painted = false;
    let frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(() => { painted = true; });
    });
    try { await until(() => painted, "foreground window to paint", 10000); }
    finally { win.cancelAnimationFrame(frame); }
  };
  const screenshot = async (label, doc = document) => {
    const win = doc.defaultView;
    await paint(doc);
    win.desktopProbeScreenshot = label;
    await until(() => win.desktopProbeScreenshot === null, "screenshot " + label, 15000);
  };
  const settingsFailureScreenshot = async (label, doc) => {
    try { await screenshot(label, doc); }
    catch (error) { limitations.push(label + " could not be captured: " + String(error)); }
  };
  const key = async (name, code, doc = document) => {
    const win = doc.defaultView;
    win.desktopProbeKey = { key: name, code: name, windowsVirtualKeyCode: code };
    await until(() => win.desktopProbeKey === null, "trusted key " + name, 7000);
  };
  const nativeScreenshot = async (label, doc = document) => {
    // Native select popups live outside the page surface. Do not bring the page
    // to the front again here: that can dismiss the popup before it is captured.
    const win = doc.defaultView;
    win.desktopProbeNativeScreenshot = label;
    await until(() => win.desktopProbeNativeScreenshot === null, "native screenshot " + label, 15000);
  };
  const nativeKey = async (name, doc = document) => {
    const win = doc.defaultView;
    win.desktopProbeNativeKey = name;
    await until(() => win.desktopProbeNativeKey === null, "native key " + name, 7000);
  };
  const closeSettings = async () => {
    const container = app.setting.activeTab?.containerEl;
    const owner = container?.ownerDocument.defaultView;
    const observed = { tab: app.setting.activeTab?.id, ownerTitle: container?.ownerDocument.title,
      separateWindow: owner !== window, before: focusedWindowContext() };
    app.setting.close();
    await until(() => owner && owner !== window ? owner.closed
      : !container?.isConnected || container.getBoundingClientRect().width === 0, "settings window to close");
    window.focus();
    result.settingsClosures.push({ ...observed, ownerClosed: owner?.closed ?? null, after: focusedWindowContext() });
  };
  const resizeWindow = async (doc, width, height) => {
    const win = doc.defaultView;
    win.desktopProbeResize = { width, height };
    await until(() => win.desktopProbeResize === null, "native window resize", 10000);
    return win.desktopProbeResizeResult;
  };
  const chooseTheme = async name => {
    app.setting.open();
    const appearance = app.setting.openTabById("appearance");
    const control = await until(() => [...appearance.containerEl.querySelectorAll("select")]
      .find(select => [...select.options].some(option => option.text === "Light")
        && [...select.options].some(option => option.text === "Dark")), "base color scheme control");
    control.value = [...control.options].find(option => option.text === name).value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => document.body.classList.contains("theme-" + name.toLowerCase()), "host theme " + name);
  };
  const reviewSettings = async () => {
    for (const theme of ["Light", "Dark"]) {
      await chooseTheme(theme);
      for (const id of ids) {
        const tab = app.setting.openTabById(id);
        await until(() => tab?.containerEl.isConnected && tab.containerEl.getBoundingClientRect().width > 0
          && tab.containerEl.textContent.trim(), "settings for " + id, 5000);
        const doc = tab.containerEl.ownerDocument;
        const tabs = () => [...tab.containerEl.querySelectorAll('[role="tab"]')];
        const readablePropertyColumns = () => {
          if (id !== "property-order") return [];
          const rows = [...tab.containerEl.querySelectorAll(
            ".property-order-key-list-setting, .property-order-rule-diagnostic-setting",
          )].filter(row => row.getBoundingClientRect().width > 0);
          if (tabs()[2]?.getAttribute("aria-selected") === "true") {
            check(rows.filter(row => row.matches(".property-order-key-list-setting")).length === 3
              && rows.filter(row => row.matches(".property-order-rule-diagnostic-setting")).length === 1,
            "Property key suggestions must expose all three rule rows and the diagnostic row to the geometry probe");
          }
          return rows.map(row => {
            const info = row.querySelector(":scope > .setting-item-info");
            const control = row.querySelector(":scope > .setting-item-control");
            check(info && control, "Property settings row is missing its native information/control columns");
            const bounds = row.getBoundingClientRect();
            const information = info.getBoundingClientRect();
            const controls = control.getBoundingClientRect();
            const name = info.querySelector(".setting-item-name") ?? info;
            const body = info.querySelector(".setting-item-description") ?? name;
            const fontSize = parseFloat(doc.defaultView.getComputedStyle(body).fontSize);
            const rowStyle = doc.defaultView.getComputedStyle(row);
            const contentWidth = bounds.width - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight);
            const minimumReadableWidth = Math.min(12 * fontSize, contentWidth);
            const fields = [...control.querySelectorAll("textarea, input")].filter(field =>
              field.getBoundingClientRect().width > 0).map(field => {
                const rect = field.getBoundingClientRect();
                return { tag: field.tagName, width: rect.width, left: rect.left, right: rect.right };
              });
            const measurement = { label: name.textContent.trim(), rowWidth: bounds.width,
              informationWidth: information.width, informationHeight: information.height,
              controlWidth: controls.width, minimumReadableWidth, fields };
            check(information.width + 2 >= minimumReadableWidth,
              "Property settings explanation collapsed into a narrow column: " + JSON.stringify(measurement));
            check(controls.left >= bounds.left - 1 && controls.right <= bounds.right + 1,
              "Property settings controls escaped their row: " + JSON.stringify(measurement));
            check(fields.every(field => field.left >= bounds.left - 1 && field.right <= bounds.right + 1),
              "Property settings field escaped its row: " + JSON.stringify(measurement));
            return measurement;
          });
        };
        const readableToggleRows = () => {
          const observations = [];
          const record = (condition, reason, observation) => {
            if (!condition) toggleGeometryFailures.push({ plugin: id, reason, ...observation });
          };
          for (const row of tab.containerEl.querySelectorAll(".setting-item")) {
            const control = row.querySelector(":scope > .setting-item-control");
            const toggle = control?.querySelector(".checkbox-container");
            if (!toggle || toggle.getBoundingClientRect().width === 0) continue;
            const bounds = row.getBoundingClientRect();
            const controls = control.getBoundingClientRect();
            const checkbox = toggle.getBoundingClientRect();
            const observation = { label: row.querySelector(".setting-item-name")?.textContent.trim() ?? "",
              rowWidth: bounds.width, controlWidth: controls.width, toggleWidth: checkbox.width,
              textFragments: 0, minimumTextGap: null };
            const controlFits = controls.width + 1 >= checkbox.width;
            const toggleFits = checkbox.left >= bounds.left - 1 && checkbox.right <= bounds.right + 1;
            for (const text of row.querySelectorAll(":scope > .setting-item-info .setting-item-name, :scope > .setting-item-info .setting-item-description")) {
              const walker = doc.createTreeWalker(text, doc.defaultView.NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                if (!node.textContent.trim()) continue;
                const range = doc.createRange();
                range.selectNodeContents(node);
                for (const fragment of range.getClientRects()) {
                  if (fragment.width === 0 || fragment.height === 0) continue;
                  observation.textFragments++;
                  const verticalOverlap = Math.min(fragment.bottom, checkbox.bottom) - Math.max(fragment.top, checkbox.top);
                  if (verticalOverlap <= 0.5) continue;
                  const textGap = Math.max(fragment.left - checkbox.right, checkbox.left - fragment.right);
                  observation.minimumTextGap = observation.minimumTextGap === null ? textGap
                    : Math.min(observation.minimumTextGap, textGap);
                  record(textGap >= -0.5, "toggle overlaps rendered text",
                    { ...observation, text: node.textContent.trim(), textGap, verticalOverlap });
                }
              }
            }
            record(controlFits, "control collapsed around its toggle", observation);
            record(toggleFits, "toggle escaped its row", observation);
            observations.push(observation);
          }
          if (id === "folder-nodes") {
            for (const label of ["Apply hidden markers", "Enable homepage"]) {
              record(observations.some(observation => observation.label === label && observation.textFragments > 0),
                "Folder Nodes narrow regression row was not exercised", { label });
            }
          }
          return observations;
        };
        const inspectTab = async (label, specimen = {}) => {
          const screenshots = [];
          const pages = await visitSettingsPages(tab.containerEl, label, async page => {
            if (!shouldCaptureSettingsPage(settingsScreenshotMode, specimen, page)) {
              await paint(doc);
              return;
            }
            const pageLabel = page === 0 ? label : label + "-scroll-" + page;
            const started = performance.now();
            await until(() => ![...doc.querySelectorAll(".notice")].some(notice =>
              notice.getBoundingClientRect().width > 0), "settings feedback to leave the screenshot", 10000);
            await screenshot(pageLabel, doc);
            timingsMs.settingsScreenshots += performance.now() - started;
            screenshots.push(pageLabel);
          });
          const propertyColumns = readablePropertyColumns();
          const previousFailures = toggleGeometryFailures.length;
          const toggleRows = specimen.narrow ? readableToggleRows() : [];
          if (toggleGeometryFailures.length > previousFailures) {
            await settingsFailureScreenshot(label + "-geometry-failure", doc);
          }
          return { label, pages, propertyColumns, toggleRows, screenshots };
        };
        const renderedPages = [];
        const nativeSelectReview = [];
        let narrowViewport;
        const reviewNumberNativeSelects = async () => {
          const resolveRefs = (element, attribute) => (element.getAttribute(attribute) ?? "")
            .split(/\s+/u).filter(Boolean).map(id => doc.getElementById(id)?.textContent.trim() ?? "").join(" ");
          const cases = [
            { id: "conceal-scope", tab: "headings", values: ["plugin", "templates", "common"] },
            { id: "stored-style", tab: "headings", values: ["off", "templates", "common"] },
            { id: "missing-levels", tab: "headings", values: ["fill-one", "current-only", "skip"] },
            { id: "cleanup-scope", tab: "cleanup", values: ["plugin", "templates", "common"] },
          ];
          for (const item of cases) {
            const button = doc.getElementById("number-suite-settings-tab-" + item.tab);
            check(button, "Number Suite native menu tab missing: " + item.tab);
            button.click();
            await until(() => doc.getElementById("number-suite-settings-tab-" + item.tab)?.getAttribute("aria-selected") === "true",
              "Number Suite menu tab " + item.tab);
            const panel = doc.getElementById("number-suite-settings-panel-" + item.tab);
            const controls = [...panel.querySelectorAll("select:not(.is-measuring)")].filter(control => {
              const values = [...control.options].map(option => option.value);
              return control.getBoundingClientRect().width > 0 && values.length === item.values.length
                && item.values.every(value => values.includes(value));
            });
            check(controls.length === 1, "Number Suite native menu is not uniquely identified: " + item.id);
            const control = controls[0];
            const before = control.value;
            control.scrollIntoView({ block: "center" });
            control.focus();
            await paint(doc);
            const observation = { id: item.id, locale: "de", before, name: resolveRefs(control, "aria-labelledby"),
              description: resolveRefs(control, "aria-describedby"), title: control.title,
              options: [...control.options].map(option => ({ value: option.value, text: option.text })) };
            check(observation.name.length > 0, "Number Suite native menu has no resolved accessible name: " + item.id);
            await nativeKey("Return", doc);
            try {
              await delay(150);
              try { observation.openState = control.matches(":open"); }
              catch { observation.openState = "selector-unsupported; inspect native screenshot"; }
              check(observation.openState !== false, "Number Suite native menu did not open through Enter: " + item.id);
              await nativeScreenshot("number-suite-native-de-" + item.id, doc);
            } finally { await nativeKey("Escape", doc); }
            observation.after = control.value;
            observation.focusReturned = doc.activeElement === control;
            check(observation.after === before && observation.focusReturned,
              "Number Suite native menu changed its value or lost focus on Escape: " + item.id);
            nativeSelectReview.push(observation);
          }
        };
        const language = () => [...tab.containerEl.querySelectorAll("select")].find(select =>
          [...select.options].some(option => option.text === "English"));
        const selectLanguage = async label => {
          tabs()[0]?.click();
          const control = language();
          const option = control && [...control.options].find(item => item.text === label);
          if (!option) return false;
          control.value = option.value;
          control.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
          await until(() => language()?.selectedOptions[0]?.text === label, id + " language " + label);
          return true;
        };
        try {
        await selectLanguage("English");
        const labels = tabs().map(control => control.textContent.trim());
        for (let index = 0; index < Math.max(1, labels.length); index++) {
          tabs()[index]?.click();
          if (labels.length) await until(() => tabs()[index]?.getAttribute("aria-selected") === "true", id + " selected tab " + index);
          renderedPages.push(await inspectTab(`${id}-${theme.toLowerCase()}-tab-${index}`));
        }
        tabs()[0]?.click();
        if (theme === "Light" && labels.length > 1) {
          tabs()[0].focus();
          await key("End", 35, doc);
          check(tabs().at(-1)?.getAttribute("aria-selected") === "true", id + " End did not select its final tab");
          await key("Home", 36, doc);
          check(tabs()[0]?.getAttribute("aria-selected") === "true", id + " Home did not restore its first tab");
        }
        if (theme === "Light") {
          const win = doc.defaultView;
          const original = { width: win.outerWidth, height: win.outerHeight };
          try {
            const resized = await resizeWindow(doc, 640, 700);
            if (resized.error) limitations.push(id + " native narrow-window probe: " + resized.error);
            else {
              renderedPages.push(await inspectTab(`${id}-light-narrow-tab-0`, { narrow: true }));
              if (id === "property-order") {
                for (let index = 1; index < labels.length; index++) {
                  tabs()[index].click();
                  await until(() => tabs()[index]?.getAttribute("aria-selected") === "true", id + " narrow tab " + index);
                  renderedPages.push(await inspectTab(`${id}-light-narrow-tab-${index}`, { narrow: true }));
                }
                tabs()[0].click();
              }
              const context = doc.createElement("canvas").getContext("2d");
              const buttons = [...tab.containerEl.querySelectorAll(".setting-item-control button")].filter(button =>
                button.textContent.trim() && button.getBoundingClientRect().width > 0).map(button => {
                  const style = win.getComputedStyle(button);
                  const rect = button.getBoundingClientRect();
                  context.font = style.font || style.fontSize + " " + style.fontFamily;
                  const longestWord = Math.max(...button.textContent.trim().split(/\s+/u).map(word => context.measureText(word).width));
                  const available = button.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
                  return { text: button.textContent.trim(), width: rect.width, height: rect.height, available,
                    longestWord, wordFits: available + 1 >= longestWord, whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap };
                });
              narrowViewport = { ...resized, innerWidth: win.innerWidth, innerHeight: win.innerHeight, buttons };
            }
          } finally {
            const restored = await resizeWindow(doc, original.width, original.height);
            check(!restored.error, "Could not restore settings window: " + restored.error);
          }
        }
        const locales = ["English"];
        if (theme === "Light") {
          const options = [...(language()?.options ?? [])].filter(option =>
            option.text !== "English" && !["", "auto", "system", "obsidian"].includes(option.value));
          for (const option of options) {
            if (await selectLanguage(option.text)) {
              locales.push({ label: option.text, value: option.value });
              for (let index = 0; index < Math.max(1, labels.length); index++) {
                tabs()[index]?.click();
                if (labels.length) await until(() => tabs()[index]?.getAttribute("aria-selected") === "true", id + " translated tab " + index);
                const label = `${id}-light-${option.value.replace(/[^a-zA-Z0-9-]/gu, "-")}-tab-${index}`;
                renderedPages.push(await inspectTab(label, { locale: option.value, tab: index }));
              }
              if (id === "number-suite" && option.value === "de") await reviewNumberNativeSelects();
              tabs()[0]?.click();
              if (labels.length > 1 && doc.defaultView.getComputedStyle(tabs()[0]).direction === "rtl") {
                tabs()[0].focus();
                await key("End", 35, doc);
                check(tabs().at(-1)?.getAttribute("aria-selected") === "true", id + " RTL End did not select final tab");
                await key("Home", 36, doc);
                check(tabs()[0]?.getAttribute("aria-selected") === "true", id + " RTL Home did not restore first tab");
              }
            }
          }
          await selectLanguage("English");
        }
        settingsCoverage.push({ id, theme, tabs: labels, locales, separateWindow: doc !== document, renderedPages, narrowViewport, nativeSelectReview });
        } catch (error) {
          await settingsFailureScreenshot(`${id}-${theme.toLowerCase()}-settings-failure`, doc);
          throw error;
        } finally {
          // A failed probe must not leave a translated tab selected for the
          // independent product workflows that continue after this matrix.
          await selectLanguage("English");
          tabs()[0]?.click();
        }
      }
    }
    check(toggleGeometryFailures.length === 0,
      "native toggle geometry failures across the completed settings matrix: " + JSON.stringify(toggleGeometryFailures));
    await chooseTheme("Light");
    await closeSettings();
  };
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
  // The first Settings surface may be a separate native window. Finish its
  // close before opening Appearance; otherwise that close can destroy the new
  // window while its document is awaiting the driver's foreground handshake.
  await closeSettings();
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
  const settingsStarted = performance.now();
  try {
    await reviewSettings();
    checks.push("all seven settings pages and tabs rendered in both host themes, every offered interface locale in Light, and trusted Home/End keys in the owning window");
    checks.push("Property Order: key-rule and diagnostic explanations retain readable columns and bounded fields in every offered Light locale, English Dark, and all English narrow-window tabs");
    checks.push("narrow settings: native checkbox controls retain their full toggle width, stay within the row, and do not overlap rendered name or description text");
    check(settingsCoverage.find(item => item.id === "number-suite" && item.theme === "Light")?.nativeSelectReview.length === 4,
      "All four observed German Number Suite native menus must be exercised");
    checks.push("Number Suite: four German native menus open with Enter, preserve complete accessible labels/options, and return focus with unchanged values on Escape");
  } catch (error) {
    failures.push("settings matrix: " + String(error));
    await settingsFailureScreenshot("settings-matrix-failure", app.setting.activeTab?.containerEl.ownerDocument ?? document);
  } finally {
    timingsMs.settingsMatrix = Math.round(performance.now() - settingsStarted);
    timingsMs.settingsScreenshots = Math.round(timingsMs.settingsScreenshots);
    await chooseTheme("Light");
    await closeSettings();
  }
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
  result.sourceSnapshots = { path: source.path, before: changed };
  const wikiToken = "[[Wiki navigation target]]";
  const wikiCase = wikiLine === wikiToken ? "plain" : "escaped";
  check(changed.split("\n").includes(wikiLine) && changed.split(wikiToken).length === 2,
    "The editor did not preserve the exact " + wikiCase + " WikiLink fixture");
  result.wikiNavigation = { token: wikiToken, wikiCase, wikiLine,
    expectedHref: `obsidian://open?vault=${encodeURIComponent(app.vault.getName())}&file=Wiki%20navigation%20target.md` };
  try {
    const wikiReference = await until(() => app.metadataCache.getFileCache(source)?.links
      ?.find(link => link.original === wikiToken), "ordinary WikiLink metadata");
    check(wikiReference.position.start.offset === changed.indexOf(wikiToken)
      && wikiReference.position.end.offset === changed.indexOf(wikiToken) + wikiToken.length,
    "The WikiLink does not have exact current host offsets");
    check(!app.metadataCache.getFileCache(source)?.embeds?.some(embed => embed.original.includes(wikiToken)),
      "The host treated ordinary navigation as an embed");
    await editing.setViewState({ type: "markdown", state: { file: source.path, mode: "preview" }, active: true });
    const wikiAnchor = await until(() => [...editing.view.containerEl.querySelectorAll("a.internal-link")]
      .find(link => link.getAttribute("data-href") === "Wiki navigation target"),
    "rendered ordinary WikiLink");
    check(wikiAnchor.textContent === "Wiki navigation target" && !wikiAnchor.closest(".internal-embed"),
      "The ordinary WikiLink did not render as navigation");
    Object.assign(result.wikiNavigation, { metadata: wikiReference, href: wikiAnchor.getAttribute("href") });
    await screenshot("assistant-" + wikiCase + "-wiki-reading");
    checks.push("Assistant: " + wikiCase + " WikiLink rendered as navigation with exact real host metadata");
  } catch (error) {
    failures.push("Assistant " + wikiCase + " WikiLink: " + String(error));
    await screenshot("assistant-" + wikiCase + "-wiki-failure");
  } finally {
    await editing.setViewState({ type: "markdown", state: { file: source.path, mode: "source" }, active: true });
    check(editing.view.editor.getValue() === changed, "WikiLink Reading/source transition changed the original note");
  }
  const chronoPlugin = app.plugins.plugins["chrono-notes"];
  app.setting.open();
  const chronoSettings = app.setting.openTabById("chrono-notes");
  const extensionTab = await until(() => chronoSettings.containerEl.querySelector(
    '[data-tab-id="extensions-and-integrations"]',
  ), "Chrono Extensions and integrations tab");
  extensionTab.click();
  const chronoSettingsDoc = chronoSettings.containerEl.ownerDocument;
  const showChronoControl = async name => {
    // Activating a separate Settings window may restore its previous scroll.
    // Bring it forward first, then scroll the current control into the viewport.
    await paint(chronoSettingsDoc);
    const control = await until(() => chronoSettings.containerEl.querySelector(
      `[data-chrono-settings-control="${name}"]`,
    ), "Chrono selector " + name);
    control.scrollIntoView({ block: "center" });
    await paint(chronoSettingsDoc);
    await until(() => {
      const rect = control.getBoundingClientRect();
      return control.isConnected && rect.width > 0 && rect.height > 0 && rect.top >= 0
        && rect.bottom <= chronoSettingsDoc.defaultView.innerHeight;
    }, "visible Chrono selector " + name);
    return control;
  };
  if (extendedPeers) {
    const calendarChoice = await showChronoControl("calendar-extension-0");
    check(calendarChoice.value === "" && chronoPlugin.settings.calendarExtensions.length === 0,
      "Calendar selection did not start empty");
    check(chronoPlugin.settings.holidayRegions.length === 0, "Holiday selection did not start empty");
    result.chronoEmptySelections = { before: { calendarExtensions: [], holidayRegions: [] } };
    await screenshot("chrono-first-calendar-before", chronoSettingsDoc);
    calendarChoice.value = "chinese-lunar";
    calendarChoice.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => chronoPlugin.settings.calendarExtensions.length === 1
      && chronoPlugin.settings.calendarExtensions[0] === "chinese-lunar", "saved first calendar selection");
    check((await showChronoControl("calendar-extension-0")).value === "chinese-lunar", "Calendar control did not retain its choice");
    await screenshot("chrono-first-calendar-after", chronoSettingsDoc);
  }
  const holidayRegion = await showChronoControl("holiday-region-0");
  check(holidayRegion.value === "", "Holiday control did not start empty");
  await screenshot("chrono-first-holiday-region-before", chronoSettings.containerEl.ownerDocument);
  holidayRegion.value = "cn";
  holidayRegion.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => chronoPlugin.settings.holidayRegions.length === 1
    && chronoPlugin.settings.holidayRegions[0] === "cn", "saved Mainland China holiday selection");
  check((await showChronoControl("holiday-region-0")).value === "cn", "Holiday control did not retain its choice");
  if (extendedPeers) {
    result.chronoEmptySelections.after = await until(async () => {
      const saved = JSON.parse(await app.vault.adapter.read(".obsidian/plugins/chrono-notes/data.json"));
      return saved.calendarExtensions?.length === 1 && saved.calendarExtensions[0] === "chinese-lunar"
        && saved.holidayRegions?.length === 1 && saved.holidayRegions[0] === "cn"
        ? { calendarExtensions: saved.calendarExtensions, holidayRegions: saved.holidayRegions } : null;
    }, "both calendar choices persisted to the disposable vault");
    await screenshot("chrono-first-holiday-region-after", chronoSettings.containerEl.ownerDocument);
  }
  await closeSettings();
  checks.push(extendedPeers ? "Chrono: selected and persisted a calendar and holiday region from empty real settings controls"
    : "Chrono: selected and persisted a holiday region through the real first-use settings control");
  check(app.commands.executeCommandById("chrono-notes:open-calendar"), "Chrono command unavailable");
  const calendar = await until(() => app.workspace.getLeavesOfType("chrono-notes-calendar")[0], "calendar command");
  await until(() => app.workspace.activeLeaf === calendar && calendar.view.contentEl.querySelector("button")
    && calendar.view.contentEl.getBoundingClientRect().width > 0, "completed calendar activation");
  await screenshot("chrono-calendar");
  try {
    // A programmatic leaf activation does not establish the native window's
    // pointer focus after a separate Settings window closes on every host.
    // Use the visible current Month control before invoking the registered
    // jump command, matching a user who returns to the calendar.
    const month = [...calendar.view.contentEl.querySelectorAll("button")]
      .find(control => control.textContent.trim() === "Month");
    check(month, "Month calendar control unavailable before jump");
    const rect = month.getBoundingClientRect();
    check(rect.width > 0 && rect.height > 0, "Month calendar control is not visible before jump");
    const focusBefore = focusedWindowContext();
    window.desktopProbePointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, button: "left" };
    await until(() => window.desktopProbePointer === null, "trusted return to the calendar");
    await until(() => document.hasFocus(), "native calendar window focus");
    result.calendarJumpContext = { before: focusBefore, after: focusedWindowContext(),
      settingsClose: result.settingsClosures.at(-1), activeElement: document.activeElement?.textContent?.trim() };
    check(app.commands.executeCommandById("chrono-notes:jump-to-date"), "Jump to date command unavailable");
    result.calendarJumpContext.afterCommand = focusedWindowContext();
    result.calendarJumpContext.modalDocuments = [...new Set([document, window.activeDocument])].filter(Boolean)
      .map(doc => ({ title: doc.title, ownerClosed: doc.defaultView?.closed ?? null,
        modals: [...doc.querySelectorAll(".modal")].map(modal => ({ title: modal.querySelector(".modal-title")?.textContent,
          width: modal.getBoundingClientRect().width, inputs: [...modal.querySelectorAll("input")]
            .map(input => ({ label: input.getAttribute("aria-label"), type: input.type })) })) }));
    const input = await until(() => document.querySelector('.modal input[aria-label="Date"]'), "jump date input");
    input.value = "2026-10-01";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.closest(".modal").querySelector("button.mod-cta").click();
    const holidayCell = () => calendar.view.contentEl.querySelector(
      '.chrono-notes-day[role="gridcell"][aria-labelledby$="-2026-10-02-label"]',
    );
    const day = await until(holidayCell, "National Day calendar cell");
    const accessibleLabel = document.getElementById(day.getAttribute("aria-labelledby"))?.textContent;
    check(accessibleLabel?.startsWith("2026-10-02,") && accessibleLabel.includes("Mainland China"), "Incorrect accessible National Day cell: " + accessibleLabel);
    const labels = [...day.querySelectorAll(".chrono-notes-regional-marker, .chrono-notes-holiday-footer")];
    check(labels.length === 2 && day.textContent.includes("National Day"), "Real holiday labels are missing");
    const weekMode = [...calendar.view.contentEl.querySelectorAll("button")]
      .find(control => control.textContent.trim() === "Week");
    check(weekMode, "Week calendar mode unavailable");
    weekMode.click();
    const weekDay = await until(() => [...calendar.view.contentEl.querySelectorAll(
      '.chrono-notes-week-day[data-has-ics="true"]',
    )].find(element => element.getAttribute("aria-labelledby")?.endsWith("-2026-10-02-label")),
    "local ICS event on its exact calendar date");
    const weekLabel = document.getElementById(weekDay.getAttribute("aria-labelledby"));
    check(weekLabel?.textContent.includes("Chrono Host ICS 317592"),
      "Local ICS event was not exposed through the accessible calendar day label");
    checks.push("Chrono: a configured Vault ICS source appears on its exact date in the real Week calendar");
    const monthMode = [...calendar.view.contentEl.querySelectorAll("button")]
      .find(control => control.textContent.trim() === "Month");
    check(monthMode, "Month calendar mode unavailable");
    monthMode.click();
    await until(holidayCell, "restored National Day month cell");
    const ratios = () => {
      const visibleLabels = [...(holidayCell()?.querySelectorAll(
        ".chrono-notes-regional-marker, .chrono-notes-holiday-footer",
      ) ?? [])];
      check(visibleLabels.length === 2 && visibleLabels.every(label =>
        label.isConnected && label.getClientRects().length > 0 && getComputedStyle(label).visibility === "visible"),
      "National Day month labels are not visible in the active calendar");
      return visibleLabels.map(measureContrast);
    };
    const measureContrast = (element) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      const ancestors = [];
      for (let current = element; current; current = current.parentElement) ancestors.unshift(current);
      context.fillStyle = "white";
      context.fillRect(0, 0, 1, 1);
      for (const ancestor of ancestors) {
        context.fillStyle = getComputedStyle(ancestor).backgroundColor;
        context.fillRect(0, 0, 1, 1);
      }
      const luminance = values => {
        const [r, g, b] = [...values].slice(0, 3).map(byte => {
          const channel = byte / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const background = luminance(context.getImageData(0, 0, 1, 1).data);
      context.fillStyle = getComputedStyle(element).color;
      context.fillRect(0, 0, 1, 1);
      const foreground = luminance(context.getImageData(0, 0, 1, 1).data);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    };
    for (const theme of ["Light", "Dark"]) {
      await chooseTheme(theme);
      await closeSettings();
      await screenshot("chrono-holiday-" + theme.toLowerCase() + "-after");
      const after = ratios();
      const oldCss = document.createElement("style");
      oldCss.textContent = chronoBaselineCss;
      document.head.append(oldCss);
      let before;
      try {
        await screenshot("chrono-holiday-" + theme.toLowerCase() + "-before-css");
        before = ratios();
      } finally { oldCss.remove(); }
      contrast.push({ theme, before, after, method: "Same real-host DOM and palette; before overrides only the three CSS files from the pinned default branch" });
      check(after.every(ratio => ratio >= 4.5), "Holiday text contrast below 4.5 in " + theme + ": " + after);
    }
    checks.push("Chrono actual holiday labels meet 4.5 contrast in both host themes with paired baseline-CSS screenshots");
  } catch (error) {
    failures.push("holiday contrast: " + String(error));
    await screenshot("chrono-holiday-failure");
  } finally {
    await chooseTheme("Light");
    await closeSettings();
  }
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
    await paint(document);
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
    await paint(popWindow.document);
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
  window.focus();
  try {
  check(app.commands.executeCommandById("docwen-assistant:open-assistant-sidebar"), "Assistant command unavailable");
  await until(() => app.workspace.getLeavesOfType("docwen-proofread-view").some(leaf =>
    leaf.view.contentEl.isConnected && leaf.view.contentEl.querySelector("button")), "Assistant sidebar");
  checks.push("Assistant command opened its populated sidebar after closing the pop-out");
  const sidebar = app.workspace.getLeavesOfType("docwen-proofread-view")[0].view.contentEl;
  check(!sidebar.querySelector('[role="tablist"]'), "Assistant still requires an internal tab switch");
  check(!sidebar.querySelector('.docwen-assistant-file-context'), "Assistant repeats the current file header");
  await screenshot("assistant-actions");
  const exportButton = await until(() => sidebar.querySelector('[data-docwen-view-key="export-docx"]'), "Word export button");
  exportButton.click();
  const templateName = "English General Template";
  const template = await until(() => [...document.querySelectorAll(".suggestion-item")].find(item =>
    item.textContent.includes(templateName)), "English Word template");
  window.desktopProbeInput = "folder";
  template.click();
  if (historicalFixture) {
    const modal = await until(() => {
      if (window.desktopFolderError) throw new Error(window.desktopFolderError);
      check(!document.querySelector(".docwen-export-summary"), "A 2.0-only Core reached bound export review");
      return document.querySelector(".docwen-error-details")?.closest(".modal");
    }, "visible Machine 2.1 upgrade guidance", 60000);
    check(window.desktopProbeInput === "sent folder", "Upgrade guidance preceded the native folder choice");
    const summary = modal.querySelector(".modal-content > p");
    check(summary?.getClientRects().length && summary.textContent.includes("Machine 2.1")
      && summary.textContent.includes("Update DocWen"), "Missing visible upgrade guidance");
    const diagnostics = JSON.parse(modal.querySelector(".docwen-error-details pre").textContent);
    check(diagnostics.code === "cli_incompatible_version" && diagnostics.details.sentProtocol?.minor === 1,
      "The failure did not identify the unsupported 2.1 view");
    result.export = { scope: "historical-upgrade", notices: [summary.textContent], diagnostics };
    await screenshot("assistant-upgrade-required");
    await key("Escape", 27);
    await until(() => !modal.isConnected, "dismissed upgrade guidance");
    checks.push("Assistant displayed the Machine 2.1 upgrade message before export review");
  } else {
    const summary = await until(() => {
      if (window.desktopFolderError) throw new Error(window.desktopFolderError);
      return document.querySelector(".docwen-export-summary");
    }, "export review with the chosen output directory", 60000);
    const values = [...summary.querySelectorAll("dd")].map(row => row.textContent.trim());
    const images = [...summary.querySelectorAll("dt")].find(row => row.textContent.trim() === "External images");
    check(images?.nextElementSibling?.textContent.trim() === "1", "Expected one bound image before confirmation");
    check(values.includes(source.path) && values.includes("DOCX") && values.includes(outputDirectory)
      && values.some(value => value.includes(templateName)), "Unexpected Word export review: " + JSON.stringify(values));
    await screenshot("assistant-export-review");
    result.export = { scope: "bound-export", notices: [], diagnostics: null };
    summary.closest(".modal").querySelector("button.mod-cta").click();
    const outcome = await until(() => {
      const notices = [...document.querySelectorAll(".notice")];
      for (const notice of notices) if (!result.export.notices.includes(notice.textContent)) result.export.notices.push(notice.textContent);
      const failure = notices.find(notice => notice.textContent.includes("Export failed:"));
      if (failure) return { failure };
      const details = document.querySelector(".docwen-error-details");
      if (details?.closest(".modal")?.textContent.includes("Export failed:")) return { details };
      return notices.some(notice => notice.textContent.includes("Exported: ")) ? { success: true } : null;
    }, "Word export completion or visible failure", 60000);
    if (!outcome.success) {
      const detailsButton = [...(outcome.failure?.querySelectorAll("button") ?? [])]
        .find(button => button.textContent === "Technical details");
      detailsButton?.click();
      const details = outcome.details ?? await until(() => document.querySelector(".docwen-error-details"),
        "Word export technical details");
      result.export.diagnostics = details.querySelector("pre")?.textContent ?? details.textContent;
      if (!details.open) details.querySelector("summary").click();
      throw new Error("Visible Word export failure: " + result.export.diagnostics);
    }
    check(await app.vault.read(source) === changed, "Word export modified the original source note");
    checks.push("exported the saved note through the template, native folder and final review dialogs without changing the source note");
  }
  } catch (error) {
    failures.push("Assistant export: " + String(error));
    await screenshot("assistant-export-failure");
    await key("Escape", 27);
  } finally {
    result.sourceSnapshots.after = await app.vault.read(source);
    if (result.sourceSnapshots.after !== changed) failures.push("Assistant export changed its original source note");
  }
  for (const [name, probe] of [
    ...(extendedPeers ? [
      ["chrono-task-writes", app => globalThis.runChronoTaskWriteHostProbes(app, { screenshot, paint })],
      ["chrono-modal-direction", app => globalThis.runChronoModalDirectionHostProbes(app, { screenshot, paint, closeSettings })],
    ] : []),
    ["assistant-context", app => globalThis.runAssistantContextHostProbes(app, {
      screenshot, chooseTheme, closeSettings, resizeWindow, paint,
    })],
    ["number-property", globalThis.runNumberPropertyHostProbes],
    ["graph-tables", app => globalThis.runGraphTableHostProbes(app, { screenshot, paint })],
    ...(extendedPeers ? [
      ["number-wiki", app => globalThis.runNumberWikiHostProbes(app, { screenshot, paint, closeSettings })],
      ["folder-contents-writes", app => globalThis.runFolderContentsWriteHostProbes(app, { screenshot, paint })],
      ["structural-cell-writes", app => globalThis.runStructuralCellWriteHostProbes(app, { screenshot, paint })],
      ["structural-insert", app => globalThis.runStructuralInsertHostProbes(app, { screenshot, paint })],
      ["structural-owned-html", app => globalThis.runStructuralOwnedHtmlHostProbes(app, { screenshot, paint })],
    ] : []),
    ["assistant-output", app => globalThis.runAssistantOutputHostProbes(app, { outputDirectory, historicalFixture, screenshot, paint, key })],
  ]) {
    try {
      const result = await probe(app);
      peerResults[name] = result;
      checks.push(...result.checks);
      failures.push(...(result.failures ?? []));
      limitations.push(...(result.limitations ?? []));
    } catch (error) {
      if (name === "assistant-output") peerResults[name] = { cases: window.desktopAssistantOutputCases ?? [], error: String(error) };
      if (error.hostProbeResult) {
        peerResults[name] = error.hostProbeResult;
        checks.push(...error.hostProbeResult.checks);
      }
      failures.push(name + ": " + String(error));
      await screenshot(name + "-failure");
      await key("Escape", 27);
    }
  }
  const clipNote = app.vault.getFileByPath("Clipboard.md");
  await editing.openFile(clipNote, { active: true, state: { mode: "source" } });
  app.workspace.setActiveLeaf(editing, { focus: true });
  editing.view.editor.setCursor({ line: 2, ch: 3 });
  editing.view.editor.focus();
  window.focus();
  check(app.commands.executeCommandById("structural-tables:copy-current-table-as-html"), "Structural Tables HTML copy unavailable");
  return result;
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

async function chooseNativeFolder(directory, format, target) {
  const xdo = (...args) => spawnSync("xdotool", args, { encoding: "utf8", timeout: 3000 });
  const dialog = () => xdo("search", "--onlyvisible", "--name", "^DocWen — " + format + " — Choose output folder$").stdout?.trim();
  const deadline = Date.now() + 20000;
  let id;
  while (!(id = dialog()) && Date.now() < deadline) {
    // A failed menu lookup or export can show an error before any GTK dialog exists.
    // Keep its redacted technical evidence instead of reporting a folder timeout.
    const failure = await target.evaluate("document.querySelector('.modal .docwen-error-details pre')?.textContent");
    if (failure) {
      let diagnostic;
      try { diagnostic = JSON.parse(failure); }
      catch { throw new Error("DocWen showed invalid diagnostics before folder selection"); }
      assert.ok(diagnostic?.redacted === true, "Expected redacted DocWen diagnostics");
      const code = value => typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_.-]{0,95}$/u.test(value) ? value : undefined;
      const summary = {
        code: code(diagnostic.code), phase: code(diagnostic.details?.phase),
        systemCode: code(diagnostic.details?.systemCode),
        primaryCode: code(diagnostic.details?.primaryCode), primaryPhase: code(diagnostic.details?.primaryPhase),
        cleanupState: code(diagnostic.details?.cleanupState), ownershipState: code(diagnostic.details?.ownershipState),
        ownerStatus: code(diagnostic.details?.ownerStatus),
        warnings: Array.isArray(diagnostic.warnings) ? diagnostic.warnings.map(item => code(item?.code)).filter(Boolean) : [],
      };
      throw new Error("DocWen stopped before the " + format + " folder dialog: " + JSON.stringify(summary));
    }
    await delay(100);
  }
  assert.ok(id, "Native DocWen output folder dialog did not open");
  const send = (...args) => {
    const result = xdo(...args);
    assert.equal(result.status, 0, result.stderr || String(result.error));
  };
  send("windowfocus", "--sync", id);
  send("key", "--clearmodifiers", "ctrl+l");
  await delay(150);
  send("type", "--clearmodifiers", directory);
  send("key", "Return");
  // Some GTK versions navigate to the typed directory before confirming it.
  await delay(600);
  if (dialog() === id) send("key", "Return");
  // Newer GTK location entries may keep Return inside the entry. Use the
  // visible Open button's native mnemonic, still only in this exact chooser.
  // The subsequent application review must show the exact requested directory.
  await delay(600);
  if (dialog() === id) {
    send("key", "--clearmodifiers", "alt+o");
    await delay(600);
    if (dialog() === id) send("key", "--clearmodifiers", "alt+o");
  }
  const confirmDeadline = Date.now() + 5000;
  while (dialog() === id && Date.now() < confirmDeadline) await delay(100);
  if (dialog() === id) {
    const captured = spawnSync("import", ["-window", "root", path.join(evidence, "native-folder-unconfirmed.png")], { timeout: 5000 });
    await writeFile(path.join(evidence, "native-folder-unconfirmed.json"), JSON.stringify({
      window: id, focus: xdo("getwindowfocus", "getwindowname").stdout,
      screenshotStatus: captured.status,
    }, null, 2) + "\n");
    send("key", "Escape");
    throw new Error("Native directory chooser remained open after navigating to and confirming the requested directory");
  }
}

async function driveDesktop(stopped, outputDirectory) {
  while (!stopped()) {
    const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
    for (const page of pages.filter(page => page.type === "page" && page.webSocketDebuggerUrl)) {
      let target;
      try {
        target = await remote(page.webSocketDebuggerUrl);
        if (await target.evaluate("globalThis.desktopProbeForeground")) {
          let result;
          try {
            await target.call("Page.bringToFront");
            const title = await target.evaluate("document.title");
            const pattern = "^" + title.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&") + "$";
            const found = spawnSync("xdotool", ["search", "--onlyvisible", "--name", pattern], { encoding: "utf8", timeout: 3000 });
            const ids = (found.stdout ?? "").trim().split("\n").filter(Boolean);
            assert.equal(ids.length, 1, "Expected one visible foreground owner for " + title);
            const raised = spawnSync("xdotool", ["windowraise", ids[0]], { encoding: "utf8", timeout: 3000 });
            assert.equal(raised.status, 0, raised.stderr || String(raised.error));
            const focused = spawnSync("xdotool", ["windowfocus", "--sync", ids[0]], { encoding: "utf8", timeout: 3000 });
            assert.equal(focused.status, 0, focused.stderr || String(focused.error));
            const current = spawnSync("xdotool", ["getwindowfocus"], { encoding: "utf8", timeout: 3000 });
            assert.equal(current.status, 0, current.stderr || String(current.error));
            const focusedWindowId = current.stdout.trim();
            assert.equal(focusedWindowId, ids[0], "Native focus did not reach the requested owner");
            result = { title, windowId: ids[0], focusedWindowId, focusStatus: focused.status };
          } catch (error) { result = { error: error.message }; }
          await target.evaluate("globalThis.desktopProbeForegroundResult = " + JSON.stringify(result)
            + "; globalThis.desktopProbeForeground = null");
        }
        const resize = await target.evaluate("globalThis.desktopProbeResize");
        if (resize) {
          let result;
          try {
            const title = await target.evaluate("document.title");
            const pattern = "^" + title.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&") + "$";
            const found = spawnSync("xdotool", ["search", "--onlyvisible", "--name", pattern], { encoding: "utf8", timeout: 3000 });
            const ids = (found.stdout ?? "").trim().split("\n").filter(Boolean);
            assert.equal(ids.length, 1, "Expected one visible native window for " + title);
            const hints = spawnSync("xprop", ["-id", ids[0], "WM_NORMAL_HINTS"], { encoding: "utf8", timeout: 3000 }).stdout ?? "";
            const minimum = hints.match(/minimum size: (\d+) by (\d+)/u);
            const width = Math.max(resize.width, minimum ? Number(minimum[1]) : 0);
            const height = Math.max(resize.height, minimum ? Number(minimum[2]) : 0);
            const resized = spawnSync("xdotool", ["windowsize", "--sync", ids[0], String(width), String(height)], { encoding: "utf8", timeout: 3000 });
            assert.equal(resized.status, 0, resized.stderr || String(resized.error));
            result = { title, requested: resize, applied: { width, height }, minimum: minimum ? { width: Number(minimum[1]), height: Number(minimum[2]) } : null };
          } catch (error) { result = { error: error.message }; }
          await target.evaluate("globalThis.desktopProbeResizeResult = " + JSON.stringify(result) + "; globalThis.desktopProbeResize = null");
        }
        const label = await target.evaluate("globalThis.desktopProbeScreenshot");
        if (typeof label === "string") {
          assert.match(label, /^[a-zA-Z0-9-]+$/u);
          await target.call("Page.bringToFront");
          const clip = await target.evaluate("globalThis.desktopProbeScreenshotClip");
          const shot = await target.call("Page.captureScreenshot", {
            format: "png", captureBeyondViewport: false, ...(clip ? { clip } : {}),
          });
          await writeFile(path.join(evidence, label + ".png"), Buffer.from(shot.data, "base64"));
          captures.push({ label, ...(clip ? { clip } : {}), ...(await target.evaluate(`({
            width: innerWidth, height: innerHeight, theme: document.body.className,
            focus: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.slice(0, 80)
          })`)) });
          await target.evaluate("globalThis.desktopProbeScreenshot = null; globalThis.desktopProbeScreenshotClip = null");
        }
        const nativeLabel = await target.evaluate("globalThis.desktopProbeNativeScreenshot");
        if (typeof nativeLabel === "string") {
          assert.match(nativeLabel, /^[a-zA-Z0-9-]+$/u);
          const captured = spawnSync("import", ["-window", "root", path.join(evidence, nativeLabel + ".png")], { timeout: 5000 });
          assert.equal(captured.status, 0, captured.stderr?.toString() || String(captured.error));
          captures.push({ label: nativeLabel, surface: "native-desktop-root", ...(await target.evaluate(`({
            width: innerWidth, height: innerHeight, theme: document.body.className,
            focus: document.activeElement?.getAttribute('aria-labelledby')
          })`)) });
          await target.evaluate("globalThis.desktopProbeNativeScreenshot = null");
        }
        const nativeKey = await target.evaluate("globalThis.desktopProbeNativeKey");
        if (typeof nativeKey === "string") {
          assert.ok(["Return", "Escape"].includes(nativeKey), "Unexpected native menu key");
          if (nativeKey === "Return") {
            const title = await target.evaluate("document.title");
            const pattern = "^" + title.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&") + "$";
            const found = spawnSync("xdotool", ["search", "--onlyvisible", "--name", pattern], { encoding: "utf8", timeout: 3000 });
            const ids = (found.stdout ?? "").trim().split("\n").filter(Boolean);
            assert.equal(ids.length, 1, "Expected one native menu owner window for " + title);
            const focused = spawnSync("xdotool", ["windowfocus", "--sync", ids[0]], { timeout: 3000 });
            assert.equal(focused.status, 0, focused.stderr?.toString() || String(focused.error));
          }
          const sent = spawnSync("xdotool", ["key", "--clearmodifiers", nativeKey], { timeout: 3000 });
          assert.equal(sent.status, 0, sent.stderr?.toString() || String(sent.error));
          await target.evaluate("globalThis.desktopProbeNativeKey = null");
        }
        const key = await target.evaluate("globalThis.desktopProbeKey");
        if (key) {
          await target.call("Page.bringToFront");
          for (const type of ["keyDown", "keyUp"]) await target.call("Input.dispatchKeyEvent", { type, ...key });
          await target.evaluate("globalThis.desktopProbeKey = null");
        }
        const pointer = await target.evaluate("globalThis.desktopProbePointer");
        if (pointer) {
          await target.call("Page.bringToFront");
          const point = { x: pointer.x, y: pointer.y };
          if (pointer.native) {
            let result;
            try {
              assert.equal(pointer.button, "left", "Only a left native diagnostic click is supported");
              const owner = await target.evaluate("globalThis.desktopProbeForegroundResult");
              assert.ok(owner?.windowId && !owner.error, "Native pointer owner was not established");
              const moved = spawnSync("xdotool", ["mousemove", "--sync", "--window", owner.windowId,
                String(Math.round(point.x)), String(Math.round(point.y))], { encoding: "utf8", timeout: 3000 });
              assert.equal(moved.status, 0, moved.stderr || String(moved.error));
              const clicked = spawnSync("xdotool", ["click", "--clearmodifiers", "1"], { encoding: "utf8", timeout: 3000 });
              assert.equal(clicked.status, 0, clicked.stderr || String(clicked.error));
              result = { windowId: owner.windowId, point, moveStatus: moved.status, clickStatus: clicked.status };
            } catch (error) { result = { error: error.message }; }
            await target.evaluate("globalThis.desktopProbeNativePointerResult = " + JSON.stringify(result));
          } else {
            if (!pointer.skipMove) await target.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
            if (pointer.button !== "hover") {
              for (let clickCount = 1; clickCount <= (pointer.clickCount ?? 1); clickCount++) {
                for (const type of ["mousePressed", "mouseReleased"]) {
                  await target.call("Input.dispatchMouseEvent", { type, ...point, button: pointer.button ?? "left", clickCount });
                }
              }
            }
          }
          await target.evaluate("globalThis.desktopProbePointer = null");
        }
        const phase = await target.evaluate("globalThis.desktopProbeInput");
        if (phase === "folder") {
          await target.evaluate("globalThis.desktopProbeInput = 'sent folder'");
          try { await chooseNativeFolder(outputDirectory, "DOCX", target); }
          catch (error) { await target.evaluate("globalThis.desktopFolderError = " + JSON.stringify(error.message)); }
          continue;
        }
        if (typeof phase === "string" && phase.startsWith("assistant-output:")) {
          const name = phase.slice("assistant-output:".length);
          assert.match(name, /^grouped-(?:control|extra|edited|occupied)$/u);
          await target.evaluate("globalThis.desktopProbeInput = 'sent assistant output folder'");
          try { await chooseNativeFolder(path.join(outputDirectory, name), "MD", target); }
          catch (error) { await target.evaluate("globalThis.desktopFolderError = " + JSON.stringify(error.message)); }
          continue;
        }
        if (phase === "graph-table-paste") {
          await target.call("Page.bringToFront");
          await target.evaluate("globalThis.desktopProbeInput = 'sent graph-table-paste'");
          for (const type of ["keyDown", "keyUp"]) await target.call("Input.dispatchKeyEvent", {
            type, modifiers: 2, key: "v", code: "KeyV", windowsVirtualKeyCode: 86,
          });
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
  await session.evaluate("globalThis.runNumberPropertyHostProbes = " + runNumberPropertyHostProbes.toString());
  await session.evaluate("globalThis.runNumberWikiHostProbes = " + runNumberWikiHostProbes.toString());
  await session.evaluate("globalThis.runGraphTableHostProbes = " + runGraphTableHostProbes.toString());
  await session.evaluate("globalThis.runAssistantOutputHostProbes = " + runAssistantOutputHostProbes.toString());
  await session.evaluate("globalThis.runAssistantContextHostProbes = " + runAssistantContextHostProbes.toString());
  await session.evaluate("globalThis.runChronoTaskWriteHostProbes = " + runChronoTaskWriteHostProbes.toString());
  await session.evaluate("globalThis.runChronoModalDirectionHostProbes = " + runChronoModalDirectionHostProbes.toString());
  await session.evaluate("globalThis.runFolderContentsWriteHostProbes = " + runFolderContentsWriteHostProbes.toString());
  await session.evaluate("globalThis.runStructuralCellWriteHostProbes = " + runStructuralCellWriteHostProbes.toString());
  await session.evaluate("globalThis.runStructuralInsertHostProbes = " + runStructuralInsertHostProbes.toString());
  await session.evaluate("globalThis.runStructuralOwnedHtmlHostProbes = " + runStructuralOwnedHtmlHostProbes.toString());
  const args = {
    ids: [...Object.keys(peers), "docwen-assistant"], outputDirectory: path.join(work, "exports"),
    chronoBaselineCss: await readFile(path.join(evidence, "chrono-baseline.css"), "utf8"),
    settingsScreenshotMode,
    historicalFixture: historical ? fileURLToPath(new URL("../fixtures/Formats/01-docx.docx", import.meta.url)) : null,
    wikiLine, extendedPeers: Boolean(process.env.DESKTOP_PEER_COMMITS),
  };
  let done = false;
  const driver = driveDesktop(() => done, args.outputDirectory).catch(error => console.error("Pop-out input driver:", error.message));
  const probe = `(${runInVault.toString()})(${JSON.stringify(args)}, ${visitSettingsPages.toString()}, ${shouldCaptureSettingsPage.toString()})`;
  const result = await session.evaluate(probe).finally(() => { done = true; });
  await driver;
  await writeFile(path.join(evidence, "host-results.json"), JSON.stringify(result, null, 2) + "\n");
  await writeFile(path.join(evidence, "assistant-output-conflicts.json"), JSON.stringify(result.peerResults["assistant-output"], null, 2) + "\n");
  console.log(JSON.stringify({ completed: result.checks, failures: result.failures }));
  const beforeSource = Buffer.from(result.sourceSnapshots.before, "utf8");
  const afterSource = await readFile(path.join(work, "vault", result.sourceSnapshots.path));
  await writeFile(path.join(evidence, "assistant-source-before.md"), beforeSource);
  await writeFile(path.join(evidence, "assistant-source-after.md"), afterSource);
  await writeFile(path.join(evidence, "assistant-declared-image.png"), await readFile(path.join(work, "vault/assets/witness.png")));
  await writeFile(path.join(evidence, "source-integrity.json"), JSON.stringify({
    path: result.sourceSnapshots.path,
    beforeSha256: createHash("sha256").update(beforeSource).digest("hex"),
    afterSha256: createHash("sha256").update(afterSource).digest("hex"),
    rendererAfterSha256: createHash("sha256").update(result.sourceSnapshots.after, "utf8").digest("hex"),
    bytes: { before: beforeSource.length, after: afterSource.length },
  }, null, 2) + "\n");
  assert.ok(beforeSource.equals(afterSource), "Export or a later peer probe changed the original source file");
  assert.ok(afterSource.equals(Buffer.from(result.sourceSnapshots.after, "utf8")), "Final source bytes differ from the renderer readback");
  const files = (await readdir(args.outputDirectory, { withFileTypes: true })).filter(entry => entry.isFile() && /\.docx$/i.test(entry.name));
  if (historical) {
    assert.equal(result.export?.scope, "historical-upgrade");
    assert.equal(files.length, 0, "An incompatible Core must not publish a DOCX");
    await writeFile(path.join(evidence, "artifact-inspection.json"), JSON.stringify({
      scope: "historical-upgrade", version: core, coreArchiveSha256, publishedWordFiles: 0,
      notices: result.export.notices,
    }, null, 2) + "\n");
  } else {
    assert.equal(files.length, 1, result.failures.find(message => message.startsWith("Assistant export:"))
      ?? "Expected one published Word document in the chosen folder");
    const output = path.join(args.outputDirectory, files[0].name);
    const inspect = spawnSync("python3", ["-c", [
      "import sys, zipfile, xml.etree.ElementTree as ET",
      "with zipfile.ZipFile(sys.argv[1]) as document:",
      "  names = document.namelist()",
      "  root = ET.fromstring(document.read('word/document.xml'))",
      "  rels = ET.fromstring(document.read('word/_rels/document.xml.rels'))",
      "  media = [name for name in names if name.startswith('word/media/')]",
      "  image_rels = [item for item in rels if item.attrib.get('Type', '').endswith('/image')]",
      "  hyperlink_rels = [item for item in rels if item.attrib.get('Type', '').endswith('/hyperlink')]",
      "  pngs = [document.read(name) for name in media if name.lower().endswith('.png')]",
      "text = ''.join(n.text or '' for n in root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t'))",
      "assert '317592' in text and 'Witness from the Obsidian editor.' in text",
      "assert 'Table witness' in text and 'Ordered row' in text and 'first' in text",
      "assert root.find('.//{http://schemas.openxmlformats.org/wordprocessingml/2006/main}tbl') is not None",
      "assert image_rels and open(sys.argv[4], 'rb').read() in pngs, 'declared PNG bytes missing from DOCX'",
      "matching_ids = {item.attrib['Id'] for item in hyperlink_rels if item.attrib.get('Target') == sys.argv[2] and item.attrib.get('TargetMode') == 'External'}",
      "assert matching_ids, 'missing external Obsidian hyperlink relationship'",
      "hyperlinks = root.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}hyperlink')",
      "assert any(item.attrib.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id') in matching_ids and ''.join(node.text or '' for node in item.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t')) == 'Wiki navigation target' for item in hyperlinks), 'missing visible Word hyperlink to the matching relationship'",
      "assert 'Navigation-only fixture.' not in text, 'ordinary navigation incorrectly embedded the target note body'",
      "if sys.argv[3] == 'escaped': assert '!Wiki navigation target' in text, 'escaped punctuation was lost'",
    ].join("\n"), output, result.wikiNavigation.expectedHref, result.wikiNavigation.wikiCase,
      path.join(evidence, "assistant-declared-image.png")], { encoding: "utf8" });
    assert.equal(inspect.status, 0, inspect.stderr);
    const delivered = await readFile(output);
    await writeFile(path.join(evidence, "assistant-export.docx"), delivered);
    await writeFile(path.join(evidence, "artifact-inspection.json"), JSON.stringify({
      path: files[0].name, bytes: delivered.length,
      sha256: createHash("sha256").update(delivered).digest("hex"),
      checks: ["ZIP opens independently", "Word document XML contains both editor witnesses and the table", "Word document relationships point to an embedded PNG image",
        "Visible Word hyperlink references the host-resolved external Obsidian target (" + result.wikiNavigation.wikiCase + ")",
        "Ordinary navigation does not embed the target note body"],
    }, null, 2) + "\n");
  }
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
  console.log(JSON.stringify({ passed: [...result.checks, historical
    ? "verified upgrade guidance and no published Word document"
    : "reopened the delivered DOCX and verified both editor witnesses",
    "Structural Tables HTML copy exported Unicode plain text and HTML to xclip; Obsidian read multiline Unicode from xclip"] }));
  assert.deepEqual(result.failures, []);
} catch (error) {
  console.error(diagnostic);
  if (session) {
    try {
      const partial = await session.evaluate("globalThis.desktopProbeResult");
      if (partial) await writeFile(path.join(evidence, "host-results.json"), JSON.stringify({ ...partial, fatalError: String(error) }, null, 2) + "\n");
      const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
      const windows = [];
      for (const [index, page] of pages.filter(page => page.type === "page" && page.webSocketDebuggerUrl).entries()) {
        const target = await remote(page.webSocketDebuggerUrl);
        try {
          const shot = await target.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
          await writeFile(path.join(evidence, `failure-window-${index}.png`), Buffer.from(shot.data, "base64"));
          windows.push(await target.evaluate(`({ title: document.title,
            visibleDialogs: [...document.querySelectorAll('.modal-container')].filter(el => el.getBoundingClientRect().width).map(el => el.textContent),
            notices: [...document.querySelectorAll('.notice')].map(el => el.textContent) })`));
        } finally { target.close(); }
      }
      await writeFile(path.join(evidence, "failure-windows.json"), JSON.stringify(windows, null, 2) + "\n");
    } catch (captureError) { console.error("Partial host evidence:", captureError.message); }
  }
  await writeFile(path.join(evidence, "failure.txt"), String(error.stack ?? error) + "\n" + diagnostic);
  throw error;
} finally {
  await writeFile(path.join(evidence, "screenshots.json"), JSON.stringify(captures, null, 2) + "\n");
  session?.close();
  runtime.kill();
}
