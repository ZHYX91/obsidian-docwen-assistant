import { host } from "./markdown-host-fixture";
import { PassThrough } from "node:stream";
import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { parseJsonObject } from "@zhyx91/docwen-machine-client";
import catalog from "../contracts/docwen/fixtures/valid/machine.markdown-bound.response.json";
import sample from "../contracts/docwen/fixtures/valid/markdown-resource-requests.segments.json";
import { MachineOwner } from "../src/docwen/machine-owner";
import { DocWenMachineClient, type MachineTaskRequest, type JsonObject } from "../src/docwen/machine-client";
import { DocWenClient } from "../src/docwen/client";
import { conflictPositions } from "../src/host/markdown-selection";
import { digest } from "../src/docwen/bound-export";
import * as integrity from "../src/docwen/output-integrity";
import { bindMarkdownResources } from "../src/host/declared-markdown-snapshot";
import { encodeMachineFrame, methods } from "./machine-fixtures";

afterEach(() => { vi.restoreAllMocks(); });

const dialogs = vi.hoisted(() => ({ folder: "", confirm: vi.fn(async () => true) }));
vi.mock("../src/host/electron-dialogs", () => ({
  getElectronOpenDialog: () => ({ showOpenDialog: async () => ({ canceled: false, filePaths: [dialogs.folder] }) }),
}));
vi.mock("../src/host/export-target-snapshot", () => ({
  captureExportTarget: async () => ({
    publish: async <T>(_root: string, commit: (guard: () => void) => Promise<T>, guard: () => void) => commit(guard),
  }),
}));
vi.mock("../src/host/confirm", () => ({ confirmDetectedFormat: vi.fn() }));
vi.mock("../src/host/notices", () => ({ showNotice: vi.fn() }));
vi.mock("../src/host/export-review", () => ({ confirmExport: dialogs.confirm }));
vi.mock("../src/utils/suggest-modal", () => ({ pickItem: async (_app: unknown, items: unknown[]) => items[0] }));
vi.mock("../src/i18n", () => ({ t: (key: string) => key }));

async function scenario(mode = "ok", note?: string, collection?: string[]) {
  const targets = note ? [note, "100%.png"] : ["a.png", "a.png"];
  const tokens = collection ?? targets.map((target, i) => (note && i === 0 ? "[[" : "![[") + target + "]]");
  const fixture = await host(tokens);
  const requests: JsonObject[] = [];
  let start = 0;
  for (const [index, token] of (collection ? [] : tokens).entries()) {
    const target = targets[index];
    const navigation = note && index === 0;
    const kind = navigation ? "wiki_navigation" : "image";
    const file = await fixture.add("note" + index + "/" + target + (navigation ? ".md" : ""));
    if (navigation) fixture.resolve.mockImplementation((name, from) =>
      name === target ? file : fixture.registry.get(path.posix.join(path.posix.dirname(from), name)));
    fixture.request(index, token, target, kind);
    const end = start + [...token].length;
    requests.push({
      id: "r" + (index + 1), segment_id: "s" + (index + 1), kind, syntax: "wiki", target,
      range: { start, end }, target_range: { start: start + (navigation ? 2 : 3), end: end - 2 },
      token_sha256: digest(Buffer.from(token)),
    });
    start = end + 2;
  }
  const plans: MachineTaskRequest[] = [];
  const executions: string[] = [];
  const calls: string[] = [];
  const create = vi.spyOn(MachineOwner, "create").mockImplementation(() => {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let resolveExit: () => void;
    const exit = new Promise(resolve => { resolveExit = () => resolve({ code: 0, signal: null }); });
    const stop = async () => { stdout.end(); stderr.end(); resolveExit(); };
    const send = (message: JsonObject) => queueMicrotask(() => { stdout.write(encodeMachineFrame({ jsonrpc: "2.0", ...message })); });
    const write = async (frame: Uint8Array) => {
      const bytes = Buffer.from(frame);
      const { id, method, params } = parseJsonObject(bytes.subarray(bytes.indexOf("\r\n\r\n") + 4));
      calls.push(String(method));
      const reply = (result: unknown) => send({ id, result });
      if (method === "initialize") return reply({
        protocol: { name: "docwen.machine", major: 2, minor: mode === "old" ? 0 : 1 },
        server: { name: "DocWen", version: "1.0.0" }, artifact_bundle_schema: "docwen.artifact_bundle.v3",
        methods, features: { progress: true, cancellation: true }, max_concurrent_tasks: 1,
      });
      if (method === "resource/list") {
        if (collection) {
          expect(params).toEqual({ kind: "templates", target: "docx", locale: "en_US" });
          return reply({ kind: "templates", resources: [{
            id: sample.consumption.template_id, target: "docx", name: "Word", description: "", origin: "builtin", is_default: true,
          }] });
        }
        expect(params).toEqual({ kind: "numbering-schemes", locale: "en_US" });
        return reply({ kind: "numbering-schemes", resources: [{ id: "gongwen_standard", name: "Official headings", description: "" }] });
      }
      if (method === "capability/list") {
        const result = structuredClone(catalog.result);
        if (mode === "missing") result.capabilities.pop();
        if (mode === "unsupported-default") Object.assign(result.capabilities[1].options_schema.properties.locale, { default: "zh_CN" });
        if (mode === "unsupported-relations") Object.assign(result.capabilities[0].output_shape, { relation_payloads: ["page_resource"] });
        return reply(result);
      }
      if (method === "task/plan") plans.push(params as unknown as MachineTaskRequest);
      const current = plans.at(-1)!;
      if (mode === "fence") {
        const input = current.inputs[0];
        const details = {
          source: { ...sample.source, input_id: input.input_id, sha256: input.sha256 },
          locations: [{ segment_id: "s2", range: { start: 12, end: 16 } }],
        };
        return send({ id, error: { code: -32602, message: "invalid", data: { task_error: {
          category: "invalid_request", code: "segment_unclosed_fence", message: "private", retryable: false, details,
        } } } });
      }
      const capability = catalog.result.capabilities.find(item => item.capability_id === current.capability_id)!;
      const defaults = Object.fromEntries(Object.entries(capability.options_schema.properties)
        .flatMap(([key, rule]) => "default" in rule ? [[key, rule.default]] : []));
      const analysis = plans.length === 1;
      if (method === "task/plan") return reply({
        plan_id: "plan." + plans.length, capability_id: current.capability_id,
        effective_options: { ...defaults, ...current.options, markdown_extensions: sample.markdown_extensions },
        warnings: [], limitations: [], requires_confirmation: !analysis, output_shape: capability.output_shape,
      });
      if (method !== "task/execute") throw new Error("Unexpected method");
      executions.push(current.capability_id);
      const task_id = "task." + plans.length;
      reply({ task_id, state: "accepted" });
      const source = current.inputs[0];
      const locator = analysis ? "analysis.json" : "book.docx";
      const data = Buffer.from(analysis ? JSON.stringify({
        ...sample, source: { ...sample.source, input_id: source.input_id, sha256: mode === "stale" ? "0".repeat(64) : source.sha256 },
        source_segments: current.options.source_segments,
        requests,
      }) : "document");
      writeFileSync(path.join(current.output.staging_root.path, locator), data);
      send({ method: "task/completed", params: {
        task_id, sequence: 1, diagnostics: [], metrics: { duration_ms: 1, input_bytes: 1, output_bytes: data.length },
        bundle: {
          schema: "docwen.artifact_bundle.v3", bundle_id: "bundle." + plans.length, task_id,
          producer: { name: "DocWen", product_version: "1.0.0", machine_protocol: "docwen.machine.v2" },
          layout_schema: "docwen.artifact_layout.v1",
          entries: [{ artifact_id: "artifact.1", role: "primary", ordinal: 0, preferred: true }], relations: [],
          artifacts: [{ artifact_id: "artifact.1", kind: "document", locator, logical_path: locator,
            suggested_name: locator, media_type: capability.output_media_types[0], sha256: digest(data), size_bytes: data.length }],
        },
      } });
    };
    return {
      stdout, stderr, exit, write, ready: Promise.resolve(), endInput: stop, terminate: stop, confirmStopped: async () => true,
    } as unknown as MachineOwner;
  });
  const client = new DocWenClient(new DocWenMachineClient(() => "fixture", () => "en_US"));
  const file = path.join(fixture.root, "combined.md");
  writeFileSync(file, tokens.join("\n\n"));
  const review = vi.fn(async () => {
    if (mode === "changed") writeFileSync(path.join(fixture.root, "note1/a.png"), "edited");
    return mode !== "cancel";
  });
  const run = () => client.convert({
    target: "docx", template: sample.consumption.template_id, outputDirectory: fixture.root,
    ...(mode === "scheme" ? { addNumbering: "gongwen_standard" } : {}),
    inputs: [{ role: "source", logicalPath: "combined.md", path: file, kind: "document", mediaType: "text/markdown" }],
    markdown: {
      parts: fixture.parts, review,
      resolve: (analysis, signal) => bindMarkdownResources(fixture.app, fixture.files, fixture.parts, analysis, fixture.root, signal),
    },
  }, fixture.controller.signal);
  return { run, review, plans, executions, create, fixture, calls, client };
}

it("binds identical tokens to distinct note-local resources within one 2.1 session", async () => {
  const test = await scenario();
  const result = await test.run();
  expect(await readFile(result.output, "utf8")).toBe("document");
  expect(test.create).toHaveBeenCalledTimes(1);
  expect(test.executions).toEqual(["analyze.markdown_source.resources", "convert.markdown_bound.to_docx"]);
  expect(test.plans[0].inputs).toHaveLength(1);
  expect(test.plans[1].inputs[0]).toEqual(test.plans[0].inputs[0]);
  expect(test.plans[1].inputs.slice(1).map(input => input.logical_path)).toEqual(["note0/a.png", "note1/a.png"]);
  expect(test.plans[0].output.staging_root.path).not.toBe(test.plans[1].output.staging_root.path);
  expect(test.review).toHaveBeenCalledTimes(1);
});

it("rejects same-length analysis substitution after capture before looking up attachments", async () => {
  const test = await scenario();
  const verify = integrity.verifyArtifactIdentity;
  const substitute = vi.fn((chunk: Buffer) => Buffer.from(chunk.toString("utf8").replace("2".repeat(64), "5".repeat(64))));
  vi.spyOn(integrity, "verifyArtifactIdentity").mockImplementation((artifact, file, canonical, signal, consume) =>
    verify(artifact, file, canonical, signal, consume && ((bytes, offset) => consume(substitute(bytes), offset))));
  await expect(test.run()).rejects.toThrow();
  expect(substitute).toHaveBeenCalled();
  expect(test.executions).toEqual(["analyze.markdown_source.resources"]);
  expect(test.fixture.resolve).not.toHaveBeenCalled();
  expect(test.fixture.readBinary).not.toHaveBeenCalled();
  expect(test.review).not.toHaveBeenCalled();
});

it("rejects a malformed 2.1 analysis relation before planning or looking up any attachment", async () => {
  const test = await scenario("unsupported-relations");
  await expect(test.run()).rejects.toMatchObject({ code: "cli_protocol_error", details: { phase: "capability/list" } });
  expect(test.plans).toHaveLength(0);
  expect(test.fixture.readBinary).not.toHaveBeenCalled();
});

it.each(["old", "missing", "unsupported-default"])("requires an upgrade before binding for %s capabilities", async mode => {
  const test = await scenario(mode);
  await expect(test.run()).rejects.toMatchObject({ code: "cli_incompatible_version", details: { sentProtocol: { minor: 1 } } });
  expect(test.plans).toHaveLength(0);
  expect(test.fixture.readBinary).not.toHaveBeenCalled();
});

it.each(["stale", "cancel", "changed"])("stops before conversion on %s", async mode => {
  const test = await scenario(mode);
  await expect(test.run()).rejects.toThrow();
  expect(test.executions).toEqual(["analyze.markdown_source.resources"]);
  expect(test.review).toHaveBeenCalledTimes(mode === "stale" ? 0 : 1);
  if (mode === "stale") expect(test.fixture.readBinary).not.toHaveBeenCalled();
});

it("maps both conflicting segments to the frozen notes using UTF-16 columns", async () => {
  const { parts, files } = await host(["😀\r\ntag", "😀tag"]);
  const paths = files.map(file => file.path);
  expect(conflictPositions(parts, paths, {
    source: { ...sample.source, encoding: "utf-8", coordinate_system: "unicode_code_point", offset_base: 0, range_end: "exclusive" },
    locations: [
      { segment_id: "s1", range: { start: 3, end: 6 } },
      { segment_id: "s2", range: { start: 9, end: 12 } },
    ],
  })).toEqual(["note0/source.md:2:1", "note1/source.md:1:3"]);
});

it("preserves a verified fence location without exposing the server message or reading attachments", async () => {
  const test = await scenario("fence");
  await expect(test.run()).rejects.toMatchObject({
    code: "segment_unclosed_fence", message: "DocWen rejected the operation.",
    segmentEvidence: { locations: [{ segment_id: "s2", range: { start: 12, end: 16 } }] },
  });
  expect(test.fixture.readBinary).not.toHaveBeenCalled();
  expect(test.executions).toHaveLength(0);
});

it.each(["Progress 100%", "翻译稿 60%", "No%2Ffolder"])(
  "binds a literal Wiki target %s and a percent-bearing image across both plans", async note => {
    const test = await scenario("ok", note);
    await test.run();
    expect(test.executions).toEqual(["analyze.markdown_source.resources", "convert.markdown_bound.to_docx"]);
    expect(test.plans[1].inputs.slice(1).map(input => input.logical_path)).toEqual(["note1/100%.png"]);
    expect(test.plans[1].options.resource_bindings).toMatchObject({
      items: [
        { id: "r1", href: "obsidian://open?vault=Test%20Vault&file=" + encodeURIComponent("note0/" + note + ".md") },
        { id: "r2", input_id: "input.linked_resource.2" },
      ],
    });
  },
);

it("gets the explicit numbering scheme name inside the existing 2.1 session", async () => {
  const test = await scenario("scheme");
  await test.run();
  expect(test.review).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.anything(),
    expect.objectContaining({ id: "gongwen_standard", name: "Official headings" }));
  expect(test.create).toHaveBeenCalledOnce();
});

async function combine(texts: string[], mode = "ok", corrupt = false) {
  const { ExportActions } = await import("../src/actions/export-actions");
  const { DocWenCapabilityService } = await import("../src/docwen/capability-service");
  const { DEFAULT_SETTINGS } = await import("../src/settings-model");
  const test = await scenario(mode, undefined, texts);
  const { client, fixture } = test;
  if (corrupt) writeFileSync(path.join(fixture.root, fixture.files[1].path), Buffer.from([0xff]));
  dialogs.folder = fixture.root;
  dialogs.confirm.mockClear();
  const actions = new ExportActions(fixture.app, client, new DocWenCapabilityService(client), () => DEFAULT_SETTINGS, {
    presentWarnings: vi.fn(), presentCompletion: vi.fn(),
    run: async (_key: unknown, _message: string, action: (lease: unknown) => Promise<void>) =>
      action({ signal: fixture.controller.signal, isCurrent: () => true }),
  } as never);
  const run = () => actions.combine(fixture.files);
  return { ...test, run, actions };
}

it.each([
  ["first", ["", "# A"]],
  ["middle", ["# A", "", "# B"]],
  ["last", ["# A", ""]],
  ["maximum", Array.from({ length: 256 }, (_, i) => i % 2 ? "# 😀" : "")],
] as const)("combines notes with empty segments (%s) in exactly two Machine sessions", async (_, texts) => {
  const test = await combine([...texts]);
  await test.run();
  expect(test.create).toHaveBeenCalledTimes(2);
  expect(test.calls).not.toContain("file/inspect");
  expect(test.calls.slice(0, 5)).toEqual(["initialize", "capability/list", "resource/list", "initialize", "capability/list"]);
  expect(test.executions).toEqual(["analyze.markdown_source.resources", "convert.markdown_bound.to_docx"]);
  expect(dialogs.confirm).toHaveBeenCalledOnce();
  let offset = 0;
  const segments = texts.map((text, index) => {
    const start = offset;
    const end = start + [...text].length;
    offset = end + 2;
    return { id: "s" + (index + 1), range: { start, end }, sha256: digest(Buffer.from(text)) };
  });
  for (const plan of test.plans) {
    expect(plan.options.source_segments).toEqual(segments);
    expect(plan.inputs[0].sha256).toBe(digest(Buffer.from(texts.join("\n\n"))));
  }
}, 20_000);

it("rejects invalid UTF-8 before starting the combined analysis", async () => {
  const test = await combine(["", "x"], "ok", true);
  await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
  expect(test.create).toHaveBeenCalledTimes(1);
  expect(test.plans).toHaveLength(0);
});

it("requires both 2.1 capabilities before choosing a collection template", async () => {
  const test = await combine(["", "# B"], "missing");
  await expect(test.run()).rejects.toMatchObject({ code: "cli_incompatible_version" });
  expect(test.calls).toEqual(["initialize", "capability/list"]);
  expect(test.fixture.readBinary).not.toHaveBeenCalled();
});

it("refuses an oversized closed Markdown note before discovery or staging for Word", async () => {
  const { fixture, actions, create } = await combine(["x"]);
  fixture.files[0].stat.size = 100 * 1024 * 1024;
  await expect(actions.toDocx(fixture.files[0])).rejects.toMatchObject({
    code: "vault_input_invalid", details: { exportLimit: "source" },
  });
  expect(fixture.readBinary).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it("reserves the two LF bytes and charges actual UTF-8 bytes before reading the next segment", async () => {
  const { run, fixture, create, plans } = await combine(["中", "x"]);
  fixture.files[0].stat.size = 1;
  fixture.files[1].stat.size = 32 * 1024 * 1024 - 4;
  await expect(run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { exportLimit: "source" } });
  expect(fixture.readBinary).not.toHaveBeenCalledWith(fixture.files[1]);
  expect(create).toHaveBeenCalledTimes(1);
  expect(plans).toHaveLength(0);
});
