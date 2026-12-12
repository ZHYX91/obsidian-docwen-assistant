import { describe, expect, it } from "vitest";

import {
  buildMarkdownExportOptions,
  buildProofreadChecks,
} from "../src/actions/conversion-options";
import { buildConversionMachineOptions, type ConvertRequest } from "../src/docwen/client";
import { DEFAULT_SETTINGS } from "../src/settings-model";

const DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("capability-specific conversion options", () => {
  it("never builds token-based Markdown bindings from the old projection", () => {
    expect(buildConversionMachineOptions(request({
      supportedOptions: ["markdown_resource_bindings"],
    }), "text/markdown")).not.toHaveProperty("markdown_resource_bindings");
  });

  it("uses canonical OCR fields and omits route-unsupported settings", () => {
    const options = buildConversionMachineOptions(request({
      target: "md",
      extractImages: false,
      enableOcr: true,
      ocrLanguage: "japanese",
      imageMode: "base64",
      imageLinkStyle: "markdown_embed",
      ocrPlacement: "main_md",
      tableMergeStrategy: "empty",
      renderDpi: 300,
      cleanNumbering: "remove",
      addNumbering: "legal",
      supportedOptions: [
        "recognize_text",
        "preserve_resources",
        "ocr_language",
        "image_mode",
        "ocr_placement",
        "image_link_style",
        "table_merge_strategy",
      ],
    }), DOCX_MEDIA_TYPE);

    expect(options).toEqual({
      preserve_resources: false,
      recognize_text: true,
      ocr_language: "japanese",
      image_mode: "base64",
      image_link_style: "markdown_embed",
      ocr_placement: "main_md",
      table_merge_strategy: "empty",
    });
    expect(options).not.toHaveProperty("to_md_keep_images");
    expect(options).not.toHaveProperty("to_md_enable_ocr");
    expect(options).not.toHaveProperty("remove_numbering");
    expect(options).not.toHaveProperty("render_dpi");
  });

  it.each([DOCX_MEDIA_TYPE, XLSX_MEDIA_TYPE, "text/html", "application/x-evernote"])(
    "uses the primary Markdown document for Base64 on %s regardless of OCR", media => {
      const workbook = media === XLSX_MEDIA_TYPE;
      const ocr = workbook ? "to_md_enable_ocr" : "recognize_text";
      const preserve = workbook ? "to_md_keep_images" : "preserve_resources";
      const supportedOptions = [ocr, preserve, "image_mode", "ocr_placement", "recognize_tables", "table_merge_strategy"];
      for (const enableOcr of [false, true]) {
        const settings = { ...DEFAULT_SETTINGS, enableOcr, imageMode: "base64" as const };
        const projected = buildMarkdownExportOptions(settings);
        expect(projected.ocrPlacement).toBe("main_md");
        expect(settings.ocrPlacement).toBe("image_md");
        const expected = {
          [ocr]: enableOcr, [preserve]: true, image_mode: "base64", ocr_placement: "main_md", table_merge_strategy: "fill",
        };
        for (const ocrPlacement of ["image_md", "main_md", undefined] as const) {
          const options = buildConversionMachineOptions(request({ ...projected, ocrPlacement, supportedOptions }), media);
          expect(options).toEqual(expected);
        }
      }
    },
  );

  it.each(["file", "embed", "omit"] as const)("keeps an explicit placement in %s mode", imageMode => {
    expect(buildConversionMachineOptions(request({
      target: "md", imageMode, ocrPlacement: "image_md", supportedOptions: ["image_mode", "ocr_placement"],
    }), DOCX_MEDIA_TYPE)).toEqual({ image_mode: imageMode, ocr_placement: "image_md" });
  });

  it("keeps the legacy boolean field names only for a route that advertises them", () => {
    const options = buildConversionMachineOptions(request({
      target: "md",
      extractImages: true,
      enableOcr: false,
      supportedOptions: ["to_md_keep_images", "to_md_enable_ocr"],
    }), XLSX_MEDIA_TYPE);

    expect(options).toEqual({
      to_md_keep_images: true,
      to_md_enable_ocr: false,
    });
  });

  it("applies render DPI only to advertised fixed-layout routes and lets their file-only image mode default", () => {
    const options = buildConversionMachineOptions(request({
      target: "md",
      extractImages: true,
      enableOcr: true,
      imageMode: "base64",
      renderDpi: 400,
      supportedOptions: [
        "recognize_text",
        "preserve_resources",
        "image_mode",
        "render_dpi",
      ],
    }), "application/pdf");

    expect(options).toEqual({
      preserve_resources: true,
      recognize_text: true,
      render_dpi: 400,
    });
  });

  it("sends document numbering only when the selected route advertises it", () => {
    const options = buildConversionMachineOptions(request({
      target: "md",
      cleanNumbering: "remove",
      addNumbering: "legal",
      supportedOptions: ["remove_numbering", "add_numbering", "numbering_scheme"],
    }), DOCX_MEDIA_TYPE);

    expect(options).toEqual({
      remove_numbering: true,
      add_numbering: true,
      numbering_scheme: "legal",
    });
  });
});

describe("proofreading check selection", () => {
  it("can request only typo checks without punctuation pairing or symbol correction", () => {
    expect(buildProofreadChecks({
      ...DEFAULT_SETTINGS,
      proofreadTypo: true,
      proofreadSymbol: false,
      proofreadPunct: false,
      proofreadSensitive: false,
    })).toEqual(["typo"]);
  });

  it("includes the fixed-layout DPI in Markdown task preferences", () => {
    expect(buildMarkdownExportOptions({
      ...DEFAULT_SETTINGS,
      renderDpi: 300,
    })).toMatchObject({ renderDpi: 300 });
  });
});

function request(options: Partial<ConvertRequest>): ConvertRequest {
  return {
    target: "md",
    inputs: [],
    outputDirectory: "D:\\Vault",
    ...options,
  };
}
