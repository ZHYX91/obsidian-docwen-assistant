import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { initI18n, t } from "../src/i18n";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectories: string[] = [];
let fixtureRoot = "";

beforeEach(async () => {
  fixtureRoot = await mkdtemp(path.join(tmpdir(), "assistant-readme-"));
  temporaryDirectories.push(fixtureRoot);
  await mkdir(path.join(fixtureRoot, "src/i18n"), { recursive: true });
  await Promise.all([
    cp(path.join(projectRoot, "README.md"), path.join(fixtureRoot, "README.md")),
    cp(path.join(projectRoot, "manifest.json"), path.join(fixtureRoot, "manifest.json")),
    cp(path.join(projectRoot, "CHANGELOG.md"), path.join(fixtureRoot, "CHANGELOG.md")),
    cp(path.join(projectRoot, "CONTRIBUTING.md"), path.join(fixtureRoot, "CONTRIBUTING.md")),
    cp(path.join(projectRoot, "SECURITY.md"), path.join(fixtureRoot, "SECURITY.md")),
    cp(path.join(projectRoot, "docs"), path.join(fixtureRoot, "docs"), { recursive: true }),
    cp(path.join(projectRoot, "scripts"), path.join(fixtureRoot, "scripts"), { recursive: true }),
    cp(path.join(projectRoot, "src/i18n/catalogs.ts"), path.join(fixtureRoot, "src/i18n/catalogs.ts")),
  ]);
});

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("README standardization contract", () => {
  it("accepts all synchronized READMEs", () => {
    expect(runReadmeCheck()).toMatchObject({ status: 0 });
  });

  it("links each translated guide to the matching DocWen core guide", async () => {
    const root = path.join(projectRoot, "docs/i18n");
    for (const guide of await readdir(root)) {
      const markdown = await readFile(path.join(root, guide), "utf8");
      const link = `(https://github.com/ZHYX91/docwen/blob/main/docs/i18n/${guide})`;
      const introduction = markdown.split(/^## /mu)[0];
      const coreRow = markdown.split("\n").find((line) => line.startsWith("| ") && line.includes(link));
      expect(introduction, guide).toContain(link);
      expect(coreRow, guide).toBeDefined();
    }
  });

  it("names the installation, export, refresh and help controls in every guide", async () => {
    const localized = await readdir(path.join(projectRoot, "docs/i18n"));
    const guides = ["README.md", ...localized.map((name) => "docs/i18n/" + name)];
    for (const guide of guides) {
      const locale = /README\.([^.]+)\.md$/u.exec(guide)?.[1] ?? "en";
      initI18n(locale);
      const markdown = await readFile(path.join(projectRoot, guide), "utf8");
      const help = markdown.split("\n\n").find((paragraph) =>
        paragraph.includes(t("settingsUserGuide")) && paragraph.includes(t("settingsReportIssue")),
      );
      expect(help, guide).toContain(t("settingsGeneralTitle"));
      expect(help, guide).toContain(t("settingsHelpTitle"));
      const refresh = markdown.split("\n\n").find((paragraph) => paragraph.includes(t("sidebarRefreshExports")));
      expect(refresh, guide).toContain(t("sidebarActionsTitle"));
      expect(refresh, guide).toContain(t("commandDoctor"));
      const setupStep = markdown.split("\n").find((line) => line.startsWith("4. "));
      expect(setupStep, guide).toContain("**" + t("settingsConnectionManual") + "**");
      const actions = "**" + t("sidebarActionsTitle") + "**";
      const word = "**" + t("sidebarExportDocx") + "**";
      const firstExport = markdown.split("\n\n").find((paragraph) => paragraph.includes(word));
      expect(firstExport, guide).toContain("Markdown");
      expect(firstExport, guide).toContain("DOCX");
      const actionLine = markdown.split("\n").find((line) => line.includes(actions));
      expect(actionLine, guide).toContain("**" + t("sidebarOpenCurrent") + "**");
      const proofreading = markdown.split("\n\n").find((paragraph) =>
        paragraph.includes("**" + t("sidebarProofreadStart") + "**"),
      );
      expect(proofreading, guide).toContain("**" + t("sidebarProofreadAgain") + "**");
      for (const executable of ["DocWen.exe", "DocWenCLI.exe", "DocWen", "DocWenCLI"]) {
        expect(markdown, guide).toContain("`" + executable + "`");
      }
    }
  });

  it("keeps root links portable and translated guides usable offline", async () => {
    await replaceInReadme("README.md",
      "](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/testing-strategy.md)",
      "](docs/testing-strategy.md)");
    expect(runReadmeCheck().stderr).toContain("README.md must use absolute repository links");
    await replaceInReadme("docs/i18n/README.zh-CN.md", "](../../README.md)",
      "](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/README.md)");
    expect(runReadmeCheck().stderr).toContain("must use relative repository links for offline reading");
  });

  it("rejects npm install or an unpinned Development toolchain", async () => {
    await replaceInReadme("docs/i18n/README.de-DE.md", "npm ci", "npm install");
    expect(runReadmeCheck().stderr).toContain("must use npm ci instead of npm install");

    await replaceInReadme("README.md", "Node.js 24.19.0", "Node.js 24.18");
    expect(runReadmeCheck().stderr).toContain("24.19.0");
  });

  it("requires real links to every canonical contract and governance file", async () => {
    await replaceInReadme(
      "README.md",
      "](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/testing-strategy.md)",
      "](#testing-contract)",
    );
    expect(runReadmeCheck().stderr).toContain("must link repository contract: docs/testing-strategy.md");

    await rm(path.join(fixtureRoot, "SECURITY.md"));
    expect(runReadmeCheck().stderr).toContain("missing repository link");
  });

  it("requires localized connection commands from the actual catalog", async () => {
    await replaceInReadme(
      "docs/i18n/README.de-DE.md",
      "**DocWen-Verbindung prüfen**",
      "**doctor**",
    );
    expect(runReadmeCheck().stderr).toContain(
      "must use its current translated DocWen connection command in Features and Usage",
    );
  });

  it("accepts the Russian quoted label and legitimate CLI doctor command", async () => {
    // The Russian guide uses bold text with guillemets around the live UI label.
    await replaceInReadme(
      "docs/i18n/README.de-DE.md",
      "## Verwendung",
      "## Verwendung\n\nThe CLI syntax remains `doctor --json`.",
    );
    expect(runReadmeCheck()).toMatchObject({ status: 0 });
  });

  it("rejects a translated instruction to select an output file instead of a folder", async () => {
    await replaceInReadme(
      "docs/i18n/README.ru-RU.md",
      "экспортирует Word/Excel/Markdown в явно выбранную папку",
      "экспортирует Word/Excel/Markdown в явно выбранный файл",
    );
    expect(runReadmeCheck().stderr).toContain(
      "docs/i18n/README.ru-RU.md must describe selecting an output folder, not an output file",
    );
  });

  it("requires a clear distinction between numbering writeback and proofreading", async () => {
    await replaceInReadme(
      "README.md",
      "**Add/Remove numbering changes Markdown text**",
      "Numbering looks different",
    );
    expect(runReadmeCheck().stderr).toContain(
      "README.md must distinguish numbering writeback from read-only proofreading",
    );
  });

  it("does not describe a portable desktop package as a mobile application", async () => {
    await replaceInReadme(
      "docs/i18n/README.vi-VN.md",
      "bản ZIP portable",
      "ứng dụng di động được chọn thủ công",
    );
    expect(runReadmeCheck().stderr).toContain(
      "docs/i18n/README.vi-VN.md must not call the portable DocWen app a mobile application",
    );
  });

  it("requires all three current governed English interface screenshots", async () => {
    await rm(path.join(fixtureRoot, "docs/assets/docwen-assistant-proofread-en.png"));
    expect(runReadmeCheck().stderr).toContain(
      "README.md screenshot is missing: docs/assets/docwen-assistant-proofread-en.png",
    );

    await replaceInReadme(
      "README.md",
      "docs/assets/docwen-assistant-export-en.png",
      "docs/assets/missing-export.png",
    );
    expect(runReadmeCheck().stderr).toContain("is missing required screenshot link");

    await rm(path.join(fixtureRoot, "docs/assets/docwen-assistant-settings-en.png"));
    expect(runReadmeCheck().stderr).toContain(
      "README.md screenshot is missing: docs/assets/docwen-assistant-settings-en.png",
    );
  });
});

function runReadmeCheck() {
  return spawnSync(process.execPath, [path.join(fixtureRoot, "scripts/check-readme-i18n.mjs")], {
    cwd: fixtureRoot,
    encoding: "utf8",
  });
}

async function replaceInReadme(filePath: string, search: string, replacement: string) {
  const absolutePath = path.join(fixtureRoot, filePath);
  const source = await readFile(absolutePath, "utf8");
  expect(source).toContain(search);
  await writeFile(absolutePath, source.replace(search, replacement));
}
