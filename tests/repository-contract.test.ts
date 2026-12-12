import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

interface Manifest {
  description: string;
  id: string;
  isDesktopOnly: boolean;
  minAppVersion: string;
  version: string;
}

interface PackageJson {
  description: string;
  version: string;
  devDependencies: Record<string, string>;
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(
    readFileSync(new URL(relativePath, import.meta.url), "utf8"),
  ) as T;
}

describe("repository contract", () => {
  it("uses the verified Obsidian baseline and desktop-only boundary", () => {
    const manifest = readJson<Manifest>("../manifest.json");

    expect(manifest.id).toBe("docwen-assistant");
    expect(manifest.minAppVersion).toBe("1.12.7");
    expect(manifest.isDesktopOnly).toBe(true);
    expect(readJson<PackageJson>("../package.json").devDependencies.obsidian).toMatch(/^\^?1\.13\./u);
  });

  it("keeps package and plugin versions aligned", () => {
    const manifest = readJson<Manifest>("../manifest.json");
    const packageJson = readJson<PackageJson>("../package.json");

    expect(packageJson.version).toBe(manifest.version);
    const lock = readJson<{ version: string; packages: Record<string, { version: string }> }>("../package-lock.json");
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages[""].version).toBe(manifest.version);
    expect(readJson<Record<string, string>>("../versions.json")[manifest.version]).toBe(manifest.minAppVersion);
  });

  it("keeps the Community description concise, non-redundant, and synchronized", () => {
    const manifest = readJson<Manifest>("../manifest.json");
    const packageJson = readJson<PackageJson>("../package.json");

    expect(manifest.description).not.toMatch(/\bObsidian\b/iu);
    expect(manifest.description.length).toBeLessThanOrEqual(250);
    expect(manifest.description).toMatch(/[.?!)]$/u);
    expect(packageJson.description).toBe(manifest.description);
  });
});
