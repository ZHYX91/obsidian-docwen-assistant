import { MARKDOWN_SOURCE_LIMIT_BYTES, toUtf16Ranges, type SegmentEvidence, type VerifiedText } from "@zhyx91/docwen-machine-client";
import { writeFile } from "node:fs/promises";
import * as path from "node:path";
import type { App, TFile } from "obsidian";
import type { MarkdownExport } from "../docwen/bound-export";
import type { TaskInput } from "../docwen/client";
import type { Completed, OperationWarning, PublicationGuard } from "../docwen/operation-outcome";
import { bindMarkdownResources } from "./declared-markdown-snapshot";
import type { IsolatedSnapshot, VaultReadSnapshot } from "./vault-read-snapshot";
import { VaultWriteError } from "./vault-write-transaction";

/** Hold all workspaces through delivery, keeping the registered file order. */
export async function withSelection<T>(
  snapshots: VaultReadSnapshot, files: readonly TFile[], signal: AbortSignal,
  work: (group: readonly IsolatedSnapshot[]) => Promise<T>,
): Promise<Completed<T>> {
  const group: IsolatedSnapshot[] = [];
  const warnings: OperationWarning[] = [];
  let remaining = MARKDOWN_SOURCE_LIMIT_BYTES - 2 * (files.length - 1);
  const next = async (index: number): Promise<T> => {
    if (index === files.length) return work(group);
    const completed = await snapshots.run(files[index], signal, async (snapshot): Promise<T> => {
      group.push(snapshot);
      if (files.length > 1) {
        remaining -= (await snapshot.markdownPart()).size_bytes;
        if (remaining < 0) throw new VaultWriteError("vault_input_invalid", "The combined Markdown source exceeds its limit.");
      }
      return next(index + 1);
    });
    warnings.push(...completed.warnings);
    return completed.value;
  };
  return { value: await next(0), warnings };
}

export async function publishSelection<T>(
  group: readonly IsolatedSnapshot[], commit: (guard: PublicationGuard) => Promise<T>,
): Promise<T> {
  const guards: PublicationGuard[] = [];
  const next = (index: number): Promise<T> => index === group.length
    ? commit(() => guards.forEach(guard => guard()))
    : group[index].publish(guard => {
      guards.push(guard);
      return next(index + 1);
    });
  return next(0);
}

export async function prepareMarkdown(
  app: App, files: readonly TFile[], group: readonly IsolatedSnapshot[], source: TaskInput,
  signal: AbortSignal, assertSelection: () => void, review: MarkdownExport["review"],
) {
  const parts: VerifiedText[] = [];
  for (const snapshot of group) parts.push(await snapshot.markdownPart());
  const workspace = path.dirname(group[0].inputPath);
  let input = source;
  if (group.length > 1) {
    const combined = path.join(workspace, "combined.md");
    await writeFile(combined, parts.map(item => item.text).join("\n\n"), { flag: "wx", mode: 0o600, signal });
    input = { ...source, path: combined };
  }
  const checkSources = async (active: AbortSignal) => {
    active.throwIfAborted();
    assertSelection();
    for (const snapshot of group) await snapshot.check();
    active.throwIfAborted();
    assertSelection();
  };
  let captured: Awaited<ReturnType<typeof bindMarkdownResources>> | undefined;
  const markdown: MarkdownExport = {
    parts, review,
    resolve: async (analysis, active) => {
      await checkSources(active);
      const resources = captured = await bindMarkdownResources(app, files, parts, analysis, workspace, active);
      await checkSources(active);
      return {
        ...resources,
        check: async (checkSignal) => {
          await resources.check(checkSignal);
          await checkSources(checkSignal);
        },
      };
    },
  };
  return {
    input, markdown,
    check: async () => {
      if (!captured) throw new VaultWriteError("vault_input_invalid", "Missing Markdown analysis.");
      await captured.check(signal);
    },
    assertCurrent: () => { assertSelection(); captured?.assertCurrent(); },
  };
}

/** Render only validated source coordinates, without copying note content to diagnostics. */
export function conflictPositions(parts: readonly VerifiedText[], paths: readonly string[], evidence: SegmentEvidence): string[] {
  const offsets: number[] = [];
  let offset = 0;
  for (const part of parts) {
    offsets.push(offset);
    offset += part.codePoints + 2;
  }
  return evidence.locations.map(({ segment_id, range }) => {
    const index = Number(segment_id.slice(1)) - 1;
    const part = parts[index];
    const [{ start }] = toUtf16Ranges(part, [{ start: range.start - offsets[index], end: range.end - offsets[index] }]);
    let line = 1;
    let lineStart = 0;
    for (let i = 0; i < start; i++) {
      if (part.text[i] === "\r" || part.text[i] === "\n") {
        if (part.text[i] === "\r" && part.text[i + 1] === "\n") i++;
        line++;
        lineStart = i + 1;
      }
    }
    return paths[index] + ":" + line + ":" + (start - lineStart + 1);
  });
}
