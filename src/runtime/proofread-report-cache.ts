import type { TFile } from "obsidian";
import type { ProofreadIssue } from "../docwen";

export type ProofreadSortMode = "line" | "rule";

export interface ProofreadEnvironment {
  readonly key: string;
  readonly coreVersion: string | null;
  readonly coreVersionRevision: number;
}

export interface ProofreadPresentation {
  sortMode: ProofreadSortMode;
  visibleIssueCount: number;
  scrollTop: number;
  panelTop: number;
}

export interface CachedProofreadReport {
  readonly file: TFile;
  readonly issues: ProofreadIssue[];
  readonly sourceSha256: string;
  readonly environment: string;
  readonly producerVersion: string;
  readonly revision: number;
  readonly presentation: ProofreadPresentation;
}

export const MAX_CACHED_PROOFREAD_REPORTS = 50;
export const MAX_CACHED_PROOFREAD_BYTES = 8 * 1024 * 1024;

/** Runtime-only reports. The byte budget covers serialized payloads, not process RSS. */
export class ProofreadReportCache {
  private readonly reports = new Map<TFile, { report: CachedProofreadReport; bytes: number }>();
  private bytes = 0;
  private revision = 0;

  constructor(
    private readonly maxEntries = MAX_CACHED_PROOFREAD_REPORTS,
    private readonly maxBytes = MAX_CACHED_PROOFREAD_BYTES,
  ) {}

  get(file: TFile): CachedProofreadReport | null {
    const entry = this.reports.get(file);
    if (!entry) return null;
    this.reports.delete(file);
    this.reports.set(file, entry);
    return entry.report;
  }

  remember(file: TFile, issues: ProofreadIssue[], sourceSha256: string, environment: string, producerVersion: string): CachedProofreadReport {
    const report: CachedProofreadReport = {
      file, issues, sourceSha256, environment, producerVersion, revision: ++this.revision,
      presentation: { sortMode: "line", visibleIssueCount: 200, scrollTop: 0, panelTop: 0 },
    };
    this.delete(file);
    const bytes = Buffer.byteLength(JSON.stringify({ issues, sourceSha256, environment, producerVersion }), "utf8");
    // An oversized successful report remains usable in its current view, without evicting useful history.
    if (this.maxEntries <= 0 || bytes > this.maxBytes) return report;
    while (this.reports.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
      const oldest = this.reports.keys().next();
      if (oldest.done) break;
      this.delete(oldest.value);
    }
    this.reports.set(file, { report, bytes });
    this.bytes += bytes;
    return report;
  }

  delete(file: TFile): void {
    const entry = this.reports.get(file);
    if (!entry) return;
    this.bytes -= entry.bytes;
    this.reports.delete(file);
  }

  clear(): void {
    this.reports.clear();
    this.bytes = 0;
  }
}
