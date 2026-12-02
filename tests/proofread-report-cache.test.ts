import type { TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import { ProofreadReportCache } from "../src/runtime/proofread-report-cache";

const digest = "a".repeat(64);
const file = (path: string) => ({ path }) as TFile;

describe("runtime proofreading report cache", () => {
  it("caches a successful zero-issue report and retains its presentation without a view", () => {
    const cache = new ProofreadReportCache();
    const source = file("A.md");
    const report = cache.remember(source, [], digest, "rules-v1", "0.24.1");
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
    cache.remember(a, [], digest, "", "0.24.1");
    cache.remember(b, [], digest, "", "0.24.1");
    expect(cache.get(a)).not.toBeNull();
    cache.remember(c, [], digest, "", "0.24.1");
    expect(cache.get(a)).not.toBeNull();
    expect(cache.get(b)).toBeNull();
    expect(cache.get(c)).not.toBeNull();
  });

  it("enforces the serialized byte budget independently of the number of files", () => {
    const cache = new ProofreadReportCache(50, 220);
    const [a, b] = [file("A.md"), file("B.md")];
    cache.remember(a, [], digest, "", "0.24.1");
    cache.remember(b, [], digest, "", "0.24.1");
    expect(cache.get(a)).toBeNull();
    expect(cache.get(b)).not.toBeNull();
    cache.delete(b);
    cache.remember(a, [], digest, "", "0.24.1");
    expect(cache.get(a)).not.toBeNull();
  });

  it.each(["environment", "producerVersion"])("counts metadata bytes and retains other reports when %s exceeds the budget", field => {
    // Stable numeric producer versions cross this small fixture budget by one
    // byte; both versions are reachable through the real Machine boundary.
    const cache = new ProofreadReportCache(50, field === "producerVersion" ? 139 : 220);
    const [a, b] = [file("A.md"), file("B.md")];
    const retained = cache.remember(a, [], digest, "", "0.24.1");
    const environment = field === "environment" ? "😀".repeat(40) : "";
    const producerVersion = field === "producerVersion" ? "0.24.10" : "0.24.1";
    const oversized = cache.remember(b, [], digest, environment, producerVersion);
    expect(oversized.file).toBe(b);
    expect(oversized.issues).toEqual([]);
    expect(cache.get(b)).toBeNull();
    expect(cache.get(a)).toBe(retained);
  });

  it("uses Vault object identity so a replacement file cannot inherit a deleted source's report", () => {
    const cache = new ProofreadReportCache();
    const original = file("A.md");
    const report = cache.remember(original, [], digest, "", "0.24.1");
    original.path = "Renamed.md";
    expect(cache.get(original)).toBe(report);
    expect(cache.get(file("Renamed.md"))).toBeNull();
    cache.delete(original);
    expect(cache.get(original)).toBeNull();
  });

  it("replaces an old report and frees its accounted bytes exactly once", () => {
    const cache = new ProofreadReportCache(50, 220);
    const a = file("A.md");
    const old = cache.remember(a, [], digest, "", "0.24.1");
    const fresh = cache.remember(a, [], "b".repeat(64), "", "0.24.1");
    expect(cache.get(a)).toBe(fresh);
    expect(fresh.revision).not.toBe(old.revision);
    cache.delete(a);
    cache.delete(a);
    cache.remember(file("B.md"), [], digest, "", "0.24.1");
    expect(cache.get(a)).toBeNull();
  });
});
