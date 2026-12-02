import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldCaptureSettingsPage, visitSettingsPages } from "./settings-evidence.mjs";

function settingsContainer(scrollport = null) {
  return {
    ownerDocument: { defaultView: { getComputedStyle: element => ({ overflowY: element.overflowY }) } },
    parentElement: scrollport,
    scrollHeight: 600,
    clientHeight: 250,
    overflowY: "hidden",
  };
}

test("keeps English first pages, all narrow pages and Chinese and Arabic first tabs in representative mode", () => {
  const cases = [
    [{}, 0, true],
    [{}, 1, false],
    [{ narrow: true }, 2, true],
    [{ locale: "ar" }, 0, true],
    [{ locale: "zh-CN" }, 0, true],
    [{ locale: "zh" }, 0, true],
    [{ locale: "zh-TW" }, 0, false],
    [{ locale: "de" }, 0, false],
    [{ locale: "ar", tab: 1 }, 0, false],
    [{ locale: "zh-CN" }, 1, false],
  ];
  for (const [specimen, page, representative] of cases) {
    assert.equal(shouldCaptureSettingsPage("representative", specimen, page), representative);
    assert.equal(shouldCaptureSettingsPage("full", specimen, page), true);
  }
});

test("visits and checks the same scroll positions with or without continuation screenshots", async () => {
  const scrollport = { scrollHeight: 700, clientHeight: 250, scrollTop: 53, overflowY: "auto" };
  const container = settingsContainer(scrollport);
  for (const mode of ["representative", "full"]) {
    const positions = [];
    const screenshots = [];
    assert.equal(await visitSettingsPages(container, "settings-tab", page => {
      positions.push(scrollport.scrollTop);
      if (shouldCaptureSettingsPage(mode, {}, page)) screenshots.push(page);
    }), 4);
    assert.deepEqual(positions, [0, 212, 424, 450]);
    assert.deepEqual(screenshots, mode === "full" ? [0, 1, 2, 3] : [0]);
    assert.equal(scrollport.scrollTop, 53);
  }
});

test("visits an unscrollable panel once and restores the scroll position after an error", async () => {
  const pages = [];
  assert.equal(await visitSettingsPages(settingsContainer(), "settings-tab", page => pages.push(page)), 1);
  assert.deepEqual(pages, [0]);
  const scrollport = { scrollHeight: 500, clientHeight: 250, scrollTop: 13, overflowY: "auto" };
  const original = new Error("observation failed after scrolling");
  await assert.rejects(visitSettingsPages(settingsContainer(scrollport), "settings-tab", page => {
    if (page === 1) throw original;
  }), error => error === original);
  assert.equal(scrollport.scrollTop, 13);
});
