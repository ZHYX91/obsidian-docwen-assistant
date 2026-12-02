import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { assistantLeaf, createAssistantViewActions, useObsidianDom } from "./helpers/obsidian-dom";
import DocWenPlugin from "../src/main";
import { AssistantView } from "../src/assistant-view";
import { getCurrentLocale, initI18n, t } from "../src/i18n";
import { DEFAULT_SETTINGS } from "../src/settings-model";
import { OperationCoordinator } from "../src/runtime/operation-coordinator";
import { SettingsSaveCoordinator } from "../src/runtime/settings-save";
import { proofreadSourceDigest } from "../src/host/proofread-source";
import type { ProofreadIssue } from "../src/docwen";

vi.mock("obsidian", async () => import("./helpers/obsidian-dom"));

const fixtures: Array<{ view: AssistantView; operations: OperationCoordinator }> = [];
useObsidianDom();

beforeEach(() => {
  document.documentElement.dir = "ltr";
  initI18n("en");
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.view.onClose();
    fixture.operations.dispose();
  }
});

async function createFixture() {
  const operations = new OperationCoordinator();
  const leaves: Array<{ view: AssistantView }> = [];
  const sidebar = assistantLeaf();
  const app = sidebar.app;
  const lookup = vi.fn(app.vault.getAbstractFileByPath);
  app.vault.getAbstractFileByPath = lookup;
  Object.assign(app.workspace, { getLeavesOfType: (type: string) => type === "docwen-proofread-view" ? leaves : [sidebar.center] });
  const view = new AssistantView(sidebar as never, operations, createAssistantViewActions());
  leaves.push({ view });
  const saved: unknown[] = [];
  const plugin = new DocWenPlugin(app as never, { id: "docwen-assistant" } as never);
  plugin.settings = { ...DEFAULT_SETTINGS, language: "en" };
  Object.assign(plugin, {
    settingsSaves: new SettingsSaveCoordinator(async (snapshot) => { saved.push(snapshot); }),
  });
  await view.onOpen();
  const root = view.containerEl.children[1] as HTMLElement;
  fixtures.push({ view, operations });
  return { plugin, view, operations, root, saved, lookup };
}

function issue(text: string, offset: number, rule = "typo"): ProofreadIssue {
  return {
    rule_key: rule,
    matched_text: text,
    error_text: text,
    suggestion: "",
    error_type: "fixture",
    source: "fixture",
    range: {
      start: { offset, line: offset, column: 0 },
      end: { offset: offset + 1, line: offset, column: 1 },
    },
  };
}

describe("proofreading view DOM integration", () => {
  it("releases a closed report's DOM and opening reference while preserving reopen generations", async () => {
    const { view, root } = await createFixture();
    Object.assign(view.leaf, { view });
    view.updateResults(Array.from({ length: 401 }, (_, index) => issue(`issue-${index}`, index)), view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    const loadMore = root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!;
    const currentOpening = AssistantView.captureLeafOpening(view.leaf);
    const openings = Reflect.get(AssistantView, "leafOpenings") as WeakMap<object, { count: number; view?: AssistantView }>;
    const count = openings.get(view.leaf)!.count;
    expect(currentOpening()).toBe(true);
    await view.onClose();
    expect.soft(root.childElementCount).toBe(0);
    expect.soft(loadMore.isConnected).toBe(false);
    expect(openings.get(view.leaf)?.count).toBe(count);
    expect.soft(openings.get(view.leaf)?.view === view).toBe(false);
    expect(currentOpening()).toBe(false);
    loadMore.click();
    expect.soft(root.childElementCount).toBe(0);
    await view.onOpen();
    expect(openings.get(view.leaf)).toEqual({ count: count + 1, view });
    expect(currentOpening()).toBe(false);
    expect(AssistantView.captureLeafOpening(view.leaf)()).toBe(true);
  });

  it("does not release a replacement view's opening record when an older view closes late", async () => {
    const { view, operations } = await createFixture();
    Object.assign(view.leaf, { view });
    const replacement = new AssistantView(view.leaf, operations, createAssistantViewActions());
    fixtures.push({ view: replacement, operations });
    Object.assign(view.leaf, { view: replacement });
    await replacement.onOpen();
    const isReplacementCurrent = AssistantView.captureLeafOpening(view.leaf);
    await view.onClose();
    expect(isReplacementCurrent()).toBe(true);
    const openings = Reflect.get(AssistantView, "leafOpenings") as WeakMap<object, { count: number; view?: AssistantView }>;
    expect(openings.get(view.leaf)?.view).toBe(replacement);
  });

  it("uses the report's document for keyboard focus in a popout", async () => {
    const { view, root } = await createFixture();
    const reportDocument = root.ownerDocument;
    const otherWindow = new Window();
    try {
      vi.stubGlobal("document", otherWindow.document);
      view.updateResults(Array.from({ length: 201 }, (_, index) => issue(`issue-${index}`, index)), view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
      const more = root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!;
      more.focus();
      more.click();
      expect(reportDocument.activeElement?.textContent).toContain("issue-200");
      expect(otherWindow.document.activeElement).toBe(otherWindow.document.body);
    } finally {
      vi.stubGlobal("document", reportDocument);
      await otherWindow.happyDOM.close();
    }
  });

  it("bounds the initial DOM for ten thousand issues and reports the full total", async () => {
    const { view, root } = await createFixture();
    view.updateResults(Array.from({ length: 10_000 }, (_, index) => issue(`issue-${index}`, index)), view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    expect(root.querySelectorAll(".docwen-proofread-item")).toHaveLength(200);
    expect(root.querySelector(".docwen-proofread-count")?.textContent).toBe(t("proofreadIssueCount", { shown: "200", total: "10000" }));
    expect(root.querySelector(".docwen-proofread-more")?.textContent).toBe(t("proofreadLoadMore", { count: "200" }));
  });

  it("makes every issue reachable, keeps scroll, and moves keyboard focus into each new batch", async () => {
    const { view, root } = await createFixture();
    view.updateResults(Array.from({ length: 401 }, (_, index) => issue(`issue-${index}`, index)), view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    const first = root.querySelector(".docwen-proofread-item");
    const sort = root.querySelectorAll(".docwen-proofread-btn")[1];
    for (const [count, firstNew] of [[400, 200], [401, 400]]) {
      root.querySelector<HTMLElement>(".docwen-proofread-list")!.scrollTop = 480;
      const more = root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!;
      more.focus();
      more.click();
      expect(root.querySelectorAll(".docwen-proofread-item")).toHaveLength(count);
      expect(root.querySelector(".docwen-proofread-item")).toBe(first);
      expect(root.querySelectorAll(".docwen-proofread-btn")[1]).toBe(sort);
      expect(document.activeElement?.textContent).toContain(`issue-${firstNew}`);
      expect(root.querySelector<HTMLElement>(".docwen-proofread-list")?.scrollTop).toBe(480);
    }
    expect(root.querySelector(".docwen-proofread-more")).toBeNull();
    expect(root.querySelectorAll(".docwen-proofread-item")[400].textContent).toContain("issue-400");
  });

  it("retains loaded results across sorting and RTL locale changes, and resets for a new report", async () => {
    const { plugin, view, root } = await createFixture();
    const issues = Array.from({ length: 450 }, (_, index) => issue(`issue-${index}`, index, index === 449 ? "sensitive" : "typo"));
    view.updateResults(issues, view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!.click();
    root.querySelectorAll<HTMLButtonElement>(".docwen-proofread-btn")[1].click();
    expect(root.querySelectorAll(".docwen-proofread-item")).toHaveLength(400);
    expect(root.querySelector(".docwen-proofread-item")?.textContent).toContain("issue-449");
    const more = root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!;
    more.focus();
    plugin.settings.language = "ar";
    await plugin.saveSettings();
    expect(root.getAttribute("dir")).toBe("rtl");
    expect(document.activeElement?.textContent).toBe(t("proofreadLoadMore", { count: "50" }));
    expect(root.querySelectorAll(".docwen-proofread-item")).toHaveLength(400);
    const obsolete = root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!;
    view.updateResults(issues, view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    obsolete.click();
    expect(root.querySelectorAll(".docwen-proofread-item")).toHaveLength(200);
    const closed = root.querySelector<HTMLButtonElement>(".docwen-proofread-more")!;
    await view.onClose();
    closed.click();
    expect(closed.isConnected).toBe(false);
    expect(root.querySelectorAll(".docwen-proofread-item")).toHaveLength(0);
  });

  it("renders the initial empty state even when no operation is owned", async () => {
    const { root } = await createFixture();
    expect(root.querySelector('.docwen-proofread-status')?.textContent).toBe(t("sidebarProofreadNotRun"));
  });

  it("updates an open report through saveSettings, including direction and accessible labels", async () => {
    const { plugin, view, root, saved } = await createFixture();
    view.updateResults([], view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    plugin.settings.language = "zh-CN";
    await plugin.saveSettings();
    expect(getCurrentLocale()).toBe("zh-cn");
    expect(root.querySelector(".docwen-proofread-status")?.textContent).toBe(t("proofreadNoIssues"));
    expect(root.querySelector('[data-docwen-view-key="proofread-current-file"]')?.textContent).toBe(t("sidebarProofreadAgain"));
    expect(root.getAttribute("lang")).toBe("zh-cn");
    expect(root.getAttribute("dir")).toBe("ltr");

    plugin.settings.language = "ar";
    await plugin.saveSettings();
    expect(root.querySelector(".docwen-proofread-status")?.textContent).toBe(t("proofreadNoIssues"));
    expect(root.getAttribute("lang")).toBe("ar");
    expect(root.getAttribute("dir")).toBe("rtl");
    expect(saved).toHaveLength(2);
  });

  it("does not replace controls or lose focus for another operation or an unchanged locale", async () => {
    const { plugin, view, operations, root } = await createFixture();
    view.updateResults([], view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    const refresh = root.querySelector<HTMLButtonElement>("button")!;
    refresh.focus();
    const unrelated = operations.begin({ key: "export:Other.md", kind: "export" });
    expect(refresh.isConnected).toBe(true);
    expect(document.activeElement).toBe(refresh);
    unrelated.finish();
    await plugin.saveSettings();
    expect(root.querySelector("button")).toBe(refresh);
    expect(document.activeElement).toBe(refresh);
  });

  it("updates running, cancelling and finished states for the same owned generation", async () => {
    const { view, root, operations } = await createFixture();
    const lease = operations.begin({ key: "proofread:Note.md", kind: "proofread" });
    view.ownOperation(lease, view.getCurrentFile()!);
    const cancel = root.querySelector<HTMLButtonElement>(".docwen-proofread-cancel")!;
    expect(cancel.disabled).toBe(false);
    expect(root.querySelector('.docwen-proofread-status[role="status"]:not([aria-busy="true"])')?.textContent).toContain(
      t("operationRunning", { operation: t("operationProofread") }),
    );
    cancel.click();
    expect(lease.signal.aborted).toBe(true);
    expect(root.querySelector(".docwen-proofread-cancel")?.getAttribute("aria-disabled")).toBe("true");
    expect(root.querySelector('.docwen-proofread-status[role="status"]:not([aria-busy="true"])')?.textContent).toContain(t("operationCancelling"));
    lease.finish();
    expect(root.querySelector(".docwen-proofread-cancel")).toBeNull();
    expect(root.querySelector(".docwen-proofread-status")?.textContent).toContain(t("proofreadCancelled"));
  });

  it("keeps cancellation in its main button and retains the last successful report", async () => {
    const { view, root, operations, lookup } = await createFixture();
    const file = view.getCurrentFile()!;
    view.updateResults([issue("original", 0)], file, proofreadSourceDigest(""), "0.24.1");
    const first = operations.begin({ key: "proofread", kind: "proofread" });
    const canPublishFirst = view.ownOperation(first, file);
    const latest = operations.begin({ key: "proofread", kind: "proofread" });
    view.ownOperation(latest, file);
    first.finish();
    expect(canPublishFirst()).toBe(false);
    const cancel = root.querySelector<HTMLButtonElement>(".docwen-proofread-cancel")!;
    cancel.focus();
    cancel.click();
    expect(document.activeElement).toBe(root.querySelector('[data-docwen-view-key="proofread-current-file"]'));
    expect(document.activeElement?.getAttribute("aria-disabled")).toBe("true");
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    latest.finish();
    expect(document.activeElement).toBe(elsewhere);
    expect(root.querySelector(".docwen-proofread-item")?.textContent).toContain("original");
    const failed = operations.begin({ key: "proofread", kind: "proofread" });
    view.ownOperation(failed, file);
    failed.finish();
    const retained = root.querySelector<HTMLButtonElement>(".docwen-proofread-item")!;
    lookup.mockReturnValueOnce(null);
    retained.click();
    expect(lookup).toHaveBeenCalledWith(file.path);
    await vi.waitFor(() => expect(root.querySelector(".docwen-proofread-status")?.textContent).toBe(t("proofreadSourceChanged")));
    expect(root.querySelector(".docwen-proofread-item")).toBeNull();
  });

  it("preserves the focused issue and list scroll across a language change", async () => {
    const { plugin, view, root } = await createFixture();
    view.updateResults([issue("first", 1), issue("second", 2)], view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    root.querySelectorAll<HTMLButtonElement>(".docwen-proofread-item")[1].focus();
    const list = root.querySelector<HTMLElement>(".docwen-proofread-list")!;
    list.scrollTop = 120;
    plugin.settings.language = "zh-CN";
    await plugin.saveSettings();
    expect(document.activeElement?.textContent).toContain("second");
    expect(document.activeElement?.textContent).toContain(t("settingsProofreadTypo"));
    expect(root.querySelector<HTMLElement>(".docwen-proofread-list")?.scrollTop).toBe(120);
  });

  it("retains the sort control's keyboard focus after activation", async () => {
    const { view, root } = await createFixture();
    view.updateResults([issue("later", 2, "symbol_pair"), issue("earlier", 1)], view.getCurrentFile()!, proofreadSourceDigest(""), "0.24.1");
    const sort = root.querySelectorAll<HTMLButtonElement>(".docwen-proofread-btn")[1];
    sort.focus();
    sort.click();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(t("proofreadSortByLine"));
    expect(root.querySelector(".docwen-proofread-item")?.textContent).toContain("later");
  });

  it("does not take focus from settings or render a closed view on language changes", async () => {
    const { plugin, view, root } = await createFixture();
    const external = document.body.appendChild(document.createElement("input"));
    external.focus();
    plugin.settings.language = "ar";
    await plugin.saveSettings();
    expect(document.activeElement).toBe(external);
    await view.onClose();
    const closedContent = root.textContent;
    plugin.settings.language = "en";
    await plugin.saveSettings();
    expect(root.textContent).toBe(closedContent);
    await view.onOpen();
    expect(root.getAttribute("dir")).toBe("ltr");
    expect(root.getAttribute("lang")).toBe("en");
  });
});
