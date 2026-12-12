import type { Capture, InputHandle, Stage, StagedBundle } from "@zhyx91/docwen-machine-client";
import { createHash } from "node:crypto";
import { lstat, mkdtemp, open, readdir, realpath } from "node:fs/promises";
import * as path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { TextDecoder } from "node:util";

import type { FileUsers } from "./machine-recovery";
import { LocalCliError } from "./errors";
import type { ValidatedArtifactBundle } from "./machine-client";
import { fileIdentity, isSafePortableFilenameSegment, regularFileIdentity, sameFileIdentity, samePath, sha256File } from "./output-integrity";

function invalid(): LocalCliError {
  return new LocalCliError("cli_integrity_error", "Machine staging identity or contents changed.");
}

async function directory(root: string): Promise<string> {
  const info = await lstat(root, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink() || !samePath(await realpath(root), root)) throw invalid();
  return `${info.dev}:${info.ino}`;
}

/** Keep verified copies alongside the service directory, within the host's disposable task directory. */
export class MachineStage implements Stage {
  private readonly copies = new Map<object, string>();
  private copyRoot?: string;
  private copyId?: string;
  private rootId?: string;

  constructor(readonly root: string, private readonly files: FileUsers) {}

  checkEmpty(signal: AbortSignal): Promise<void> {
    return this.files.track(this.verifyEmpty(signal));
  }

  private async verifyEmpty(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    this.rootId ??= await directory(this.root);
    if (this.rootId !== await directory(this.root) || (await readdir(this.root)).length) throw invalid();
    signal.throwIfAborted();
  }

  capture(locator: string, bytes: number, signal: AbortSignal): Promise<Capture> {
    return this.files.track(this.copy(locator, bytes, signal));
  }

  private async copy(locator: string, bytes: number, signal: AbortSignal): Promise<Capture> {
    signal.throwIfAborted();
    const parts = locator.split("/");
    if (!parts.every(isSafePortableFilenameSegment)) throw invalid();
    const source = path.join(this.root, ...parts);
    const inspect = async () => {
      if (this.rootId !== await directory(this.root) || !samePath(await realpath(source), source)) throw invalid();
      const info = await lstat(source, { bigint: true });
      if (!info.isFile() || info.nlink !== BigInt(1) || info.size !== BigInt(bytes)) throw invalid();
      return fileIdentity(info);
    };
    const before = await inspect();
    if (!this.copyRoot) {
      this.copyRoot = await mkdtemp(path.join(path.dirname(this.root), "verified-"));
      this.copyId = await directory(this.copyRoot);
    }
    if (this.copyId !== await directory(this.copyRoot)) throw invalid();
    const destination = path.join(this.copyRoot, String(this.copies.size));
    const hash = createHash("sha256");
    let count = 0;
    const input = await open(source, "r");
    try {
      if (!sameFileIdentity(before, fileIdentity(await input.stat({ bigint: true })))) throw invalid();
      const output = await open(destination, "wx", 0o600);
      try {
        await pipeline(input.createReadStream(), new Transform({
          transform(chunk: Buffer, _encoding, done) {
            count += chunk.length;
            if (count > bytes) return done(invalid());
            hash.update(chunk);
            done(null, chunk);
          },
        }), output.createWriteStream(), { signal });
      } finally {
        await output.close();
      }
    } finally {
      await input.close();
    }
    if (!sameFileIdentity(before, await inspect()) || this.copyId !== await directory(this.copyRoot)) throw invalid();
    const handle = {};
    this.copies.set(handle, destination);
    return { handle, identity: `${before.dev}:${before.ino}`, bytes: count, sha256: hash.digest("hex") };
  }

  result({ bundle, captures }: StagedBundle): ValidatedArtifactBundle {
    const artifacts = bundle.artifacts.map((item) => {
      const capture = captures.get(item.artifact_id);
      const absolutePath = capture && this.copies.get(capture.handle);
      if (!absolutePath || !isSafePortableFilenameSegment(item.suggested_name)
        || !item.logical_path.split("/").every(isSafePortableFilenameSegment)) throw invalid();
      return { ...item, absolutePath };
    });
    return { ...bundle, artifacts, entries: [...bundle.entries], relations: [...bundle.relations] };
  }
}

/** Bind diagnostics and authorization to the same digest, without retaining document text. */
export async function verifyInput(input: InputHandle, signal: AbortSignal): Promise<number> {
  const file = input.locator.path;
  const changed = () => new LocalCliError("cli_input_invalid", "DocWen input changed before execution.");
  const before = await regularFileIdentity(file);
  if (before.size !== input.size_bytes) throw changed();
  const decoder = input.media_type === "text/markdown" ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }) : undefined;
  let length = decoder ? 0 : NaN;
  const digest = await sha256File(file, before.size, signal, (bytes) => {
    if (decoder && Number.isFinite(length)) {
      try { length += Array.from(decoder.decode(bytes, { stream: true })).length; }
      catch { length = NaN; } // Replacement-decoded proofreading sources cannot support strict diagnostic evidence.
    }
  });
  try { decoder?.decode(); } catch { length = NaN; }
  if (digest !== input.sha256 || !sameFileIdentity(before, await regularFileIdentity(file))) throw changed();
  return length;
}
