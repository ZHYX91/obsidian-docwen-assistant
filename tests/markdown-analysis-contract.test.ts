import { host } from "./markdown-host-fixture";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  buildMarkdownBindings, MarkdownError, parseMarkdownAnalysis, sourceSegments, verifyText,
} from "@zhyx91/docwen-machine-client";
import sample from "../contracts/docwen/fixtures/valid/markdown-resource-requests.segments.json";
import bindings from "../contracts/docwen/fixtures/valid/markdown-resource-bindings.segments.json";
import { digest } from "../src/docwen/bound-export";
import { bindMarkdownResources } from "../src/host/declared-markdown-snapshot";

const verify = (text: string) => verifyText({
  input_id: "source", size_bytes: Buffer.byteLength(text), sha256: digest(Buffer.from(text)),
}, text, { maxBytes: 1024, sha256: digest });

it("consumes the unmodified Core segment fixture and reproduces the corresponding bindings", async () => {
  const parts = ["![x][pic]\r\n[pic]: a.png", "[[笔记]] ![[Note]]"];
  const source = await verify(parts.join("\n\n"));
  const snapshots = await Promise.all(parts.map(verify));
  const bytes = await readFile(join(import.meta.dirname, "../contracts/docwen/fixtures/valid/markdown-resource-requests.segments.json"));
  const artifact = { size_bytes: bytes.length, sha256: bindings.analysis_sha256 };
  const options = {
    source_segments: sourceSegments(source, snapshots), template_name: sample.consumption.template_id,
    markdown_extensions: sample.markdown_extensions,
  };
  const analysis = await parseMarkdownAnalysis(bytes, source, options, { artifact, sha256: digest, parts: snapshots });
  expect(analysis.requests[0]).toMatchObject({ reference_prefixes: [], definition_prefixes: [] });
  expect(buildMarkdownBindings(analysis, [
    { id: "r1", input_id: "image" }, { id: "r2", href: "obsidian://open?vault=test&file=%E7%AC%94%E8%AE%B0" },
    { id: "r3", status: "literal" },
  ], [{
    input_id: "image", kind: "resource", role: "linked_resource", media_type: "image/png",
    logical_path: "img.png", locator: { kind: "local_path", path: "/private/img.png" }, size_bytes: 3, sha256: "e".repeat(64),
  }])).toEqual(bindings);
});

it.each(["valid", "reference", "definition", "missing", "label"])(
  "checks container prefix evidence before reading a referenced image (%s)", async mode => {
    const token = "![x][a\r\n> >b]";
    const definition = "> [a\r\n> >b]: img.png";
    const text = "> " + token + "\r\n\r\n" + definition;
    const test = await host([text]);
    const source = test.parts[0];
    const segments = sourceSegments(source);
    const start = text.indexOf(definition);
    const item = {
      ...sample.requests[0], target: "img.png", token_sha256: digest(Buffer.from(token)),
      range: { start: 2, end: 2 + token.length }, definition_range: { start, end: text.length },
      target_range: { start: text.indexOf("img.png"), end: text.length },
      reference_prefixes: mode === "reference" ? [3] : [2],
      definition_prefixes: mode === "missing" ? undefined : mode === "definition" ? [3] : [2],
    };
    const bytes = Buffer.from(JSON.stringify({
      ...sample, source: { ...sample.source, input_id: source.input_id, sha256: source.sha256 },
      source_segments: segments, requests: [item],
    }));
    const cache = test.caches.get(test.files[0])!;
    cache.referenceLinks = [{
      id: mode === "label" ? "a b" : "a >b", link: "img.png",
      position: { start: { offset: start, line: 3, col: 0 }, end: { offset: text.length, line: 4, col: 13 } },
    }];
    await test.add("note0/img.png");
    const run = async () => {
      const analysis = await parseMarkdownAnalysis(bytes, source, {
        source_segments: segments, template_name: sample.consumption.template_id, markdown_extensions: sample.markdown_extensions,
      }, { sha256: digest, artifact: { size_bytes: bytes.length, sha256: digest(bytes) } });
      return bindMarkdownResources(test.app, test.files, test.parts, analysis, test.root, test.controller.signal);
    };
    if (mode === "valid") {
      expect((await run()).inputs[0].logicalPath).toBe("note0/img.png");
      expect(test.readBinary).toHaveBeenCalledOnce();
    } else {
      if (mode === "label") await expect(run()).rejects.toMatchObject({ code: "vault_input_invalid" });
      else await expect(run()).rejects.toBeInstanceOf(MarkdownError);
      expect(test.resolve).not.toHaveBeenCalled();
      expect(test.readBinary).not.toHaveBeenCalled();
    }
  },
);

it.each(["\u2028", "\u2029"])("resolves an escaped Unicode separator in a single-line reference label", async separator => {
  const token = "![x][a\\ b]";
  const definition = "[a\\" + separator + "b]: img.png";
  const text = token + "\n\n" + definition;
  const test = await host([text]);
  const source = test.parts[0];
  const segments = sourceSegments(source);
  const start = text.indexOf(definition);
  const bytes = Buffer.from(JSON.stringify({
    ...sample, source: { ...sample.source, input_id: source.input_id, sha256: source.sha256 },
    source_segments: segments, requests: [{
      ...sample.requests[0], target: "img.png", token_sha256: digest(Buffer.from(token)),
      range: { start: 0, end: token.length }, definition_range: { start, end: text.length },
      target_range: { start: text.indexOf("img.png"), end: text.length },
    }],
  }));
  const analysis = await parseMarkdownAnalysis(bytes, source, {
    source_segments: segments, template_name: sample.consumption.template_id, markdown_extensions: sample.markdown_extensions,
  }, { sha256: digest, artifact: { size_bytes: bytes.length, sha256: digest(bytes) } });
  test.caches.get(test.files[0])!.referenceLinks = [{
    id: "a\\ b", link: "img.png",
    position: { start: { offset: start, line: 2, col: 0 }, end: { offset: text.length, line: 2, col: definition.length } },
  }];
  const image = await test.add("note0/img.png");
  const result = await bindMarkdownResources(test.app, test.files, test.parts, analysis, test.root, test.controller.signal);
  expect(result.inputs[0].logicalPath).toBe(image.path);
  expect(test.readBinary).toHaveBeenCalledExactlyOnceWith(image);
});
