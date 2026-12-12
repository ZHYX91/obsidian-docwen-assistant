import { readVaultInput, validateMarkdownInput } from "./vault-input";
import { MARKDOWN_SOURCE_LIMIT_BYTES, verifyText, type VerifiedText } from "@zhyx91/docwen-machine-client";
import { digest } from "../docwen/bound-export";
import { logicalPathFor } from "./declared-markdown-snapshot";
import { operationWarning, recordFailureWarning, type Completed, type OperationWarning } from "../docwen/operation-outcome";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { guardWorkspace } from "../docwen/retained-workspace";
import { createVaultWorkspace } from "./vault-workspace";
import * as path from "node:path";

import type { App, TFile } from "obsidian";

import type { TaskInput } from "../docwen";
import { sourceFormatForPath } from "../docwen/formats";
import { materializeDetectedSource } from "./detected-source";
import type { FileInspection, RuntimeRoute } from "../docwen/client";
import {
  isSameOpenMarkdownTarget,
  locateOpenMarkdownTarget,
  openMarkdownText,
} from "./open-markdown-target";
import { VaultWriteError } from "./vault-write-transaction";

import { proofreadSourceDigest } from "./proofread-source";

export interface IsolatedSnapshot {
  readonly inputPath: string;
  readonly contentSha256: string;
  readonly proofreadSourceDigest: () => string;
  readonly sourceInput: TaskInput;
  readonly inputs: readonly TaskInput[];
  /** Materialize an explicitly accepted format only inside this snapshot's ownership. */
  readonly getAcceptedDetectedSource: (
    inspection: FileInspection,
    route: RuntimeRoute,
    inspect: (input: TaskInput) => Promise<FileInspection>,
  ) => Promise<TaskInput>;
  readonly markdownPart: () => Promise<VerifiedText>;
  readonly check: () => Promise<void>;
  /** Validate the captured source immediately before publishing visible results. */
  readonly publish: <T>(commit: (assertIdentity: () => void) => Promise<T>) => Promise<T>;
}

/** Provides Core with an isolated copy of the current editor/Vault content. */
export class VaultReadSnapshot {
  constructor(private readonly app: App) {}

  async run<T>(
    file: TFile,
    signal: AbortSignal,
    work: (snapshot: IsolatedSnapshot) => Promise<T>,
    remainingMarkdownBytes?: number,
  ): Promise<Completed<T>> {
    const initialStat = file.stat ? { ...file.stat } : undefined;
    let modified = false;
    const reference = this.app.vault.on?.("modify", (changed) => {
      if (changed === file) modified = true;
    });
    const assertRevision = (): void => {
      if (modified || (initialStat && (file.stat.mtime !== initialStat.mtime
        || file.stat.ctime !== initialStat.ctime || file.stat.size !== initialStat.size))) {
        throw new VaultWriteError("vault_content_conflict", "The Vault file changed during the DocWen operation.");
      }
    };
    try {
      return await this.runCaptured(file, signal, work, assertRevision, remainingMarkdownBytes);
    } finally {
      if (reference) this.app.vault.offref(reference);
    }
  }

  private async runCaptured<T>(
    file: TFile,
    signal: AbortSignal,
    work: (snapshot: IsolatedSnapshot) => Promise<T>,
    assertRevision: () => void,
    remainingMarkdownBytes?: number,
  ): Promise<Completed<T>> {
    // Pin the path and Vault identity before any async source read. A rename,
    // delete, or replacement must never approve publication under a new owner.
    const originalPath = file.path;
    const assertSourceIdentity = (): void => {
      if (file.path !== originalPath) {
        throw new VaultWriteError("vault_target_changed", "The source path changed during the DocWen operation.");
      }
      if (this.app.vault.getFileByPath(originalPath) !== file) {
        throw new VaultWriteError("vault_target_changed", "The source file was deleted or replaced during the DocWen operation.");
      }
    };
    assertSourceIdentity();
    const targetLookup = locateOpenMarkdownTarget(this.app.workspace, originalPath);
    if (targetLookup.kind === "ambiguous") {
      throw new VaultWriteError(
        "vault_target_changed",
        "The source is open in multiple Markdown editors.",
      );
    }
    const target = targetLookup.kind === "open" ? targetLookup.target : null;
    if (target !== null && target.view.file !== file) {
      throw new VaultWriteError("vault_target_changed", "The Markdown editor belongs to a different file object.");
    }
    const mode = target?.view.getMode();
    const checkBudget = (size: number) => {
      if (remainingMarkdownBytes !== undefined && size > remainingMarkdownBytes) {
        throw new VaultWriteError("vault_input_invalid", "Markdown source exceeds its byte limit.", { exportLimit: "source" });
      }
    };
    const original = target
      ? validateMarkdownInput(openMarkdownText(target), checkBudget)
      : await readVaultInput(this.app.vault, file, signal, checkBudget);
    assertSourceIdentity();
    const contentSha256 = sha256(original);
    let published = false;
    const assertPublicationIdentity = (): void => {
      throwIfAborted(signal);
      assertSourceIdentity();
      if (target) {
        if (target.view.file !== file || target.view.getMode() !== mode
          || !isSameOpenMarkdownTarget(this.app.workspace, originalPath, target)) {
          throw new VaultWriteError("vault_target_changed", "The Markdown editor changed during the DocWen operation.");
        }
        if (openMarkdownText(target) !== original) {
          throw new VaultWriteError("vault_content_conflict", "The editor changed during the DocWen operation.");
        }
      } else {
        assertNoOpenMarkdownTarget(this.app, originalPath);
        assertRevision();
      }
    };
    const assertCurrent = async (): Promise<void> => {
      assertPublicationIdentity();
      if (!target) {
        const current = await readVaultInput(this.app.vault, file, signal, checkBudget);
        assertPublicationIdentity();
        if (sha256(current) !== contentSha256) {
          throw new VaultWriteError("vault_content_conflict", "The Vault file changed during the DocWen operation.");
        }
      }
      throwIfAborted(signal);
    };
    const publish = async <U>(commit: (assertIdentity: () => void) => Promise<U>): Promise<U> => {
      await assertCurrent();
      const committed = await commit(assertPublicationIdentity);
      published = true;
      return committed;
    };
    const workspace = await createVaultWorkspace("snapshot");
    const { retain, remove } = guardWorkspace(workspace, "input_cleanup_failed");
    const extension = path.extname(originalPath) || ".bin";
    let result: T;
    try {
      throwIfAborted(signal);
      const inputPath = path.join(workspace, `source${extension}`);
      await writeFile(inputPath, typeof original === "string" ? original : Buffer.from(original));
      const sourceInput: TaskInput = {
        path: inputPath,
        ...sourceFormatForPath(originalPath),
        role: "source",
        logicalPath: logicalPathFor(originalPath),
      };
      const getAcceptedDetectedSource: IsolatedSnapshot["getAcceptedDetectedSource"] = async (inspection, route, inspect) => {
        return materializeDetectedSource(sourceInput, contentSha256, inspection, route, inspect, assertCurrent, signal);
      };
      let part: Promise<VerifiedText> | undefined;
      const markdownPart = async (): Promise<VerifiedText> => {
        // A different extension may be admitted as Markdown only after inspection.
        if (remainingMarkdownBytes === undefined) {
          remainingMarkdownBytes = MARKDOWN_SOURCE_LIMIT_BYTES;
          checkBudget(typeof original === "string" ? Buffer.byteLength(original) : original.byteLength);
        }
        await assertCurrent();
        if (part) return part;
        const bytes = typeof original === "string" ? Buffer.from(original) : new Uint8Array(original);
        part = verifyText({ input_id: "input.source.1", size_bytes: bytes.length, sha256: contentSha256 }, bytes, {
          maxBytes: remainingMarkdownBytes, sha256: digest, signal,
        }).catch(() => {
          signal.throwIfAborted();
          throw new VaultWriteError("vault_input_invalid", "Invalid or oversized Markdown input.");
        });
        return part;
      };
      result = await work({
        inputPath,
        contentSha256,
        proofreadSourceDigest: () => proofreadSourceDigest(original),
        publish,
        sourceInput,
        inputs: [sourceInput],
        getAcceptedDetectedSource,
        markdownPart,
        check: assertCurrent,
      });
      // After publication the source may legitimately change again. The
      // publication boundary above owns validation, so do not report a late
      // conflict after an output was already committed successfully.
      if (!published) await assertCurrent();
    } catch (primaryError) {
      if (retain(primaryError)) throw primaryError;
      await remove().catch((cleanupError: unknown) => {
        recordFailureWarning(primaryError, operationWarning("input_cleanup_failed", cleanupError));
      });
      throw primaryError;
    }
    const warnings: OperationWarning[] = [];
    try {
      await remove();
    } catch (cleanupError) {
      warnings.push(operationWarning("input_cleanup_failed", cleanupError));
    }
    return { value: result, warnings };
  }

}

function assertNoOpenMarkdownTarget(app: App, path: string): void {
  if (locateOpenMarkdownTarget(app.workspace, path).kind !== "closed") {
    throw new VaultWriteError(
      "vault_target_changed",
      "The Markdown editor opened or became ambiguous during the DocWen operation.",
    );
  }
}

function sha256(value: string | ArrayBuffer | Uint8Array): string {
  return createHash("sha256").update(value instanceof ArrayBuffer ? new Uint8Array(value) : value).digest("hex");
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new DOMException("Operation cancelled", "AbortError");
}
