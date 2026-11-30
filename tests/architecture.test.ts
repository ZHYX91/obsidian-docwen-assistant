import { globSync, readFileSync } from "node:fs";
import { preProcessFile } from "typescript";
import { describe, expect, it } from "vitest";

describe("architecture boundaries", () => {
  it("keeps direct Obsidian and Electron dependencies out of the DocWen client modules", () => {
    const hostModules = new Set(["obsidian", "electron", "@electron/remote"]);
    const files = globSync("src/docwen/**/*.ts");
    expect(files.length).toBeGreaterThan(0);
    const violations: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const { fileName } of preProcessFile(source, true, true).importedFiles) {
        if (hostModules.has(fileName)) violations.push(`${file}: ${fileName}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
