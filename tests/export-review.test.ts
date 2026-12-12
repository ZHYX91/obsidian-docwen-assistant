import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useObsidianDom } from "./helpers/obsidian-dom";
import { initI18n, t } from "../src/i18n";
import { buildExportSummary } from "../src/actions/export-summary";
import type { ConvertRequest } from "../src/docwen";

const state = vi.hoisted(() => ({ modal: null as { close(): void; contentEl: HTMLElement } | null }));
vi.mock("obsidian", () => ({
  Modal: class Modal {
    readonly contentEl = document.createElement("div");
    readonly titleEl = document.createElement("h2");
    open(): void {
      document.body.append(this.titleEl, this.contentEl);
      state.modal = this;
      (this as { onOpen?: () => void }).onOpen?.();
    }
    close(): void {
      (this as { onClose?: () => void }).onClose?.();
      this.titleEl.remove();
      this.contentEl.remove();
    }
  },
}));
useObsidianDom();
beforeEach(() => { initI18n("en"); state.modal = null; });

describe("detected-format confirmation", () => {
  it("shows the source and both formats as text before continuing", async () => {
    const { confirmDetectedFormat } = await import("../src/host/confirm");
    const pending = confirmDetectedFormat({} as never, new AbortController().signal, {
      sourceName: "Notes/<img src=x>.txt", declaredFormat: "txt", detectedFormat: "docx",
    });
    expect(Array.from(document.querySelectorAll("dd"), (item) => item.textContent))
      .toEqual(["Notes/<img src=x>.txt", "TXT", "DOCX"]);
    expect(document.querySelector("img")).toBeNull();
    expect(state.modal?.contentEl.textContent).toContain("Continuing will read the file as DOCX.");
    document.querySelector<HTMLButtonElement>(".mod-cta")!.click();
    await expect(pending).resolves.toBe(true);
  });

  it("localizes the reading decision and makes an absent declared format explicit", async () => {
    initI18n("zh-cn");
    const { confirmDetectedFormat } = await import("../src/host/confirm");
    const pending = confirmDetectedFormat({} as never, new AbortController().signal, {
      sourceName: "报告", declaredFormat: "", detectedFormat: "pdf",
    });
    expect(Array.from(document.querySelectorAll("dd"), (item) => item.textContent))
      .toEqual(["报告", "未声明", "PDF"]);
    expect(document.querySelector("h2")?.lang).toBe("zh-cn");
    expect(state.modal?.contentEl.textContent).toContain("继续后将按 PDF 格式读取。");
    state.modal!.close();
    await expect(pending).resolves.toBe(false);
  });

  it.each(["abort", "close", "cancel"])("refuses stale acceptance after %s", async (event) => {
    const { confirmDetectedFormat } = await import("../src/host/confirm");
    const controller = new AbortController();
    const pending = confirmDetectedFormat({} as never, controller.signal, {
      sourceName: "source.txt", declaredFormat: "txt", detectedFormat: "docx",
    });
    const approve = document.querySelector<HTMLButtonElement>(".mod-cta")!;
    if (event === "abort") controller.abort();
    else if (event === "close") state.modal!.close();
    else document.querySelector<HTMLButtonElement>("button:not(.mod-cta)")!.click();
    approve.click();
    await expect(pending).resolves.toBe(false);
  });
});

function request(overrides: Partial<ConvertRequest> = {}): ConvertRequest {
  return {
    target: "docx", outputDirectory: "/exports",
    inputs: [{ path: "/temporary/input.md", logicalPath: "Notes/Example.md", kind: "document", role: "source", mediaType: "text/markdown" }],
    ...overrides,
  };
}

describe("export summary", () => {
  it("allows long localized labels and values to wrap in their own export summary columns", async () => {
    const { confirmExport } = await import("../src/host/export-review");
    initI18n("de");
    const css = document.createElement("style");
    css.textContent = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    document.head.append(css);
    const review = confirmExport({} as never, [
      { label: t("exportReviewOptimization"), value: "Standard" },
    ], new AbortController().signal);

    const label = document.querySelector<HTMLElement>(".docwen-export-summary dt")!;
    const value = document.querySelector<HTMLElement>(".docwen-export-summary dd")!;
    expect(label.textContent).toBe("Konvertierungsvorlage");
    expect(window.getComputedStyle(label).overflowWrap).toBe("anywhere");
    expect(window.getComputedStyle(value).overflowWrap).toBe("anywhere");
    document.querySelector<HTMLButtonElement>(".mod-cta")!.click();
    await expect(review).resolves.toBe(true);
  });

  it.each([false, true])("shows the enforced Base64 placement in the review with OCR=%s", enableOcr => {
    const rows = buildExportSummary(request({
      target: "md", imageMode: "base64", ocrPlacement: "image_md", enableOcr,
      supportedOptions: ["image_mode", "ocr_placement", "recognize_text"],
    }), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(rows).toContainEqual({ label: t("settingsOcrPlacement"), value: t("settingsOcrPlacementMainMd") });
  });

  it("shows only settings accepted by the actual conversion route", () => {
    const rows = buildExportSummary(request({
      template: `template.docx.${"a".repeat(64)}`, cleanNumbering: "remove", addNumbering: "scheme.not.supported",
      supportedOptions: ["template_name", "remove_numbering"],
      markdown: { parts: [{ text: "private token" }] } as never,
    }), "text/markdown", { template: { id: `template.docx.${"a".repeat(64)}`, name: "Letter", origin: "builtin" } });
    expect(rows).toContainEqual({ label: t("exportReviewTemplate"), value: `Letter · ${t("pickerTemplateBuiltin")}` });
    expect(rows).toContainEqual({ label: t("settingsCleanNumbering"), value: t("settingsNumberingRemove") });
    expect(rows.some((row) => row.label === t("settingsAddNumbering"))).toBe(false);
    expect(JSON.stringify(rows)).not.toMatch(/private|temporary|scheme.not.supported/u);
  });

  it("distinguishes identically named templates by origin without changing request ids", () => {
    for (const origin of ["builtin", "custom"] as const) {
      const selected = { id: `template.docx.${(origin === "builtin" ? "a" : "b").repeat(64)}`, name: "Letter", origin };
      const input = request({ template: selected.id, supportedOptions: ["template_name"] });
      const rows = buildExportSummary(input, "text/markdown", { template: selected });
      expect(rows).toContainEqual({ label: t("exportReviewTemplate"), value: `Letter · ${t(origin === "builtin" ? "pickerTemplateBuiltin" : "pickerTemplateCustom")}` });
      expect(input.template).toBe(selected.id);
      expect(rows.some((row) => row.value === selected.id)).toBe(false);
    }
  });

  it("uses the same option aliases and normalization as spreadsheet conversion", () => {
    const rows = buildExportSummary(request({ target: "md", extractImages: true, enableOcr: false, tableMergeStrategy: "fill", supportedOptions: ["to_md_keep_images", "to_md_enable_ocr", "table_merge_strategy"] }), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(rows).toContainEqual({ label: t("settingsExtractImages"), value: t("exportReviewEnabled") });
    expect(rows).toContainEqual({ label: t("settingsEnableOcr"), value: t("exportReviewDisabled") });
    expect(rows).toContainEqual({ label: t("settingsTableMergeStrategy"), value: t("settingsTableMergeStrategyFill") });
    expect(rows.some((row) => row.label === t("settingsProofreadOnConvert"))).toBe(false);
  });

  it("shows proofreading disabled when no document checks are requested", () => {
    const rows = buildExportSummary(request(), "text/markdown");
    expect(rows.at(-1)?.value).toBe(t("exportReviewDisabled"));
  });

  it("never shows proofreading on spreadsheet exports", () => {
    const rows = buildExportSummary(request({ target: "xlsx" }), "text/markdown");
    expect(rows.some((row) => row.label === t("settingsProofreadOnConvert"))).toBe(false);
  });
});

describe("export review ownership", () => {
  it("uses only a matching in-session scheme label without making another query", () => {
    const input = request({ supportedOptions: ["add_numbering", "numbering_scheme"], addNumbering: "scheme.academic" });
    const effective = { add_numbering: true, numbering_scheme: "scheme.academic" };
    for (const id of ["scheme.academic", "scheme.other"]) {
      const rows = buildExportSummary(input, "text/markdown", { scheme: { id, name: "学术编号" } }, effective);
      const scheme = rows.find(row => row.label === t("settingsAddNumbering"));
      expect(scheme?.value).toBe(id === effective.numbering_scheme ? "学术编号" : "scheme.academic");
      expect(scheme?.resolveValue).toBeUndefined();
    }
  });

  it("shows the current scheme name as text while preserving the submitted ID", async () => {
    const { confirmExport } = await import("../src/host/export-review");
    const input = request({ supportedOptions: ["add_numbering", "numbering_scheme"], addNumbering: "scheme.academic" });
    const lookup = vi.fn().mockResolvedValueOnce("Academic <I>").mockResolvedValueOnce("学术编号");
    for (const [locale, name] of [["en", "Academic <I>"], ["zh-cn", "学术编号"]]) {
      initI18n(locale);
      const rows = buildExportSummary(input, "text/markdown", { numberingSchemeName: lookup });
      const review = confirmExport({} as never, rows, new AbortController().signal);
      const value = Array.from(document.querySelectorAll("dd")).find((cell) => cell.textContent === input.addNumbering)!;
      await vi.waitFor(() => expect(value.textContent).toBe(name));
      expect(value.childElementCount).toBe(0);
      document.querySelector<HTMLButtonElement>(".mod-cta")!.click();
      await expect(review).resolves.toBe(true);
    }
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledWith("scheme.academic", expect.anything());
    expect(input.addNumbering).toBe("scheme.academic");
  });

  it.each(["slow", "failed", "missing"])("can accept the ID fallback for a %s scheme lookup", async (scenario) => {
    const { confirmExport } = await import("../src/host/export-review");
    let finish!: (name: string) => void;
    const lookup = vi.fn((_id: string, _signal: AbortSignal) => {
      if (scenario === "failed") return Promise.reject(new Error("private error"));
      if (scenario === "missing") return Promise.resolve(undefined);
      return new Promise<string>((resolve) => { finish = resolve; });
    });
    const input = request({ supportedOptions: ["add_numbering", "numbering_scheme"], addNumbering: "scheme.custom" });
    const rows = buildExportSummary(input, "text/markdown", { numberingSchemeName: lookup });
    const review = confirmExport({} as never, rows, new AbortController().signal);
    const cell = Array.from(document.querySelectorAll("dd")).find((value) => value.textContent === input.addNumbering)!;
    await Promise.resolve();
    document.querySelector<HTMLButtonElement>(".mod-cta")!.click();
    await expect(review).resolves.toBe(true);
    expect(lookup.mock.calls[0][1].aborted).toBe(true);
    if (scenario === "slow") { finish("Late name"); await Promise.resolve(); }
    expect(cell.textContent).toBe("scheme.custom");
  });

  it("skips scheme discovery for defaults, disabled numbering and unsupported scheme options", async () => {
    const { confirmExport } = await import("../src/host/export-review");
    const lookup = vi.fn();
    for (const [addNumbering, supportedOptions] of [
      [undefined, ["add_numbering", "numbering_scheme"]], ["none", ["add_numbering", "numbering_scheme"]],
      ["scheme.custom", ["add_numbering"]], ["scheme.custom", []],
    ] as const) {
      const rows = buildExportSummary(request({ addNumbering, supportedOptions: [...supportedOptions] }), "text/markdown", { numberingSchemeName: lookup });
      const review = confirmExport({} as never, rows, new AbortController().signal);
      state.modal!.close();
      await expect(review).resolves.toBe(false);
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it("renders paths as text and exports only after explicit selection", async () => {
    const { confirmExport } = await import("../src/host/export-review");
    const pending = confirmExport({} as never, [{ label: "Source", value: "<img src=x>" }], new AbortController().signal);
    expect(document.querySelector("dd")?.textContent).toBe("<img src=x>");
    expect(document.querySelector("img")).toBeNull();
    document.querySelector<HTMLButtonElement>(".mod-cta")!.click();
    await expect(pending).resolves.toBe(true);
    expect(document.querySelector("dl")).toBeNull();
  });

  it.each(["abort", "close", "cancel"])("does not approve a stale review after %s", async (event) => {
    const { confirmExport } = await import("../src/host/export-review");
    const controller = new AbortController();
    const pending = confirmExport({} as never, [], controller.signal);
    const approve = document.querySelector<HTMLButtonElement>(".mod-cta")!;
    if (event === "abort") controller.abort();
    else if (event === "close") state.modal!.close();
    else document.querySelector<HTMLButtonElement>("button")!.click();
    approve.click();
    await expect(pending).resolves.toBe(false);
  });

  it("does not open an already cancelled review and preserves Arabic direction", async () => {
    const { confirmExport } = await import("../src/host/export-review");
    await expect(confirmExport({} as never, [], AbortSignal.abort())).resolves.toBe(false);
    expect(state.modal).toBeNull();
    initI18n("ar");
    const pending = confirmExport({} as never, [], new AbortController().signal);
    expect(state.modal!.contentEl.dir).toBe("rtl");
    state.modal!.close();
    await expect(pending).resolves.toBe(false);
  });
});

// The copy describes both delivery shapes; one-file exports do not create a wrapper folder.
describe("localized output and installation guidance", () => {
  it.each(["zh-cn", "zh-tw", "en", "de", "fr", "ru", "pt", "ja", "ko", "es", "vi", "ar"])(
    "shows delivery distinctions and platform-qualified installation help in %s",
    async (locale) => {
      initI18n(locale);
      const { confirmExport } = await import("../src/host/export-review");
      const pending = confirmExport({} as never, [], new AbortController().signal);
      const guidance = t("exportReviewInherited");
      expect(state.modal!.contentEl.textContent).toContain(guidance);
      expect(guidance).toContain("DOCX");
      expect(guidance).toContain("XLSX");
      expect(guidance).toContain("Markdown");
      expect(t("settingsDownloadDocWenDesc")).toContain("Windows");
      expect(t("settingsDownloadDocWenDesc")).toContain("Linux");
      expect(t("settingsDownloadDocWenDesc")).toContain("Microsoft Store");
      state.modal!.close();
      await expect(pending).resolves.toBe(false);
    },
  );
});
