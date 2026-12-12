import { beforeEach, describe, expect, it, vi } from "vitest";

const getLanguage = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({
  getLanguage,
}));

import {
  getDocWenLanguage,
  initializePluginI18n,
  resolveObsidianLanguage,
  resolvePluginLocale,
} from "../src/host-language";
import { initI18n, t } from "../src/i18n";
import { translations } from "../src/i18n/catalogs";

describe("plugin language", () => {
  beforeEach(() => {
    getLanguage.mockReset();
    initI18n("en");
  });

  it("uses Obsidian's configured language", () => {
    getLanguage.mockReturnValue("zh");

    initializePluginI18n("auto");

    expect(getLanguage).toHaveBeenCalledOnce();
    expect(t("settingsTitle")).toBe("DocWen 助手设置");
  });

  it("lets plugin locale rules fall back for an unsupported host language", () => {
    getLanguage.mockReturnValue("he");

    initializePluginI18n("auto");

    expect(t("settingsTitle")).toBe("DocWen Assistant Settings");
  });

  it.each([
    ["zh-CN", "zh_CN"],
    ["zh-Hant", "zh_TW"],
    ["zh-Hant-HK", "zh_TW"],
    ["zh-Hans-SG", "zh_CN"],
    ["en-GB", "en_US"],
    ["pt-PT", "pt_BR"],
    ["ja", "ja_JP"],
    ["ar-SA", "ar_SA"],
  ])("maps Obsidian language %s to DocWen locale %s", (host, expected) => {
    expect(getDocWenLanguage(resolveObsidianLanguage(host))).toBe(expected);
  });

  it("uses Arabic from Obsidian and its separate explicit locale", () => {
    getLanguage.mockReturnValue("ar");
    initializePluginI18n("auto");
    expect(t("settingsLanguage")).toBe("لغة الواجهة");
    expect(getDocWenLanguage("ar")).toBe("ar_SA");
    expect(getDocWenLanguage("auto")).toBe("ar_SA");
    expect(getLanguage).toHaveBeenCalled();
  });

  it("uses the same Obsidian language for CLI calls", () => {
    getLanguage.mockReturnValue("de");

    expect(getDocWenLanguage("auto")).toBe("de_DE");
    expect(getLanguage).toHaveBeenCalledOnce();
  });

  it("falls back to English for an unsupported Obsidian language", () => {
    expect(resolveObsidianLanguage("he")).toBe("en");
  });

  it("lets an explicit plugin language override Obsidian", () => {
    getLanguage.mockReturnValue("de");

    expect(resolvePluginLocale("zh-TW")).toBe("zh-TW");
    expect(getDocWenLanguage("pt-BR")).toBe("pt_BR");
    expect(getLanguage).not.toHaveBeenCalled();
  });

  it("keeps interpolation placeholders identical in every locale", () => {
    const source = translations["zh-cn"];
    const collect = (value: string): string[] =>
      [...value.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)]
        .map((match) => match[1] ?? "")
        .filter(Boolean)
        .sort();

    for (const [locale, catalog] of Object.entries(translations)) {
      for (const key of Object.keys(source) as Array<keyof typeof source>) {
        expect(collect(catalog[key]), `${locale}:${String(key)}`)
          .toEqual(collect(source[key]));
      }
    }
  });

  it("resolves Hong Kong and Macao Chinese tags consistently in host and direct i18n paths", () => {
    for (const locale of ["zh-HK", "zh-MO"]) {
      initI18n(locale);
      expect(t("settingsTitle"), locale).toBe(translations["zh-tw"].settingsTitle);
      expect(resolveObsidianLanguage(locale)).toBe("zh-TW");
    }
  });

  it("localizes link and process recovery separately from image failures", () => {
    for (const [locale, catalog] of Object.entries(translations)) {
      for (const key of ["errorLinkMetadata", "errorLinkMissing", "errorCleanupUnconfirmed", "errorMarkdownSourceLimit", "errorMarkdownImageLimit"] as const) {
        expect(catalog[key].trim(), locale).not.toBe("");
        expect(catalog[key] === translations.en[key], locale).toBe(locale === "en");
      }
      expect(catalog.errorMarkdownSourceLimit, locale).toContain("32 MiB");
      expect(catalog.errorMarkdownImageLimit.replace(/[,.\s]/gu, ""), locale).toContain("6000000");
      expect(catalog.errorLinkMetadata, locale).not.toBe(catalog.errorImageMetadata);
      expect(catalog.errorLinkMissing, locale).not.toBe(catalog.errorImageMissing);
      expect(catalog.errorCleanupUnconfirmed, locale).toContain("Obsidian");
    }
  });

  it("keeps Windows process recovery guidance localized in every catalog", () => {
    for (const [locale, catalog] of Object.entries(translations)) {
      expect(catalog.errorWindowsOwnerRecovery.includes("process management is unavailable"), locale)
        .toBe(locale === "en");
      expect(catalog.errorWindowsOwnerCleanup.includes("Windows process cleanup could not be confirmed"), locale)
        .toBe(locale === "en");
    }
  });

});
