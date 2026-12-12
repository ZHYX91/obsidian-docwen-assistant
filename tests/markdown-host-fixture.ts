import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, vi } from "vitest";
import { TFile, FileSystemAdapter, type App, type CachedMetadata, type ReferenceCache } from "obsidian";
import { sourceSegments, verifyText, type MarkdownAnalysis, type MarkdownResourceRequest } from "@zhyx91/docwen-machine-client";
import { digest } from "../src/docwen/bound-export";
import { bindMarkdownResources } from "../src/host/declared-markdown-snapshot";

vi.mock("obsidian", () => ({ TFile: class TFile {}, FileSystemAdapter: class FileSystemAdapter {} }));

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

export const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL5TQAAAABJRU5ErkJggg==", "base64");

export async function host(texts: string[]) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "docwen-requests-")));
  roots.push(root);
  const workspace = await mkdtemp(path.join(root, "input-"));
  const controller = new AbortController();
  const registry = new Map<string, TFile>();
  const caches = new Map<TFile, Pick<CachedMetadata, "frontmatterLinks" | "frontmatterPosition" | "referenceLinks"> & { links: ReferenceCache[]; embeds: ReferenceCache[] }>();
  const add = async (name: string, bytes: Buffer = png) => {
    const file = Object.assign(new TFile(), {
      path: name, extension: name.split(".").at(-1)!, stat: { ctime: 1, mtime: 1, size: bytes.length },
    });
    registry.set(name, file);
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), bytes);
    return file;
  };
  const files = await Promise.all(texts.map(async (text, i) => {
    const file = await add("note" + i + "/source.md", Buffer.from(text));
    caches.set(file, { links: [], embeds: [] });
    return file;
  }));
  const resolve = vi.fn((name: string, from: string) => registry.get(path.posix.join(path.posix.dirname(from), name)) ?? registry.get(name));
  const readBinary = vi.fn(async (file: TFile) => Uint8Array.from(await readFile(path.join(root, file.path))).buffer);
  const app = {
    workspace: { getLeavesOfType: () => [] },
    vault: {
      adapter: Object.assign(new FileSystemAdapter(), { getBasePath: () => root }),
      getFileByPath: (name: string) => registry.get(name), getName: () => "Test Vault", readBinary,
    },
    metadataCache: { getFileCache: (file: TFile) => caches.get(file), getFirstLinkpathDest: resolve },
  } as unknown as App;
  const verify = (text: string) => verifyText({
    input_id: "input.source.1", size_bytes: Buffer.byteLength(text), sha256: digest(Buffer.from(text)),
  }, text, { maxBytes: 1_000_000, sha256: digest });
  const parts = await Promise.all(texts.map(verify));
  const segments = sourceSegments(await verify(texts.join("\n\n")), parts);
  const requests: MarkdownResourceRequest[] = [];
  const request = (index: number, token: string, target: string, kind = "image", syntax = "wiki", cached = true, offset = texts[index].indexOf(token)) => {
    if (offset < 0) throw new Error("Test source lacks the intended token");
    const start = [...texts[index].slice(0, offset)].length + segments[index].range.start;
    const reference = ["full", "collapsed", "shortcut"].includes(syntax);
    const definition = reference ? texts[index].lastIndexOf("[ref]: ") : -1;
    if (reference && definition < 0) throw new Error("Test source lacks the intended definition");
    const definitionStart = reference ? [...texts[index].slice(0, definition)].length + segments[index].range.start : 0;
    const destination = definitionStart + "[ref]: ".length;
    requests.push({
      ...(reference ? {
        reference_prefixes: [], definition_prefixes: [],
        definition_range: { start: definitionStart, end: destination + [...target].length },
        target_range: { start: destination, end: destination + [...target].length },
      } : {}),
      kind, syntax, target, id: "r" + (requests.length + 1), segment_id: segments[index].id,
      range: { start, end: start + [...token].length },
    } as MarkdownResourceRequest);
    const record = { original: token, link: target, position: {
      start: { offset }, end: { offset: offset + token.length },
    } } as ReferenceCache;
    if (cached) caches.get(files[index])![kind === "wiki_navigation" ? "links" : "embeds"].push(record);
    return record;
  };
  const run = () => bindMarkdownResources(app, files, parts, { source_segments: segments, requests } as unknown as MarkdownAnalysis,
    workspace, controller.signal);
  return { files, parts, registry, add, run, resolve, readBinary, controller, request, caches, app, root };
}
