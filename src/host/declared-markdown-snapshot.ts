import { toUtf16Ranges, type MarkdownAnalysis, type MarkdownBinding, type MarkdownResourceRequest, type VerifiedText } from "@zhyx91/docwen-machine-client";
import { lstat, realpath, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { TFile, type App, type CachedMetadata, type FrontmatterLinkCache, type Reference, type ReferenceCache, type ReferenceLinkCache } from "obsidian";
import { assertInputCount, normalizeLogicalPath, type TaskInput } from "../docwen/client";
import { digest } from "../docwen/bound-export";
import { sourceFormatForExtension } from "../docwen/formats";
import { samePath } from "../docwen/output-integrity";
import { VaultWriteError } from "./vault-write-transaction";
import { checkImage } from "./markdown-image";
import { resolveAbsoluteVaultPath } from "./vault-files";

export const MAX_EMBEDDED_RESOURCE_BYTES = 6_000_000;
const images = new Set(["png", "jpg", "jpeg", "gif", "bmp", "webp"]);

export function logicalPathFor(value: string): string {
  try { return normalizeLogicalPath(value); }
  catch { throw new VaultWriteError("vault_input_invalid", "Invalid Vault logical path."); }
}

function invalid(imageIssue: "metadata" | "missing" = "metadata"): never {
  throw new VaultWriteError("vault_input_invalid", "The current Markdown request cannot be resolved safely.", { imageIssue });
}

function assertRegistered(app: App, file: TFile, original: string): void {
  if (file.path !== original || app.vault.getFileByPath(original) !== file) {
    throw new VaultWriteError("vault_target_changed", "A referenced Vault file moved or was replaced.");
  }
}

function parseTarget(raw: string, wiki: boolean) {
  if (wiki) {
    // Wiki names are Vault labels. Only a literal # begins a heading or block selector.
    const pathname = raw.split("#", 1)[0];
    if (pathname.split("/").some(part => !part || /[\\:\p{Cc}]/u.test(part))) invalid();
    return { pathname, decoded: pathname, ambiguous: false };
  }
  let decoded: string[];
  if (/%(?![a-f\d]{2})/iu.test(raw)) invalid();
  const pathname = raw.split(/[?#]/u, 1)[0];
  try { decoded = pathname.split("/").map(part => decodeURIComponent(part)); }
  catch { return invalid(); }
  if (decoded.some(part => !part || /[\\:\p{Cc}]/u.test(part))
    || decoded.some(part => part.includes("/") && part.split("/").some(token => !token || token === ".." || token === "."))) invalid();
  return { pathname, decoded: decoded.join("/"), ambiguous: decoded.some(part => /[/?#%]/u.test(part)) };
}

type PositionedReference = ReferenceCache | ReferenceLinkCache;

function referenceIndex(records: readonly PositionedReference[] = []) {
  const originals = new Set<string>();
  const repeated = new Set<string>();
  const groups = new Map<string, Reference>();
  const starts: number[] = [];
  const ends: number[] = [];
  const conflicts = new Set<string>();
  // Keep values, not host-owned objects. An unrelated row can move into an
  // indexed interval without replacing its array, its position or the row.
  const rows = records.map(item => {
    const { start: { offset: start }, end: { offset: end } } = item.position;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end) invalid();
    const id = "id" in item ? item.id : undefined;
    const original = "id" in item ? referenceId(item.id) : item.original;
    if (id !== undefined && originals.has(original)) repeated.add(original);
    originals.add(original);
    const key = String(start) + ":" + end;
    const previous = groups.get(key);
    if (previous) {
      if (previous.original !== original || previous.link !== item.link) conflicts.add(key);
    } else {
      groups.set(key, { original, link: item.link });
      starts.push(start);
      ends.push(end);
    }
    return { start, end, id, original, link: item.link };
  });
  const current = (next: readonly PositionedReference[] = []) => {
    if (next.length !== rows.length) return false;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i], item = next[i];
      const position = item.position;
      if (row.start !== position.start.offset || row.end !== position.end.offset || row.link !== item.link
        || ("id" in item ? row.id !== item.id : row.original !== item.original)) return false;
    }
    return true;
  };
  starts.sort((a, b) => a - b);
  ends.sort((a, b) => a - b);
  function before(values: number[], limit: number): number {
    let low = 0, high = values.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (values[middle] < limit) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  const lookup = (start: number, end: number, mark: string, property = false) => {
    const key = String(start) + ":" + end;
    const exact = groups.get(key);
    // Count distinct intervals intersecting [start,end), including enclosing spans.
    const overlaps = before(starts, end) - before(ends, start + 1);
    if (property) {
      if (overlaps !== 0) invalid();
      return undefined;
    }
    if (repeated.has(mark) || conflicts.has(key) || overlaps !== (exact ? 1 : 0)
      || (exact ? exact.original !== mark : originals.has(mark))) invalid();
    return exact;
  };
  return { current, lookup };
}

// Property references have no offsets. Verify the host block against the source
// once per lookup pass, then accept only Core-requested, unambiguous occurrences.
function navigationIndex(cache: CachedMetadata | null, text: string, first: boolean) {
  const body = referenceIndex(cache?.links).lookup;
  const opening = /^\uFEFF?---[ \t]*\r?\n/u.exec(text);
  if (!opening) return body;
  const fence = /^---[ \t]*(?:\r?\n|$)/gmu;
  fence.lastIndex = opening[0].length;
  const closing = fence.exec(text);
  if (!closing) return body;
  const blockEnd = fence.lastIndex;
  const fenceEnd = closing.index + closing[0].replace(/\r?\n$/u, "").length;
  const properties = new Map<string, FrontmatterLinkCache | null>();
  for (const item of cache?.frontmatterLinks ?? []) {
    properties.set(item.original, properties.has(item.original) ? null : item);
  }
  return (start: number, end: number, mark: string) => {
    if (start >= blockEnd) return body(start, end, mark);
    const position = cache?.frontmatterPosition;
    const from = position?.start.offset;
    const to = position?.end.offset;
    if (!first || start < opening[0].length || end > closing.index
      || !(from === 0 || (from === 1 && text.startsWith("\uFEFF")))
      || (to !== blockEnd && to !== fenceEnd)) invalid();
    body(start, end, mark, true);
    const record = properties.get(mark);
    if (!record?.key) invalid();
    properties.delete(mark);
    return record;
  };
}

function referenceId(value: string): string {
  // Core also folds the four ASCII information separators, but preserves BOM.
  for (const separator of "\u001c\u001d\u001e\u001f") {
    if (value.includes(separator)) value = value.split(separator).join(" ");
  }
  return value.replace(/\p{White_Space}+/gu, " ").replace(/^ | $/gu, "").toLowerCase().toUpperCase();
}

// Core and the client have already verified the definition and its destination.
// Compare only the label inside that slice. Never discover a definition by name.
function requestPositions(part: VerifiedText, requests: MarkdownResourceRequest[], base: number) {
  const ranges = requests.map(item => item.range);
  const definitions = new Map<number, { index: number; widths: readonly number[] }>();
  for (const { definition_range: range, target_range: target, definition_prefixes: widths } of requests) {
    if (!range || definitions.has(range.start)) continue;
    definitions.set(range.start, { index: ranges.length, widths });
    ranges.push(range, target);
  }
  const spans = toUtf16Ranges(part, ranges.map(({ start, end }) => ({ start: start - base, end: end - base })));
  const labels = new Map<number, { start: number; end: number; id: string }>();
  for (const [offset, { index: n, widths }] of definitions) {
    const { start, end } = spans[n];
    const prefix = part.text.slice(start, spans[n + 1].start);
    const open = prefix.indexOf("[");
    const close = prefix.lastIndexOf("]:");
    if (open < 0 || close <= open + 1) invalid();
    // Strip only the verified ASCII container widths. A remaining > is label text.
    let line = 0;
    const label = prefix.slice(open + 1, close).replace(/(\r\n?|\n)([ \t>]*)/gu,
      (_match, newline: string, indent: string) => newline + indent.slice(widths[line++]));
    const id = referenceId(label);
    if (!id) invalid();
    labels.set(offset, { start, end, id });
  }
  return requests.map(({ definition_range: range }, n) => ({
    ...spans[n], definition: range && labels.get(range.start),
  }));
}

function targetFile(
  app: App, source: TFile, request: MarkdownResourceRequest, occurrence?: Reference, definition?: Reference,
): TFile {
  const wiki = request.syntax === "wiki";
  const { decoded, ambiguous, pathname } = parseTarget(request.target, wiki);
  const directory = path.posix.dirname(source.path);
  const decodedRelative = path.posix.join(directory, decoded);
  if (decodedRelative === ".." || decodedRelative.startsWith("../") || decodedRelative.startsWith("/")) invalid();
  const record = occurrence ?? definition;
  if (!record) {
    // A missing host record can only be replaced by an exact, explicit, source-relative file.
    if (request.syntax === "wiki" || ambiguous || !pathname.includes("/") || pathname !== request.target) invalid();
    const file = app.vault.getFileByPath(decodedRelative);
    if (!(file instanceof TFile) || file.path !== decodedRelative) invalid("missing");
    return file;
  }
  const cachePath = wiki ? pathname : record.link.split(/[?#]/u, 1)[0];
  if (wiki) {
    if (record.link !== request.target) invalid();
  } else {
    const canonical = (value: string) => value.replace(/%[a-f\d]{2}/giu, triplet => triplet.toUpperCase());
    for (const cached of [occurrence, definition]) {
      if (cached && canonical(cached.link) !== canonical(request.target)
        && (ambiguous || cached.link !== decoded || request.target !== pathname)) invalid();
    }
  }
  const linkpath = wiki || ambiguous ? cachePath : decoded;
  const relative = ambiguous ? path.posix.join(directory, linkpath) : decodedRelative;
  if (relative === ".." || relative.startsWith("../") || relative.startsWith("/")) invalid();
  const file = app.metadataCache.getFirstLinkpathDest(linkpath, source.path);
  if (!(file instanceof TFile)) invalid("missing");
  if (wiki) {
    // A resolver must not turn a percent sequence into a different filename or directory.
    const explicit = pathname.startsWith("./") || pathname.startsWith("../");
    if (explicit || pathname.includes("%")) {
      const literal = explicit ? decodedRelative : path.posix.normalize(pathname);
      const matches = (name: string) => file.path === name || (!explicit && file.path.endsWith("/" + name));
      if (!matches(literal) && !matches(literal + ".md") && !matches(literal + ".markdown")) invalid();
    }
  } else if (pathname.startsWith(".")) {
    // Resolve dot segments using the same spelling passed to Obsidian. An
    // encoded delimiter belongs to the filename, never to a new directory.
    if (file.path !== relative) invalid();
  } else if (ambiguous) {
    const literal = path.posix.normalize(linkpath);
    if (file.path !== literal && !file.path.endsWith("/" + literal)) invalid();
  }
  return file;
}

interface Resource {
  file: TFile;
  input: TaskInput;
  id: string;
  revision: TFile["stat"];
  beforeRead: Set<() => void>;
  sha256?: string;
}

function checkImageBudget(size: number, remaining: number): void {
  if (size > remaining) {
    throw new VaultWriteError("vault_input_invalid", "Linked images exceed their byte limit.", { exportLimit: "images" });
  }
  if (!Number.isSafeInteger(size) || size < 1) invalid();
}

async function inspectImage(app: App, resource: Resource, remaining: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const { file, input } = resource;
  assertRegistered(app, file, input.logicalPath);
  checkImageBudget(file.stat.size, remaining);
  const absolute = resolveAbsoluteVaultPath(app.vault, file.path);
  if (!absolute || !samePath(absolute, await realpath(absolute))) invalid();
  const before = await lstat(absolute, { bigint: true });
  checkImageBudget(Number(before.size), remaining);
  if (!before.isFile() || before.size !== BigInt(file.stat.size) || before.nlink !== BigInt(1)) invalid();
  signal.throwIfAborted();
  assertRegistered(app, file, input.logicalPath);
  return { resource, absolute, before };
}

async function readImage(app: App, inspected: Awaited<ReturnType<typeof inspectImage>>, remaining: number, signal: AbortSignal) {
  const { resource: { file, input }, absolute, before } = inspected;
  signal.throwIfAborted();
  assertRegistered(app, file, input.logicalPath);
  if (!samePath(absolute, await realpath(absolute))) invalid();
  signal.throwIfAborted();
  for (const verify of inspected.resource.beforeRead) verify();
  assertRegistered(app, file, input.logicalPath);
  const data = await app.vault.readBinary(file);
  signal.throwIfAborted();
  checkImageBudget(data.byteLength, remaining);
  const bytes = Buffer.from(data);
  const after = await lstat(absolute, { bigint: true });
  if (bytes.length !== file.stat.size || !after.isFile()
    || after.nlink !== before.nlink || after.dev !== before.dev || after.ino !== before.ino || after.mtimeNs !== before.mtimeNs
    || after.size !== before.size || !samePath(absolute, await realpath(absolute))) invalid();
  assertRegistered(app, file, input.logicalPath);
  checkImage(bytes, input.mediaType!);
  return bytes;
}

/** Resolve Core's ordered occurrences against their own note. No Markdown scanning or Vault enumeration. */
export async function bindMarkdownResources(
  app: App, files: readonly TFile[], parts: readonly VerifiedText[], analysis: MarkdownAnalysis,
  workspace: string, signal: AbortSignal,
) {
  signal.throwIfAborted();
  const resources = new Map<TFile, Resource>();
  const bindings: MarkdownBinding[] = [];
  const targets = new Map<TFile, string>();
  const recheck: Array<() => void> = [];
  const vault = app.vault.getName();
  const bySegment = new Map<string, MarkdownResourceRequest[]>();
  for (const item of analysis.requests) {
    if (!bySegment.has(item.segment_id)) bySegment.set(item.segment_id, []);
    bySegment.get(item.segment_id)!.push(item);
  }
  let total = 0;
  for (const [index, segment] of analysis.source_segments.entries()) {
    const requests = bySegment.get(segment.id);
    if (!requests?.length) continue;
    const source = files[index];
    const part = parts[index];
    const spans = requestPositions(part, requests, segment.range.start);
    const needsEmbeds = requests.some(request => request.kind !== "wiki_navigation");
    const needsDefinitions = requests.some(request => request.definition_range);
    const makeResolver = (cache: CachedMetadata | null) => {
      const embeds = needsEmbeds ? referenceIndex(cache?.embeds) : undefined;
      const definitions = needsDefinitions ? referenceIndex(cache?.referenceLinks) : undefined;
      const current = (next: CachedMetadata | null) =>
        (!embeds || embeds.current(next?.embeds)) && (!definitions || definitions.current(next?.referenceLinks));
      let links: ReturnType<typeof navigationIndex> | undefined;
      const resolve = (request: MarkdownResourceRequest, n: number) => {
        const { start, end, definition } = spans[n];
        const navigation = request.kind === "wiki_navigation";
        try {
          const records = navigation
            ? links ??= navigationIndex(cache, part.text, index === 0)
            : embeds!.lookup;
          const record = records(start, end, part.text.slice(start, end));
          const declared = definition && definitions!.lookup(definition.start, definition.end, definition.id);
          const file = targetFile(app, source, request, record, declared);
          return { file, property: record && "key" in record ? record.key : undefined, definition: declared?.link };
        } catch (error) {
          if (navigation && error instanceof VaultWriteError && error.code === "vault_input_invalid") {
            throw new VaultWriteError("vault_input_invalid", "Wiki navigation cannot be resolved.", {
              linkIssue: error.details.imageIssue === "missing" ? "missing" : "metadata",
            });
          }
          throw error;
        }
      };
      return { current, resolve };
    };
    let resolver = makeResolver(app.metadataCache.getFileCache(source));
    const resolved = requests.map(resolver.resolve);
    const differs = ({ file, property, definition }: typeof resolved[number], n: number) =>
      file !== resolved[n].file || property !== resolved[n].property || definition !== resolved[n].definition;
    const verifySegment = (cache: CachedMetadata | null) => {
      resolver = makeResolver(cache);
      const changed = requests.map(resolver.resolve).findIndex(differs);
      if (changed >= 0) {
        throw new VaultWriteError("vault_input_invalid", "Markdown target resolution changed.",
          requests[changed].kind === "wiki_navigation" ? { linkIssue: "metadata" } : { imageIssue: "metadata" });
      }
    };
    recheck.push(() => verifySegment(app.metadataCache.getFileCache(source)));
    // One linear comparison per segment and distinct image (at most 255),
    // even when a note references the same file many times.
    const refresh = () => {
      const cache = app.metadataCache.getFileCache(source);
      if (!resolver.current(cache)) verifySegment(cache);
    };
    for (const [n, request] of requests.entries()) {
      const { id, kind, target } = request;
      const { file } = resolved[n];
      const registered = logicalPathFor(file.path);
      assertRegistered(app, file, registered);
      targets.set(file, registered);
      if (kind === "wiki_navigation") {
        const fragment = target.includes("#") ? target.slice(target.indexOf("#")) : "";
        const href = "obsidian://open?vault=" + encodeURIComponent(vault) + "&file=" + encodeURIComponent(registered + fragment);
        bindings.push({ id, href });
        continue;
      }
      const ext = file.extension.toLowerCase();
      if (kind === "wiki_embed" && ["md", "markdown"].includes(ext)) {
        bindings.push({ id, status: "literal" });
        continue;
      }
      if (!images.has(ext)) invalid();
      if (!resources.has(file)) {
        assertInputCount(resources.size + 2);
        checkImageBudget(file.stat.size, MAX_EMBEDDED_RESOURCE_BYTES - total);
        total += file.stat.size;
        resources.set(file, {
          file, beforeRead: new Set(), id: "input.linked_resource." + (resources.size + 2), revision: { ...file.stat }, input: {
            path: path.join(workspace, "linked-" + resources.size + "." + ext),
            kind: "resource", role: "linked_resource", logicalPath: registered,
            mediaType: sourceFormatForExtension(ext)!.mediaType,
          },
        });
      }
      const resource = resources.get(file)!;
      resource.beforeRead.add(refresh);
      resource.beforeRead.add(() => {
        if (differs(resolver.resolve(request, n), n)) invalid();
      });
      bindings.push({ id, input_id: resource.id });
    }
  }
  if (bindings.length !== analysis.requests.length) invalid();
  const assertFiles = () => {
    if (vault !== app.vault.getName()) invalid();
    for (const [file, registered] of targets) assertRegistered(app, file, registered);
    for (const { file, revision } of resources.values()) {
      if (file.stat.size !== revision.size || file.stat.mtime !== revision.mtime || file.stat.ctime !== revision.ctime) {
        throw new VaultWriteError("vault_content_conflict", "The linked image changed.");
      }
    }
  };
  const assertCurrent = () => {
    assertFiles();
    for (const verify of recheck) verify();
  };
  const check = async (active: AbortSignal) => {
    active.throwIfAborted();
    assertCurrent();
    let remaining = MAX_EMBEDDED_RESOURCE_BYTES;
    const inspected: Awaited<ReturnType<typeof inspectImage>>[] = [];
    for (const resource of resources.values()) inspected.push(await inspectImage(app, resource, remaining, active));
    if (inspected.length) assertCurrent();
    for (const item of inspected) {
      const { resource } = item;
      const bytes = await readImage(app, item, remaining, active);
      remaining -= bytes.length;
      const hash = digest(bytes);
      if (resource.sha256 === undefined) {
        resource.sha256 = hash;
        await writeFile(resource.input.path, bytes, { flag: "wx", mode: 0o600, signal: active });
      } else if (resource.sha256 !== hash) {
        throw new VaultWriteError("vault_content_conflict", "Image content changed after analysis.");
      }
    }
    assertCurrent();
    active.throwIfAborted();
  };
  await check(signal);
  const captured = [...resources.values()];
  return {
    items: bindings, inputs: captured.map(item => item.input),
    hashes: captured.map(item => item.sha256!), check, assertCurrent,
  };
}
