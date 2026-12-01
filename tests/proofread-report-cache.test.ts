import type { TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import { ProofreadReportCache } from "../src/runtime/proofread-report-cache";

const digest = "a".repeat(64);
const file = (path: string) => ({ path }) as TFile;

describe("runtime proofreading report cache", () => {
  it("caches a successful zero-issue report and retains its presentation without a view", () => {
    const cache = new ProofreadReportCache();
    const source = file("A.md");
    const report = cache.remember(source, [], digest, "rules-v1");
    report.presentation.sortMode = "rule";
    report.presentation.scrollTop = 120;
    expect(cache.get(source)).toBe(report);
    expect(cache.get(source)?.issues).toEqual([]);
    expect(cache.get(source)?.presentation).toMatchObject({ sortMode: "rule", scrollTop: 120 });
    cache.clear();
    expect(cache.get(source)).toBeNull();
  });

  it("evicts the least recently used file when the entry limit is reached", () => {
    const cache = new ProofreadReportCache(2, 4096);
    const [a, b, c] = [file("A.md"), file("B.md"), file("C.md")];
    cache.remember(a, [], digest, "");
    cache.remember(b, [], digest, "");
    expect(cache.get(a)).not.toBeNull();
    cache.remember(c, [], digest, "");
    expect(cache.get(a)).not.toBeNull();
    expect(cache.get(b)).toBeNull();
    expect(cache.get(c)).not.toBeNull();
  });

  it("enforces the serialized byte budget independently of the number of files", () => {
    const cache = new ProofreadReportCache(50, 220);
    const [a, b] = [file("A.md"), file("B.md")];
    cache.remember(a, [], digest, "");
    cache.remember(b, [], digest, "");
    expect(cache.get(a)).toBeNull();
    expect(cache.get(b)).not.toBeNull();
    cache.delete(b);
    cache.remember(a, [], digest, "");
    expect(cache.get(a)).not.toBeNull();
  });

  it("counts UTF-8 bytes and leaves other reports cached when one payload exceeds the budget", () => {
    const cache = new ProofreadReportCache(50, 220);
    const [a, b] = [file("A.md"), file("B.md")];
    const retained = cache.remember(a, [], digest, "");
    const oversized = cache.remember(b, [], digest, "😀".repeat(40));
    expect(oversized.file).toBe(b);
    expect(oversized.issues).toEqual([]);
    expect(cache.get(b)).toBeNull();
    expect(cache.get(a)).toBe(retained);
  });

  it("uses Vault object identity so a replacement file cannot inherit a deleted source's report", () => {
    const cache = new ProofreadReportCache();
    const original = file("A.md");
    const report = cache.remember(original, [], digest, "");
    original.path = "Renamed.md";
    expect(cache.get(original)).toBe(report);
    expect(cache.get(file("Renamed.md"))).toBeNull();
    cache.delete(original);
    expect(cache.get(original)).toBeNull();
  });

  it("replaces an old report and frees its accounted bytes exactly once", () => {
    const cache = new ProofreadReportCache(50, 220);
    const a = file("A.md");
    const old = cache.remember(a, [], digest, "");
    const fresh = cache.remember(a, [], "b".repeat(64), "");
    expect(cache.get(a)).toBe(fresh);
    expect(fresh.revision).not.toBe(old.revision);
    cache.delete(a);
    cache.delete(a);
    cache.remember(file("B.md"), [], digest, "");
    expect(cache.get(a)).toBeNull();
  });
});
