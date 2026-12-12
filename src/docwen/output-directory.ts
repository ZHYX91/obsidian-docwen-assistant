/** Publish the producer's complete logical directory through one rename. */
import { createHash } from "node:crypto";
import { constants as fsConstants, lstatSync, readdirSync, realpathSync, type BigIntStats } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, realpath, rm, rmdir } from "node:fs/promises";
import * as path from "node:path";
import { LocalCliError } from "./errors";
import { operationWarning, publishOnce, recordFailureWarning, type OperationWarning, type PublicationCommit, type PublicationGuard } from "./operation-outcome";
import type { ValidatedArtifactBundle, ValidatedBundleArtifact } from "./machine-client";
import { isErrno, isSafePortableFilenameSegment, preferredArtifact, samePath, throwIfAborted, verifyArtifactIdentity } from "./output-integrity";
import { assertDirectoryPublicationSupported, publishDirectoryNoReplace } from "./publish-path";
import { atomicCommitBundle } from "./output-files";
import { CONVERSION_MEDIA_TYPES, mediaTypeForPath, type ConvertTarget } from "./formats";

export type DirectoryPublication = <T>(outputRoot: string, commit: PublicationCommit<T>) => Promise<T>;

export interface OutputDirectorySnapshot {
  readonly path: string;
  assertCurrent(): Promise<void>;
}

export async function captureOutputDirectory(directory: string, signal?: AbortSignal): Promise<OutputDirectorySnapshot> {
  const selected = path.resolve(directory);
  throwIfAborted(signal);
  const expected = await directoryIdentity(selected);
  const canonical = await realpath(selected);
  const snapshot: OutputDirectorySnapshot = {
    path: canonical,
    async assertCurrent() {
      throwIfAborted(signal);
      const current = await directoryIdentity(selected);
      if (current.dev !== expected.dev || current.ino !== expected.ino || !samePath(await realpath(selected), canonical)) {
        throw new LocalCliError("cli_commit_failed", "The selected output directory changed during conversion.");
      }
      throwIfAborted(signal);
    },
  };
  await snapshot.assertCurrent();
  return snapshot;
}

/** Probe owned empty entries on the selected filesystem, never a user result. */
export async function preflightOutputDirectory(parent: OutputDirectorySnapshot, signal?: AbortSignal): Promise<void> {
  assertDirectoryPublicationSupported();
  await parent.assertCurrent();
  let root: string | undefined;
  let owned: OwnedDirectory | undefined;
  let failure: Error | undefined;
  try {
    throwIfAborted(signal);
    root = await mkdtemp(path.join(parent.path, ".docwen-preflight-"));
    owned = rememberDirectory(root);
    const target = path.join(root, "target");
    const publishProbe = async (probe: OwnedDirectory) => publishDirectoryNoReplace(probe.path, target, () => {
      assertDirectoryChain(probe);
      assertExactContents(probe);
    });
    const source = await createOwnedChild(owned, "source");
    await publishProbe(source);
    recordMoveToProbeTarget(owned, source, target);
    const collisionProbe = await createOwnedChild(owned, "source");
    try {
      await publishProbe(collisionProbe);
      recordMoveToProbeTarget(owned, collisionProbe, target);
      throw new LocalCliError("cli_output_filesystem_unsupported", "The filesystem did not prevent replacement. Choose another output folder.");
    } catch (error) {
      if (!(error instanceof LocalCliError && error.code === "cli_commit_failed" && error.details.systemCode === "EEXIST")) throw error;
    }
    await parent.assertCurrent();
    throwIfAborted(signal);
  } catch (error) {
    failure = error instanceof Error && ((error instanceof LocalCliError && error.code !== "cli_commit_failed") || signal?.aborted) ? error : new LocalCliError(
      "cli_output_preflight_failed", "Cannot safely save to this folder. Check its permissions or choose another output folder.",
      error instanceof LocalCliError ? error.details : {},
    );
  }
  if (root) {
    try {
      if (!owned) throw stagingChanged();
      await cleanupOwnedDirectory(owned);
    } catch (error) {
      failure ??= new LocalCliError("cli_output_preflight_failed", "Output probe cleanup failed. Check the selected output folder.");
      recordFailureWarning(failure, operationWarning("output_cleanup_failed", error));
    }
  }
  if (failure) throw failure;
}

async function directoryIdentity(directory: string) {
  const value = await lstat(directory, { bigint: true });
  if (!value.isDirectory() || value.isSymbolicLink()) {
    throw new LocalCliError("cli_commit_failed", "The output parent must be an existing directory, not a link.");
  }
  return { dev: value.dev, ino: value.ino };
}

interface OwnedDirectory {
  path: string;
  parent?: OwnedDirectory;
  identity: BigIntStats;
  directories: Map<string, OwnedDirectory>;
  files: Map<string, BigIntStats>;
}

function stagingChanged(): LocalCliError {
  return new LocalCliError("cli_integrity_error", "Prepared output changed. Check the selected output folder for preserved entries.");
}

function rememberDirectory(directory: string, parent?: OwnedDirectory): OwnedDirectory {
  const identity = lstatSync(directory, { bigint: true });
  if (!identity.isDirectory() || identity.isSymbolicLink()) throw stagingChanged();
  return { path: directory, parent, identity, directories: new Map(), files: new Map() };
}

function assertOwnedDirectory(directory: OwnedDirectory): BigIntStats {
  const current = lstatSync(directory.path, { bigint: true });
  const expected = directory.identity;
  if (!current.isDirectory() || current.isSymbolicLink()
    || current.dev !== expected.dev || current.ino !== expected.ino || current.birthtimeNs !== expected.birthtimeNs
    || current.mode !== expected.mode || current.uid !== expected.uid || current.gid !== expected.gid
    || (!directory.parent && !samePath(realpathSync(directory.path), directory.path))) throw stagingChanged();
  return current;
}

function assertDirectoryChain(directory: OwnedDirectory): void {
  if (directory.parent) assertDirectoryChain(directory.parent);
  assertOwnedDirectory(directory);
}

async function createOwnedChild(parent: OwnedDirectory, name: string): Promise<OwnedDirectory> {
  assertDirectoryChain(parent);
  const directory = path.join(parent.path, name);
  await mkdir(directory);
  assertDirectoryChain(parent);
  const owned = rememberDirectory(directory, parent);
  parent.directories.set(name, owned);
  return owned;
}

function recordMoveToProbeTarget(root: OwnedDirectory, source: OwnedDirectory, target: string): void {
  root.directories.delete("source");
  root.directories.set("target", { ...source, path: target });
}

function assertOwnedFile(file: string, expected: BigIntStats): void {
  const current = lstatSync(file, { bigint: true });
  if (!current.isFile() || current.isSymbolicLink()
    || current.dev !== expected.dev || current.ino !== expected.ino || current.birthtimeNs !== expected.birthtimeNs
    || current.size !== expected.size || current.mtimeNs !== expected.mtimeNs || current.ctimeNs !== expected.ctimeNs
    || current.nlink !== expected.nlink || current.mode !== expected.mode) throw stagingChanged();
}

function assertExactContents(directory: OwnedDirectory): void {
  const before = assertOwnedDirectory(directory);
  const entries = readdirSync(directory.path);
  if (entries.length !== directory.directories.size + directory.files.size) throw stagingChanged();
  for (const name of entries) {
    const file = directory.files.get(name);
    const child = directory.directories.get(name);
    if (file) assertOwnedFile(path.join(directory.path, name), file);
    else if (child) assertExactContents(child);
    else throw stagingChanged();
  }
  const after = assertOwnedDirectory(directory);
  if (before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw stagingChanged();
}

async function removeOwnedFile(file: string, expected: BigIntStats): Promise<void> {
  try {
    assertOwnedFile(file, expected);
    await rm(file);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
}

/** Remove only recorded entries and only rmdir directories that are still empty. */
async function cleanupOwnedDirectory(directory: OwnedDirectory): Promise<void> {
  let failure: Error | undefined;
  for (const [name, identity] of directory.files) {
    try {
      assertDirectoryChain(directory);
      await removeOwnedFile(path.join(directory.path, name), identity);
    } catch (error) {
      if (!isErrno(error, "ENOENT")) failure ??= error instanceof Error ? error : stagingChanged();
    }
  }
  for (const child of directory.directories.values()) {
    try {
      await cleanupOwnedDirectory(child);
    } catch (error) {
      failure ??= error instanceof Error ? error : stagingChanged();
    }
  }
  try {
    assertDirectoryChain(directory);
    await rmdir(directory.path);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) {
      failure ??= error instanceof Error && !isErrno(error, "ENOTEMPTY") && !isErrno(error, "EEXIST")
        ? error : stagingChanged();
    }
  }
  if (failure) throw failure;
}

async function requireAbsent(target: string): Promise<void> {
  try {
    await lstat(target);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return;
    throw error;
  }
  throw new LocalCliError("cli_commit_failed", "The result directory already exists. Run again to create a new result.", { target });
}

function logicalParts(value: string, minimumParts = 2): string[] {
  const parts = value.split("/");
  if (parts.length < minimumParts || parts.some(part => !isSafePortableFilenameSegment(part))) {
    throw new LocalCliError("cli_integrity_error", "Artifact logical paths must use portable result-directory names.");
  }
  return parts;
}

export function matchesPrimaryMarkdownNodePath(artifact: ValidatedBundleArtifact): boolean {
  const parts = logicalParts(artifact.logical_path);
  return parts.length === 2 && parts[1] === `${parts[0]}.md`
    && parts[1] === artifact.suggested_name && artifact.locator === artifact.logical_path;
}

/** Flat conversions admit exactly one business file; all grouped outputs retain their layout. */
export async function atomicCommitConversion(
  bundle: ValidatedArtifactBundle,
  parent: OutputDirectorySnapshot,
  target: ConvertTarget,
  signal?: AbortSignal,
  publish?: DirectoryPublication,
): Promise<{ output: string; outputs: string[]; resultDirectory?: string; warnings: OperationWarning[] }> {
  const expectedMediaType = CONVERSION_MEDIA_TYPES[target];
  if (bundle.layout_schema === "docwen.document_node.v1") {
    throwIfAborted(signal);
    const preferred = preferredArtifact(bundle);
    if (preferred.media_type !== expectedMediaType || mediaTypeForPath(preferred.logical_path) !== expectedMediaType) {
      throw new LocalCliError("cli_integrity_error", "The preferred grouped output does not match the requested format.");
    }
    return atomicCommitDirectory(bundle, parent, signal, publish);
  }
  const artifact = preferredArtifact(bundle);
  const entry = bundle.entries[0];
  const parts = logicalParts(artifact.logical_path, 1);
  if (bundle.layout_schema !== "docwen.artifact_layout.v1" || target === "md"
    || bundle.artifacts.length !== 1 || bundle.entries.length !== 1 || bundle.relations.length !== 0
    || parts.length !== 1 || parts[0] !== artifact.suggested_name || !artifact.suggested_name.endsWith(`.${target}`)
    || artifact.media_type !== expectedMediaType || artifact.kind !== "document"
    || entry?.artifact_id !== artifact.artifact_id || entry.preferred !== true || entry.ordinal !== 0 || entry.role !== "primary") {
    throw new LocalCliError("cli_integrity_error", "A flat conversion requires one matching preferred output file.");
  }
  await parent.assertCurrent();
  const output = path.join(parent.path, parts[0]);
  const result = await atomicCommitBundle(bundle, output, false, signal,
    publish ? (commit) => publish(output, commit) : undefined, () => parent.assertCurrent());
  return { output, ...result };
}

export async function atomicCommitDirectory(
  bundle: ValidatedArtifactBundle,
  parent: OutputDirectorySnapshot,
  signal?: AbortSignal,
  publish?: DirectoryPublication,
): Promise<{ output: string; outputs: string[]; resultDirectory: string; warnings: OperationWarning[] }> {
  throwIfAborted(signal);
  if (bundle.layout_schema !== "docwen.document_node.v1") {
    throw new LocalCliError("cli_integrity_error", "Conversion output requires the document-node layout.");
  }
  assertDirectoryPublicationSupported();
  const preferred = preferredArtifact(bundle);
  const paths = bundle.artifacts.map((artifact) => ({ artifact, parts: logicalParts(artifact.logical_path) }));
  const roots = new Set(paths.map(({ parts }) => parts[0]));
  const rootName = paths[0]?.parts[0];
  if (!rootName || roots.size !== 1) throw new LocalCliError("cli_integrity_error", "A conversion must have one result root.");
  const names = paths.map(({ parts }) => parts.join("/").toLowerCase());
  if (new Set(names).size !== names.length) throw new LocalCliError("cli_integrity_error", "Artifact output paths collide.");
  const manifestIds = new Set(bundle.relations
    .filter((relation) => relation.type === "resource_of" && relation.role === "manifest")
    .map((relation) => relation.source_artifact_id));
  await parent.assertCurrent();
  const finalRoot = path.join(parent.path, rootName);
  await requireAbsent(finalRoot);
  const temporary = await mkdtemp(path.join(parent.path, ".docwen-output-"));
  let owned: OwnedDirectory | undefined;
  let committed = false;
  const warnings: OperationWarning[] = [];
  let primaryFailure: unknown;
  try {
    owned = rememberDirectory(temporary);
    const staged = owned;
    const prepared: { artifact: ValidatedBundleArtifact; directory: OwnedDirectory; file: string; identity: BigIntStats }[] = [];
    for (const { artifact, parts } of paths) {
      throwIfAborted(signal);
      let directory = staged;
      for (const segment of parts.slice(1, -1)) {
        directory = directory.directories.get(segment) ?? await createOwnedChild(directory, segment);
      }
      const name = parts[parts.length - 1];
      const file = path.join(directory.path, name);
      await verifyArtifactIdentity(artifact, artifact.absolutePath, true, signal);
      assertDirectoryChain(directory);
      await copyFile(artifact.absolutePath, file, fsConstants.COPYFILE_EXCL);
      assertDirectoryChain(directory);
      const identity = lstatSync(file, { bigint: true });
      if (!identity.isFile() || identity.isSymbolicLink() || identity.nlink !== BigInt(1)) throw stagingChanged();
      await verifyArtifactIdentity(artifact, file, false, signal);
      assertDirectoryChain(directory);
      assertOwnedFile(file, identity);
      directory.files.set(name, identity);
      await verifyArtifactIdentity(artifact, artifact.absolutePath, true, signal);
      prepared.push({ artifact, directory, file, identity });
    }
    // Finish all byte reads before the host validates the live source and editors.
    await Promise.all(prepared.map(async ({ artifact, directory, file, identity }) => {
      assertDirectoryChain(directory);
      await verifyArtifactIdentity(artifact, file, false, signal);
      assertDirectoryChain(directory);
      assertOwnedFile(file, identity);
    }));
    const commit = async (beforePublish?: PublicationGuard) => {
      if (committed) throw new LocalCliError("cli_commit_failed", "The conversion was already published.");
      await parent.assertCurrent();
      const digest = createHash("sha256").update(rootName.toLowerCase()).digest("hex").slice(0, 24);
      const lockPath = path.join(parent.path, `.docwen-output-${digest}.lock`);
      const lock = await open(lockPath, "wx");
      let lockIdentity: BigIntStats | null = null;
      try {
        const createdLock = await lock.stat({ bigint: true });
        if (createdLock.size !== BigInt(0) || createdLock.nlink !== BigInt(1)) throw stagingChanged();
        lockIdentity = createdLock;
        await parent.assertCurrent();
        await requireAbsent(finalRoot);
        await publishDirectoryNoReplace(temporary, finalRoot, () => {
          throwIfAborted(signal);
          // Validate the complete prepared tree at the native publication boundary.
          assertExactContents(staged);
          beforePublish?.();
        });
        committed = true;
      } finally {
        try {
          await lock.close();
        } catch (error) {
          warnings.push(operationWarning("output_cleanup_failed", error));
        }
        try {
          if (lockIdentity && samePath(realpathSync(parent.path), parent.path)) await removeOwnedFile(lockPath, lockIdentity);
          else warnings.push(operationWarning("output_cleanup_failed", stagingChanged()));
        } catch (error) {
          if (!isErrno(error, "ENOENT")) warnings.push(operationWarning("output_cleanup_failed", error));
        }
      }
      const output = path.join(parent.path, ...logicalParts(preferred.logical_path));
      const outputs = [output, ...paths.filter(({ artifact }) =>
        artifact !== preferred && !manifestIds.has(artifact.artifact_id)
        && (artifact.kind !== "resource" || bundle.entries.some((entry) => entry.artifact_id === artifact.artifact_id)))
        .map(({ parts }) => path.join(parent.path, ...parts))];
      return { output, outputs };
    };
    const published = await publishOnce(commit, publish ? (guarded) => publish(finalRoot, guarded) : undefined);
    return { ...published.value, resultDirectory: finalRoot, warnings: [...warnings, ...published.warnings] };
  } catch (error) {
    primaryFailure = error;
    for (const warning of warnings) recordFailureWarning(error, warning);
    throw error;
  } finally {
    if (!committed) {
      try {
        if (owned) await cleanupOwnedDirectory(owned);
        else recordFailureWarning(primaryFailure, operationWarning("output_cleanup_failed", stagingChanged()));
      } catch (error) {
        if (!isErrno(error, "ENOENT")) recordFailureWarning(primaryFailure, operationWarning("output_cleanup_failed", error));
      }
    }
  }
}
