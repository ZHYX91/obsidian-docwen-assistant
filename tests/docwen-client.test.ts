import { createHash } from "node:crypto";
import { createReadStream, realpathSync } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { atomicCommitBundle } from "../src/docwen/output-files";
import { DocWenClient, LocalCliError } from "../src/docwen";
import {
  INPUT_HANDLE_LIMITS,
  mediaTypeForPath,
  sourceKindForPath,
  PROOFREAD_REPORT_LIMIT_BYTES,
} from "../src/docwen/client";
import type {
  DocWenMachineClient,
  MachineCapability,
  MachineTaskRequest,
  ValidatedArtifactBundle,
} from "../src/docwen";
import { FileUsers, retainOwner } from "../src/docwen/machine-recovery";
import { getFailureWarnings } from "../src/docwen/operation-outcome";

const roots: string[] = [];

vi.mock("obsidian", () => ({ MarkdownView: class MarkdownView {}, TFile: class TFile {} }));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, createReadStream: vi.fn(fs.createReadStream) };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: vi.fn(fs.copyFile), rm: vi.fn(fs.rm) };
});

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function temporaryRoot(): Promise<string> {
  const root = realpathSync.native(await mkdtemp(path.join(tmpdir(), "docwen-assistant-test-")));
  roots.push(root);
  return root;
}

function inspection(filePath: string, format = "markdown") {
  const mediaType = format === "rtf" ? "application/rtf" : format === "markdown"
    ? "text/markdown"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return {
    file_path: filePath,
    content_sha256: "a".repeat(64),
    size_bytes: 1,
    decision: "allow",
    supported_actions: ["inspect", "convert", "validate", "number markdown"],
    declared_format: format,
    detected_format: format,
    warning_code: "",
    reason_code: "",
    workflow_category: format === "markdown" ? "markdown" : "document",
    media_type: mediaType,
  };
}

function sourceInput(filePath: string) {
  return {
    path: filePath,
    kind: "document" as const,
    role: "source" as const,
    logicalPath: "notes/note.md",
    mediaType: "text/markdown",
  };
}

function bundleFor(
  taskId: string,
  artifactPath: string,
  mediaType: string,
  kind: "document" | "resource" = "document",
  bytes = Buffer.from("fixture"),
): ValidatedArtifactBundle {
  return {
    schema: "docwen.artifact_bundle.v3",
    bundle_id: "bundle.1",
    task_id: taskId,
    producer: { name: "DocWen", product_version: "0.10.0", machine_protocol: "docwen.machine.v2" },
    layout_schema: "docwen.artifact_layout.v1",
    artifacts: [{
      artifact_id: "artifact.1",
      kind,
      locator: path.basename(artifactPath),
      logical_path: path.basename(artifactPath),
      suggested_name: path.basename(artifactPath),
      media_type: mediaType,
      size_bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      absolutePath: realpathSync.native(artifactPath),
    }],
    entries: [{
      artifact_id: "artifact.1",
      role: kind === "resource" ? "supplementary" : "primary",
      ordinal: 0,
      preferred: true,
    }],
    relations: [],
  };
}

async function groupedDocxBundle(taskId: string, artifactPath: string): Promise<ValidatedArtifactBundle> {
  const bundle = bundleFor(taskId, artifactPath, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const node = "note_20260907_180000_fromMd";
  bundle.layout_schema = "docwen.document_node.v1";
  bundle.artifacts[0]!.logical_path = `${node}/${node}.docx`;
  bundle.artifacts[0]!.suggested_name = `${node}.docx`;
  return bundle;
}

function bundleWithRelated(
  primaryPath: string,
  primaryBytes: Buffer,
  relatedPath: string,
  relatedBytes: Buffer,
): ValidatedArtifactBundle {
  return {
    schema: "docwen.artifact_bundle.v3",
    bundle_id: "bundle.related",
    task_id: "task.related",
    producer: { name: "DocWen", product_version: "0.10.0", machine_protocol: "docwen.machine.v2" },
    layout_schema: "docwen.artifact_layout.v1",
    artifacts: [
      {
        artifact_id: "artifact.primary",
        kind: "document",
        locator: path.basename(primaryPath),
        logical_path: path.basename(primaryPath),
        suggested_name: path.basename(primaryPath),
        media_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size_bytes: primaryBytes.length,
        sha256: createHash("sha256").update(primaryBytes).digest("hex"),
        absolutePath: realpathSync.native(primaryPath),
      },
      {
        artifact_id: "artifact.related",
        kind: "resource",
        locator: path.basename(relatedPath),
        logical_path: path.basename(relatedPath),
        suggested_name: "image.png",
        media_type: "image/png",
        size_bytes: relatedBytes.length,
        sha256: createHash("sha256").update(relatedBytes).digest("hex"),
        absolutePath: realpathSync.native(relatedPath),
      },
    ],
    entries: [
      { artifact_id: "artifact.primary", role: "primary", ordinal: 0, preferred: true },
      { artifact_id: "artifact.related", role: "supplementary", ordinal: 1, preferred: false },
    ],
    relations: [],
  };
}

async function transactionResidue(root: string): Promise<string[]> {
  return (await readdir(root)).filter((name) =>
    name.startsWith(".docwen-") || (name.includes(".docwen-") && name.endsWith(".bak")));
}

function machine(query: ReturnType<typeof vi.fn>, runTask = vi.fn()): DocWenMachineClient {
  const executeQuery = query as unknown as DocWenMachineClient["query"];
  return {
    query,
    runTask: async (request: Parameters<DocWenMachineClient["runTask"]>[0], signal?: AbortSignal) =>
      runTask(typeof request === "function" ? await request((method, params) => executeQuery(method, params, signal)) : request, signal),
    locale: () => "en_US",
    dispose: vi.fn(),
  } as unknown as DocWenMachineClient;
}

function conversionCapability(): MachineCapability {
  return {
    capability_id: "convert.markdown.to_docx", operation: "convert",
    input_shape: {
      slots: [
        { role: "neutral_document", kind: "document", media_types: ["application/vnd.docwen.resolved-document+json"], min_items: 1, max_items: 1 },
        { role: "numbering_export_plan", kind: "resource", media_types: ["application/vnd.docwen.numbering-export-plan+json"], min_items: 1, max_items: 1 },
      ], undeclared_roles: "reject",
    },
    output_media_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    output_shape: { cardinality: "one", artifact_kinds: ["document"], relation_types: [], atomic_bundle: true },
    options_schema: { type: "object", properties: { template_name: { type: "string" }, heading_merge_mode: { type: "string", enum: ["always", "never"] } }, additionalProperties: false },
    availability: "available", dependencies: [], limitations: [],
  };
}

function conversionQuery(file: string, capability = conversionCapability(), format = "markdown") {
  return vi.fn(async (method: string) => {
    if (method === "file/inspect") return inspection(file, format);
    if (method === "capability/list") return { capabilities: [capability] };
    throw new Error(`Unexpected query: ${method}`);
  });
}

describe("DocWenClient Machine semantics", () => {
  it.each([
    [true, false], [false, false], [true, true],
  ])("sends Word proofreading through the selected capability (prepared=%s, plain=%s)", async (prepared, plain) => {
    const root = await temporaryRoot();
    const source = path.join(root, "note.md");
    const content = plain ? "Ordinary paragraph." : "# Unchanged source";
    await writeFile(source, content);
    const proofread = { enable_symbol_pairing: true, enable_symbol_correction: false, enable_typos_rule: true, enable_sensitive_word: false };
    const capability: MachineCapability = {
      ...conversionCapability(), capability_id: "convert.markdown_source.to_docx",
      input_shape: { slots: [{ role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1, max_items: 1 }], undeclared_roles: "reject" },
      options_schema: { properties: { proofread: { type: "object", additionalProperties: false,
        properties: Object.fromEntries(Object.keys(proofread).map((key) => [key, { type: "boolean" }])) } } },
    };
    const query = plain ? vi.fn(async (_method: string) => ({
      ...inspection(source), detected_format: "txt", decision: "allow_with_warning", warning_code: "FILE_FORMAT_COMPATIBLE_TEXT",
    })) : conversionQuery(source, capability);
    const runTask = vi.fn(async (request: MachineTaskRequest) => {
      expect(request.capability_id).toBe("convert.markdown_source.to_docx");
      expect(request.options).toEqual({ proofread });
      throw new Error("captured document-proofreading plan");
    });
    const transport = machine(query, runTask);
    await expect(new DocWenClient(transport).convert({
      inputs: [sourceInput(source)], target: "docx", checks: ["typo", "punct"], outputDirectory: root,
      ...(prepared ? { selectedCapability: capability } : {}),
    })).rejects.toThrow("captured document-proofreading plan");
    expect(runTask).toHaveBeenCalledOnce();
    expect(query.mock.calls.map(([method]) => method)).toEqual(prepared ? ["file/inspect"] : ["file/inspect", "capability/list"]);
    expect(await readFile(source, "utf8")).toBe(content);
    expect(await readdir(root)).toEqual(["note.md"]);
  });

  it.each([true, false])("keeps Arabic display language out of conversion options (%s)", async (supportsLocale) => {
    const root = await temporaryRoot();
    const source = path.join(root, "عربي.md");
    await writeFile(source, "# مرحبا");
    const capability: MachineCapability = {
      ...conversionCapability(), capability_id: "convert.markdown_source.to_docx",
      input_shape: { slots: [{ role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1, max_items: 1 }], undeclared_roles: "reject" },
      options_schema: { properties: supportsLocale ? { locale: { type: "string", enum: ["ar_SA"] } } : {} },
    };
    const runTask = vi.fn(async (request: MachineTaskRequest) => {
      expect(request.options).toEqual({});
      throw new Error("captured language-independent plan");
    });
    const transport = machine(conversionQuery(source, capability), runTask);
    vi.spyOn(transport, "locale").mockReturnValue("ar_SA");
    await expect(new DocWenClient(transport).convert({
      inputs: [sourceInput(source)], target: "docx", outputDirectory: root,
    })).rejects.toThrow("captured language-independent plan");
    expect(runTask).toHaveBeenCalledOnce();
  });

  it.each([
    ["pdf", "application/pdf"],
    ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["png", "image/png"],
    ["tiff", "image/tiff"],
  ])("submits an actual %s Vault snapshot through conversion and publication", async (extension, mediaType) => {
    const { VaultReadSnapshot } = await import("../src/host/vault-read-snapshot");
    const root = await temporaryRoot();
    const original = Buffer.from("snapshot bytes");
    const file = { path: `inputs/source.${extension}`, extension };
    const app = {
      workspace: { getLeavesOfType: () => [] },
      vault: { getFileByPath: (filePath: string) => filePath === file.path ? file : null, readBinary: async () => Uint8Array.from(original).buffer },
    };
    const capability: MachineCapability = {
      ...conversionCapability(), capability_id: "convert.resource.to_markdown",
      input_shape: { slots: [{ role: "source", kind: "resource", media_types: [mediaType], min_items: 1, max_items: 1 }], undeclared_roles: "reject" },
      output_media_types: ["text/markdown"], options_schema: { type: "object", properties: {}, additionalProperties: false },
    };
    await new VaultReadSnapshot(app as never).run(
      file as never,
      new AbortController().signal,
      async (snapshot) => {
        const query = vi.fn(async () => ({
          ...inspection(snapshot.sourceInput.path), declared_format: extension, detected_format: extension,
          media_type: mediaType, size_bytes: original.length,
          content_sha256: createHash("sha256").update(original).digest("hex"),
        }));
        const runTask = vi.fn(async (request: MachineTaskRequest) => {
          expect(request.inputs).toHaveLength(1);
          expect(request.inputs[0]).toMatchObject({ kind: "resource", role: "source", media_type: mediaType });
          expect(await readFile(snapshot.sourceInput.path)).toEqual(original);
          const artifact = path.join(request.output.staging_root.path, "result.md");
          const bytes = Buffer.from("# Converted\n");
          await writeFile(artifact, bytes);
          const bundle = bundleFor("snapshot-task", artifact, "text/markdown", "document", bytes);
          bundle.layout_schema = "docwen.document_node.v1";
          bundle.artifacts[0].logical_path = "result/result.md";
          return { taskId: "snapshot-task", plan: {}, bundle, diagnostics: [], metrics: {} };
        });
        const result = await new DocWenClient(machine(query, runTask)).convert({
          inputs: [snapshot.sourceInput], target: "md", selectedCapability: capability, outputDirectory: root,
        });
        expect(runTask).toHaveBeenCalledTimes(1);
        expect(await readFile(result.output, "utf8")).toBe("# Converted\n");
      },
    );
  });

  it.each([false, true])("executes a discovered legacy Word optimizer with its own capability and options (prepared=%s)", async (prepared) => {
    const root = await temporaryRoot();
    const source = path.join(root, "letter.rtf");
    await writeFile(source, "RTF fixture");
    const optimized: MachineCapability = {
      ...conversionCapability(), capability_id: "opaque.gongwen", operation: "transform", optimization_id: "gongwen",
      input_shape: { slots: [{ role: "source", kind: "document", media_types: ["application/rtf"], min_items: 1, max_items: 1 }], undeclared_roles: "reject" },
      output_media_types: ["text/markdown"],
      options_schema: { type: "object", properties: { recognize_text: { type: "boolean" }, preserve_resources: { type: "boolean" } }, additionalProperties: false },
    };
    const query = conversionQuery(source, optimized, "rtf");
    const runTask = vi.fn(async (request: MachineTaskRequest) => {
      const artifactPath = path.join(request.output.staging_root.path, "letter.md");
      const bytes = Buffer.from("# Optimized\n");
      await writeFile(artifactPath, bytes);
      const bundle = bundleFor("task.1", artifactPath, "text/markdown", "document", bytes);
      bundle.layout_schema = "docwen.document_node.v1";
      bundle.artifacts[0].logical_path = "letter-result/letter.md";
      return {
        taskId: "task.1",
        plan: {},
        bundle,
        diagnostics: [{ severity: "warning", code: "audit.conversion_loss", message: "sensitive source detail" }],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(query, runTask));
    const result = await client.convert({
      inputs: [{ path: source, kind: "document", role: "source", logicalPath: "letters/source.rtf", mediaType: "application/rtf" }],
      target: "md", optimization: "gongwen", enableOcr: true, extractImages: false,
      ...(prepared ? { selectedCapability: optimized, capabilityId: optimized.capability_id } : {}),
      ocrPlacement: "main_md", outputDirectory: root,
    });
    expect(runTask.mock.calls[0][0]).toMatchObject({ capability_id: "opaque.gongwen", options: { recognize_text: true, preserve_resources: false } });
    expect(runTask.mock.calls[0][0].options).not.toHaveProperty("ocr_placement");
    expect(query.mock.calls.map(([method]) => method)).toEqual(prepared ? ["file/inspect"] : ["file/inspect", "capability/list"]);
    expect(await readFile(result.output, "utf8")).toBe("# Optimized\n");
    expect(result.diagnostics).toEqual([
      { severity: "warning", code: "audit.conversion_loss", message: "sensitive source detail" },
    ]);
    expect(await readFile(source, "utf8")).toBe("RTF fixture");
  });

  it.each(["unknown", "unavailable", "ordinary", "wrong-input", "ambiguous"])("rejects %s optimizer without publishing or falling back", async (reason) => {
    const root = await temporaryRoot();
    const source = path.join(root, "letter.rtf");
    await writeFile(source, "RTF fixture");
    const optimized: MachineCapability = {
      ...conversionCapability(), capability_id: "opaque", operation: "transform", optimization_id: "gongwen",
      input_shape: { slots: [{ role: "source", kind: "document", media_types: ["application/rtf"], min_items: 1, max_items: 1 }], undeclared_roles: "reject" },
      output_media_types: ["text/markdown"],
    };
    if (reason === "unavailable") optimized.availability = "unavailable";
    if (reason === "ordinary") { optimized.operation = "convert"; delete optimized.optimization_id; }
    if (reason === "wrong-input") optimized.input_shape.slots[0].media_types = ["application/pdf"];
    const query = vi.fn(async (method: string) => method === "file/inspect" ? inspection(source, "rtf") : {
      capabilities: [optimized, ...(reason === "ambiguous" ? [{ ...optimized, capability_id: "second" }] : [])],
    });
    const runTask = vi.fn();
    const client = new DocWenClient(machine(query, runTask));
    await expect(client.convert({ inputs: [{ path: source, kind: "document", role: "source", logicalPath: "letter.rtf" }], target: "md", optimization: reason === "unknown" ? "missing" : "gongwen", outputDirectory: root }))
      .rejects.toMatchObject({ code: "cli_invalid_envelope" });
    expect(runTask).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual(["letter.rtf"]);
  });

  it.each([
    { optimization_id: "gongwen", operation: "convert" },
    { optimization_id: "", operation: "transform" },
    { optimization_id: null, operation: "transform" },
  ])("rejects malformed optimizer metadata: %j", async (change) => {
    const query = vi.fn().mockResolvedValue({ capabilities: [{ ...conversionCapability(), ...change }] });
    await expect(new DocWenClient(machine(query)).runtimeCapabilities()).rejects.toMatchObject({ code: "cli_invalid_envelope" });
  });

  it("maps resource queries through Machine without GUI control", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({
        kind: "templates",
        resources: [
          {
            id: `template.docx.${"a".repeat(64)}`,
            name: "Standard",
            description: "",
            target: "docx",
            origin: "builtin",
            is_default: true,
          },
        ],
      });
    const client = new DocWenClient(machine(query));

    await expect(client.templates("docx")).resolves.toEqual([
      {
        id: `template.docx.${"a".repeat(64)}`,
        name: "Standard",
        target: "docx",
        description: undefined,
        origin: "builtin",
        isDefault: true,
      },
    ]);
    expect(query.mock.calls).toEqual([
      ["resource/list", { kind: "templates", locale: "en_US", target: "docx" }, undefined],
    ]);
  });

  it.each([
    ["origin", undefined], ["origin", "local"], ["is_default", undefined], ["is_default", "false"],
    ["id", "Standard"], ["target", "odt"], ["target", "xlsx"],
    ["description", undefined], ["description", 42], ["consumer_private", true],
  ])("rejects malformed template %s metadata", async (field, value) => {
    const item = { id: `template.docx.${"a".repeat(64)}`, name: "Standard", description: "", target: "docx", origin: "builtin", is_default: false, [field as string]: value };
    const client = new DocWenClient(machine(vi.fn().mockResolvedValue({ kind: "templates", resources: [item] })));
    await expect(client.templates("docx")).rejects.toMatchObject({ code: "cli_invalid_envelope" });
  });

  it("keeps template server order and rejects ambiguous identities/defaults", async () => {
    const first = { id: `template.docx.${"b".repeat(64)}`, name: "Standard", description: "", target: "docx", origin: "custom", is_default: true };
    const second = { ...first, id: `template.docx.${"a".repeat(64)}`, origin: "builtin", is_default: false };
    const query = vi.fn().mockResolvedValue({ kind: "templates", resources: [first, second] });
    const client = new DocWenClient(machine(query));
    expect((await client.templates("docx")).map((item) => item.id)).toEqual([first.id, second.id]);
    query.mockResolvedValue({ kind: "templates", resources: [first, first] });
    await expect(client.templates()).rejects.toMatchObject({ code: "cli_invalid_envelope" });
    query.mockResolvedValue({ kind: "templates", resources: [first, { ...second, is_default: true }] });
    await expect(client.templates()).rejects.toMatchObject({ code: "cli_invalid_envelope" });
  });

  it("parses only D2 capability input_shape slots", async () => {
    const query = vi.fn().mockResolvedValue({
      capabilities: [{
        capability_id: "convert.markdown.to_docx",
        operation: "convert",
        input_shape: {
          slots: [
            { role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1 },
            { role: "linked_resource", kind: "resource", media_types: ["image/png"], min_items: 0 },
          ],
          undeclared_roles: "reject",
        },
        output_media_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
        output_shape: { cardinality: "one", artifact_kinds: ["document"], relation_types: [], atomic_bundle: true },
        options_schema: {},
        availability: "available",
        dependencies: [],
        limitations: [],
      }],
    });
    const client = new DocWenClient(machine(query));

    await expect(client.runtimeCapabilities()).resolves.toMatchObject({
      capabilities: [{ input_shape: { undeclared_roles: "reject" } }],
    });

    query.mockResolvedValueOnce({
      capabilities: [{
        capability_id: "convert.markdown.to_docx",
        operation: "convert",
        input_media_types: ["text/markdown"],
        input_shape: { slots: [{ role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1 }], undeclared_roles: "reject" },
        output_media_types: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
        output_shape: { cardinality: "one", artifact_kinds: ["document"], relation_types: [], atomic_bundle: true },
        options_schema: {}, availability: "available", dependencies: [], limitations: [],
      }],
    });
    await expect(client.runtimeCapabilities()).rejects.toMatchObject({ code: "cli_invalid_envelope" });
  });

  it.each([false, true])("isolates discovery even when Machine rejects the request (%s)", async (fails) => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    let snapshotPath = "";
    const rejection = new Error("Machine inspection failed");
    const query = vi.fn(async (_method: string, params: { input: { locator: { path: string } } }) => {
      snapshotPath = params.input.locator.path;
      expect(snapshotPath).not.toBe(input);
      expect(path.dirname(snapshotPath)).not.toBe(root);
      expect(await readFile(snapshotPath, "utf8")).toBe("# note\n");
      if (fails) throw rejection;
      return inspection(snapshotPath);
    });
    const client = new DocWenClient(machine(query));

    if (fails) {
      await expect(client.inspect(input)).rejects.toBe(rejection);
    } else {
      await expect(client.inspect(input)).resolves.toMatchObject({
        detectedFormat: "markdown",
        mediaType: "text/markdown",
      });
    }
    expect(snapshotPath).not.toBe("");
    expect(query.mock.calls[0]![0]).toBe("file/inspect");
    expect(query.mock.calls[0]![1].input).toMatchObject({
      locator: { kind: "local_path", path: snapshotPath },
      logical_path: "note.md",
      size_bytes: 7,
      sha256: createHash("sha256").update("# note\n").digest("hex"),
    });
    await expect(lstat(path.dirname(snapshotPath))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(input, "utf8")).toBe("# note\n");
  });

  it.each([false, true])("reports snapshot cleanup failure without hiding inspection failure (%s)", async (fails) => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    const incompatible = new LocalCliError("cli_incompatible_version", "Unsupported Machine version");
    const rejectedCleanup = Object.assign(new Error("Synthetic cleanup failure"), { code: "EPERM" });
    let retainedCopy = "";
    const query = vi.fn(async (_method: string, params: { input: { locator: { path: string } } }) => {
      retainedCopy = params.input.locator.path;
      roots.push(path.dirname(retainedCopy));
      vi.mocked(rm).mockRejectedValueOnce(rejectedCleanup);
      if (fails) throw incompatible;
      return inspection(retainedCopy);
    });
    const client = new DocWenClient(machine(query));

    const result = await client.inspect(input).catch((error: unknown) => error);

    if (fails) expect(result).toBe(incompatible);
    else expect(result).toMatchObject({ code: "cli_cleanup_failed" });
    expect(getFailureWarnings(result)).toEqual([
      { code: "input_cleanup_failed", phase: "cleanup", detailCode: "EPERM" },
    ]);
    expect(await readFile(retainedCopy, "utf8")).toBe("# note\n");
    await expect(client.shutdownInspections()).resolves.toBe("settled");
    await expect(lstat(path.dirname(retainedCopy))).rejects.toMatchObject({ code: "ENOENT" });
    expect(client.shutdownInspections()).toBeNull();
    expect(await readFile(input, "utf8")).toBe("# note\n");
  });

  it("reports persistent failure for one retained directory and can recover on a later retry", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    const { rm: actualRemove } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let snapshot = "";
    let denyCleanup = true;
    let attempts = 0;
    vi.mocked(rm).mockImplementation(async (target, options) => {
      if (snapshot && target === snapshot) {
        attempts++;
        if (denyCleanup) throw Object.assign(new Error("Synthetic locked directory"), { code: "EPERM" });
      }
      return actualRemove(target, options);
    });
    const client = new DocWenClient(machine(vi.fn(async (_method, params: { input: { locator: { path: string } } }) => {
      snapshot = params.input.locator.path;
      roots.push(path.dirname(snapshot));
      return inspection(snapshot);
    })));
    try {
      await expect(client.inspect(input)).rejects.toMatchObject({
        code: "cli_cleanup_failed", details: { cleanupState: "confirmed" },
      });
      await expect(client.shutdownInspections()).resolves.toBe("cleanup_failed");
      expect(attempts).toBe(2);
      expect(await readFile(snapshot, "utf8")).toBe("# note\n");
      denyCleanup = false;
      await expect(client.shutdownInspections()).resolves.toBe("settled");
      expect(attempts).toBe(3);
      await expect(lstat(path.dirname(snapshot))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      vi.mocked(rm).mockImplementation(actualRemove);
      client.dispose();
    }
  });

  it.each([false, true])("cleans up an active inspection on disposal with persistent rm failure=%s", async persistent => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    const original = "# note\n";
    await writeFile(input, original, "utf8");
    const { rm: actualRemove } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let snapshot = "";
    let attempts = 0;
    let reportSnapshot!: (signal?: AbortSignal) => void;
    const staged = new Promise<AbortSignal | undefined>(resolve => { reportSnapshot = resolve; });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(rm).mockImplementation(async (target, options) => {
      if (target === snapshot) {
        attempts++;
        if (attempts === 1 || persistent) throw Object.assign(new Error("Synthetic locked inspection copy"), { code: "EPERM" });
      }
      return actualRemove(target, options);
    });
    const client = new DocWenClient(machine(vi.fn(async (
      _method, params: { input: { locator: { path: string } } }, signal?: AbortSignal,
    ) => {
      snapshot = params.input.locator.path;
      roots.push(path.dirname(snapshot));
      reportSnapshot(signal);
      await held;
      signal?.throwIfAborted();
      return inspection(snapshot);
    })));
    const inspected = client.inspect(input).catch((error: unknown) => error);
    try {
      const signal = await staged;
      expect(await readFile(snapshot, "utf8")).toBe(original);
      const settling = client.dispose();
      expect(signal?.aborted).toBe(true);
      expect(client.dispose()).toBeNull();
      const settled = vi.fn();
      const finished = settling?.then(settled);
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();
      release();

      const result = await inspected;
      expect(result).toMatchObject({ name: "AbortError" });
      expect(getFailureWarnings(result)).toEqual([
        { code: "input_cleanup_failed", phase: "cleanup", detailCode: "EPERM" },
      ]);
      await finished;
      expect(settled).toHaveBeenCalledExactlyOnceWith(persistent ? "cleanup_failed" : "settled");
      expect(attempts).toBe(2);
      if (persistent) expect(await readFile(snapshot, "utf8")).toBe(original);
      else await expect(lstat(path.dirname(snapshot))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(input, "utf8")).toBe(original);
    } finally {
      release();
      await inspected;
      vi.mocked(rm).mockImplementation(actualRemove);
      client.dispose();
    }
  });

  it.each(["replacement directory", "foreign file"])("preserves a %s in a retained inspection path", async kind => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    let snapshot = "";
    const client = new DocWenClient(machine(vi.fn(async (_method, params: { input: { locator: { path: string } } }) => {
      snapshot = params.input.locator.path;
      roots.push(path.dirname(snapshot));
      vi.mocked(rm).mockRejectedValueOnce(new Error("Synthetic first removal failure"));
      return inspection(snapshot);
    })));
    await expect(client.inspect(input)).rejects.toMatchObject({ code: "cli_cleanup_failed" });
    const directory = path.dirname(snapshot);
    if (kind === "replacement directory") {
      const moved = directory + "-moved";
      await rename(directory, moved);
      roots.push(moved);
      await mkdir(directory);
    }
    const foreign = path.join(directory, "unrelated.txt");
    await writeFile(foreign, "foreign bytes", "utf8");

    await expect(client.shutdownInspections()).resolves.toBe("cleanup_failed");
    expect(await readFile(foreign, "utf8")).toBe("foreign bytes");
    expect(await readFile(input, "utf8")).toBe("# note\n");
    client.dispose();
  });

  it.each(["unchanged", "replaced"])("retains a task tree and rechecks its identity before late cleanup (%s)", async mode => {
    const root = await temporaryRoot();
    const input = path.join(root, "input.md");
    await writeFile(input, "# title\n", "utf8");
    let release!: (confirmed: boolean) => void;
    const stopped = new Promise<boolean>(resolve => { release = resolve; });
    const failure = retainOwner(new LocalCliError("cli_cleanup_failed", "Unconfirmed."), stopped, new FileUsers());
    let directory = "";
    const client = new DocWenClient(machine(vi.fn(), vi.fn(async (request: MachineTaskRequest) => {
      directory = path.dirname(request.output.staging_root.path);
      roots.push(directory);
      await writeFile(path.join(request.output.staging_root.path, "partial"), "owned");
      throw failure;
    })));
    await expect(client.numberMarkdown(input, path.join(root, "result.md"), "add", "gongwen_standard")).rejects.toBe(failure);
    expect(await readdir(directory)).toHaveLength(1);
    if (mode === "replaced") {
      const moved = directory + "-moved";
      await rename(directory, moved);
      roots.push(moved);
      await mkdir(directory);
      await writeFile(path.join(directory, "foreign"), "keep");
    }
    release(true);
    if (mode === "replaced") {
      await vi.waitFor(() => expect(getFailureWarnings(failure)).toContainEqual(expect.objectContaining({ code: "task_cleanup_failed" })));
      expect(await readFile(path.join(directory, "foreign"), "utf8")).toBe("keep");
    } else {
      await vi.waitFor(async () => { await expect(lstat(directory)).rejects.toMatchObject({ code: "ENOENT" }); });
    }
  });

  it("never treats lost ownership as a late exit on retry or shutdown", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# retained\n");
    const failure = retainOwner(new LocalCliError("cli_cleanup_failed", "Lost."), Promise.resolve(false), new FileUsers());
    let snapshot = "";
    const client = new DocWenClient(machine(vi.fn(async (_method, params: { input: { locator: { path: string } } }) => {
      snapshot = params.input.locator.path;
      roots.push(path.dirname(snapshot));
      throw failure;
    })));
    await expect(client.inspect(input)).rejects.toBe(failure);
    await expect(client.shutdownInspections()).resolves.toBe("cleanup_failed");
    await expect(client.shutdownInspections()).resolves.toBe("cleanup_failed");
    expect(await readFile(snapshot, "utf8")).toBe("# retained\n");
  });

  it("keeps inspection bytes through shutdown until the original owner confirms late exit", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    let release!: (confirmed: boolean) => void;
    const stopped = new Promise<boolean>(resolve => { release = resolve; });
    const failure = retainOwner(new LocalCliError("cli_cleanup_failed", "Synthetic unconfirmed process cleanup."), stopped, new FileUsers());
    let snapshot = "";
    const client = new DocWenClient(machine(vi.fn(async (_method, params: { input: { locator: { path: string } } }) => {
      snapshot = params.input.locator.path;
      throw failure;
    })));
    await expect(client.inspect(input)).rejects.toBe(failure);
    roots.push(path.dirname(snapshot));
    await expect(client.shutdownInspections()).resolves.toBe("cleanup_failed");
    expect(await readFile(snapshot, "utf8")).toBe("# note\n");
    release(true);
    await vi.waitFor(async () => { await expect(lstat(path.dirname(snapshot))).rejects.toMatchObject({ code: "ENOENT" }); });
    expect(client.shutdownInspections()).toBeNull();
  });

  it("bounds shutdown while a temporary inspection copy is staged before starting Machine", async () => {
    const root = await temporaryRoot();
    const source = path.join(root, "note.md");
    await writeFile(source, "# note\n", "utf8");
    const { copyFile: actualCopy } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let reportSnapshot!: (target: string) => void;
    const staged = new Promise<string>(resolve => { reportSnapshot = resolve; });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(copyFile).mockImplementationOnce(async (input, output, mode) => {
      await actualCopy(input, output, mode);
      const target = String(output);
      roots.push(path.dirname(target));
      reportSnapshot(target);
      await held;
    });
    const query = vi.fn();
    const client = new DocWenClient(machine(query));
    const stopped = expect(client.inspect(source)).rejects.toMatchObject({ code: "cli_cancelled" });
    try {
      const snapshot = await staged;
      await expect(client.shutdownInspections(1)).resolves.toBe("deadline_exceeded");
      await expect(client.inspect(source)).rejects.toMatchObject({ code: "cli_cancelled" });
      expect(await readFile(snapshot, "utf8")).toBe("# note\n");
      expect(query).not.toHaveBeenCalled();

      const settling = client.shutdownInspections();
      release();
      await stopped;
      await expect(settling).resolves.toBe("settled");
      await expect(lstat(path.dirname(snapshot))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(source, "utf8")).toBe("# note\n");
      expect(query).not.toHaveBeenCalled();
      expect(client.shutdownInspections()).toBeNull();
    } finally {
      release();
      client.dispose();
    }
  });

  it("uses inspected format for capability matching while declaring the input extension", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "presentation.DOC");
    await writeFile(input, "fixture");
    const query = vi.fn().mockResolvedValue(inspection(input, "ppt"));
    const client = new DocWenClient(machine(query));
    await expect(client.inspect(input)).resolves.toMatchObject({
      detectedFormat: "ppt",
      mediaType: "application/vnd.ms-powerpoint",
    });
    expect(query.mock.calls[0]![1].input.media_type).toBe("application/msword");
    for (const file of ["notes.unknown", "notes.constructor", "notes.__proto__"]) {
      expect(mediaTypeForPath(file)).toBe("application/octet-stream");
      expect(sourceKindForPath(file)).toBe("resource");
    }
  });

  it("honors cancellation before hashing a local input handle", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    const query = vi.fn();
    const controller = new AbortController();
    controller.abort();
    const client = new DocWenClient(machine(query));

    await expect(client.inspect(input, controller.signal)).rejects.toMatchObject({ code: "cli_cancelled" });
    expect(query).not.toHaveBeenCalled();
  });

  it("maps conversion options to a Machine capability and atomically commits output", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    const neutral = path.join(root, "resolved-document.json");
    const numberingPlan = path.join(root, "numbering-export-plan.json");
    const output = path.join(root, "note_20260907_180000_fromMd", "note_20260907_180000_fromMd.docx");
    await writeFile(input, "# note\n", "utf8");
    await writeFile(neutral, "{}", "utf8");
    await writeFile(numberingPlan, "{}", "utf8");
    const query = conversionQuery(input);
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      const artifactPath = path.join(request.output.staging_root.path, "note.docx");
      const docxBytes = Buffer.from("fixture", "utf8");
      await writeFile(artifactPath, docxBytes);
      return {
        taskId: "task.1",
        plan: {},
        bundle: await groupedDocxBundle("task.1", artifactPath),
        diagnostics: [],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(query, runTask));

    await expect(client.convert({
      sourceInput: sourceInput(input),
      inputs: [
        {
          path: neutral,
          kind: "document",
          role: "neutral_document",
          logicalPath: "notes/note.md",
          mediaType: "application/vnd.docwen.resolved-document+json",
        },
        {
          path: numberingPlan,
          kind: "resource",
          role: "numbering_export_plan",
          logicalPath: "numbering-export-plan.json",
          mediaType: "application/vnd.docwen.numbering-export-plan+json",
        },
      ],
      outputDirectory: root,
      target: "docx",
      template: "template.standard",
      headingMergeMode: "always",
    })).resolves.toEqual({
      output,
      resultDirectory: path.dirname(output),
      outputs: [output],
      bundleId: "bundle.1",
      warnings: [],
      diagnostics: [],
    });
    expect(await readFile(output, "utf8")).toBe("fixture");
    await expect(lstat(`${output}.docwen`)).rejects.toMatchObject({ code: "ENOENT" });
    expect(runTask.mock.calls[0]![0]).toMatchObject({
      capability_id: "convert.markdown.to_docx",
      inputs: [
        {
          kind: "document",
          role: "neutral_document",
          logical_path: "notes/note.md",
          media_type: "application/vnd.docwen.resolved-document+json",
        },
        {
          kind: "resource",
          role: "numbering_export_plan",
          logical_path: "numbering-export-plan.json",
          media_type: "application/vnd.docwen.numbering-export-plan+json",
        },
      ],
      options: {
        template_name: "template.standard",
        heading_merge_mode: "always",
      },
    });
  });

  it("fails closed when a resolved DOCX Bundle includes an unexpected second artifact", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    const neutral = path.join(root, "resolved-document.json");
    const numberingPlan = path.join(root, "numbering-export-plan.json");
    const output = path.join(root, "note_20260907_180000_fromMd", "note_20260907_180000_fromMd.docx");
    await writeFile(input, "# note\n", "utf8");
    await writeFile(neutral, "{}", "utf8");
    await writeFile(numberingPlan, "{}", "utf8");
    const inputs = [
      {
        path: neutral,
        kind: "document" as const,
        role: "neutral_document" as const,
        logicalPath: "notes/note.md",
        mediaType: "application/vnd.docwen.resolved-document+json",
      },
      {
        path: numberingPlan,
        kind: "resource" as const,
        role: "numbering_export_plan" as const,
        logicalPath: "numbering-export-plan.json",
        mediaType: "application/vnd.docwen.numbering-export-plan+json",
      },
    ];
    const query = conversionQuery(input);
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      const artifactPath = path.join(request.output.staging_root.path, "note.docx");
      await writeFile(artifactPath, "fixture", "utf8");
      const bundle = await groupedDocxBundle("task.extra", artifactPath);
      bundle.artifacts.push({ ...bundle.artifacts[0]!, artifact_id: "artifact.extra" });
      return {
        taskId: "task.extra",
        plan: {},
        bundle,
        diagnostics: [],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(query, runTask));

    await expect(client.convert({
      sourceInput: sourceInput(input),
      inputs,
      outputDirectory: root,
      target: "docx",
    })).rejects.toMatchObject({ code: "cli_integrity_error" });
    await expect(lstat(output)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("sends only explicit typed inputs and never discovers a physical decoy", async () => {
    const root = await temporaryRoot();
    const source = path.join(root, "note.md");
    const linked = path.join(root, "actual.png");
    const decoy = path.join(root, "decoy.png");
    const output = path.join(root, "note_20260907_180000_fromMd", "note_20260907_180000_fromMd.docx");
    await writeFile(source, "![[actual.png]]\n", "utf8");
    await writeFile(linked, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await writeFile(decoy, "DECOY", "utf8");
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      expect(request.inputs).toHaveLength(2);
      expect(request.inputs.map((input) => input.logical_path)).toEqual(["notes/note.md", "assets/actual.png"]);
      expect(request.inputs.map((input) => input.role)).toEqual(["source", "linked_resource"]);
      expect(request.inputs[1]!.locator.path).not.toBe(path.resolve(decoy));
      const artifactPath = path.join(request.output.staging_root.path, "note.docx");
      await writeFile(artifactPath, "fixture", "utf8");
      return {
        taskId: "task.1",
        plan: {},
        bundle: await groupedDocxBundle("task.1", artifactPath),
        diagnostics: [],
        metrics: {},
      };
    });
    const declared = conversionCapability();
    declared.capability_id = "convert.test.with_assets";
    declared.input_shape.slots = [
      { role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1, max_items: 1 },
      { role: "linked_resource", kind: "resource", media_types: ["image/png"], min_items: 0 },
    ];
    const client = new DocWenClient(machine(conversionQuery(source, declared), runTask));

    await client.convert({
      inputs: [
        sourceInput(source),
        {
          path: linked,
          kind: "resource",
          role: "linked_resource",
          logicalPath: "assets/actual.png",
          mediaType: "image/png",
        },
      ],
      outputDirectory: root,
      target: "docx",
    });

    expect(runTask).toHaveBeenCalledOnce();
    expect(await readFile(output, "utf8")).toBe("fixture");
  });

  it("rejects invalid or duplicate logical paths before Machine task planning", async () => {
    const root = await temporaryRoot();
    const source = path.join(root, "note.md");
    const linked = path.join(root, "actual.png");
    await writeFile(source, "# note\n", "utf8");
    await writeFile(linked, "png", "utf8");
    const runTask = vi.fn();
    const client = new DocWenClient(machine(vi.fn().mockResolvedValue(inspection(source)), runTask));

    await expect(client.convert({
      inputs: [
        { ...sourceInput(source), logicalPath: "notes/../note.md" },
        { path: linked, kind: "resource", role: "linked_resource", logicalPath: "notes/../note.md", mediaType: "image/png" },
      ],
      outputDirectory: root,
      target: "docx",
    })).rejects.toMatchObject({ code: "cli_input_invalid" });

    await expect(client.convert({
      inputs: [
        sourceInput(source),
        ...Array.from({ length: INPUT_HANDLE_LIMITS.count }, (_, index) => ({
          path: linked,
          kind: "resource" as const,
          role: "linked_resource" as const,
          logicalPath: `assets/linked-${index}.png`,
          mediaType: "image/png",
        })),
      ],
      outputDirectory: root,
      target: "docx",
    })).rejects.toMatchObject({ code: "cli_input_invalid" });
    expect(runTask).not.toHaveBeenCalled();
  });

  it.each([undefined, ""])("requires the inspected file path from the Machine response (%s)", async filePath => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note");
    const query = vi.fn().mockResolvedValue({ ...inspection(input), file_path: filePath });
    const client = new DocWenClient(machine(query));
    await expect(client.inspect(input)).rejects.toMatchObject({
      code: "cli_invalid_envelope", details: { field: "file/inspect.file_path" },
    });
  });

  it.each(["markdown", "txt"])("reads the preferred JSON report for a Markdown file detected as %s", async (format) => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "１ note\n", "utf8");
    const query = vi.fn().mockResolvedValue({
      ...inspection(input), ...(format === "txt" ? {
        detected_format: "txt", decision: "allow_with_warning", warning_code: "FILE_FORMAT_COMPATIBLE_TEXT",
      } : {}),
    });
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      const reportPath = path.join(request.output.staging_root.path, "report.json");
      const reportBytes = Buffer.from(JSON.stringify({
        schema: "docwen.proofread_report.v2",
        file: "note.md",
        source: {
          content_sha256: request.inputs[0]!.sha256,
          encoding: "utf-8",
          decode_errors: "replace",
        },
        location_contract: {
          id: "docwen.proofread-text-range",
          version: 1,
          coordinate_system: "unicode_code_point",
          offset_base: 0,
          line_base: 0,
          column_base: 0,
          range_end: "exclusive",
        },
        checks_enabled: {
          symbol_pairing: false,
          symbol_correction: true,
          typos_rule: false,
          sensitive_word: false,
        },
        issues: [{
          range: {
            start: { offset: 0, line: 0, column: 0 },
            end: { offset: 1, line: 0, column: 1 },
          },
          matched_text: "１",
          error_text: "１",
          suggestion: "1",
          error_type: "Fullwidth symbol",
          source: "symbol",
          rule_key: "symbol_correct",
        }],
        summary: { symbol_correct: 1 },
      }), "utf8");
      await writeFile(reportPath, reportBytes);
      return {
        taskId: "task.1",
        plan: { effective_options: request.options },
        bundle: bundleFor("task.1", reportPath, "application/json", "resource", reportBytes),
        diagnostics: [],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(query, runTask));

    const report = await client.validate(input, ["symbol"]);
    expect(report).toMatchObject({
      producerVersion: "0.10.0",
      file: "note.md",
      issues: [{
        range: { start: { line: 0, column: 0 }, end: { line: 0, column: 1 } },
        error_text: "１",
        rule_key: "symbol_correct",
      }],
    });
    expect(runTask.mock.calls[0]![0].options).toEqual({
      enable_symbol_pairing: false,
      enable_symbol_correction: true,
      enable_typos_rule: false,
      enable_sensitive_word: false,
    });
  });

  it.each(["valid", "cancel", "digest", "encoding", "enabled"] as const)("authenticates the single consumed report stream (%s)", async mode => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "");
    const fixture = await readFile(new URL("../contracts/docwen/fixtures/valid/proofread-report.empty.json", import.meta.url));
    const bytes = Buffer.from(fixture);
    if (mode === "encoding") bytes[bytes.indexOf("note.md")] = 0xff;
    const controller = new AbortController();
    let reportPath = "";
    let reads = 0;
    const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
    const runTask = vi.fn(async (request: MachineTaskRequest) => {
      reportPath = path.join(request.output.staging_root.path, "report.json");
      await writeFile(reportPath, bytes);
      const bundle = bundleFor("task.1", reportPath, "application/json", "resource", bytes);
      // On Windows the staging root can use the short TEMP alias while the bundle holds its canonical path.
      reportPath = bundle.artifacts[0]!.absolutePath;
      if (mode === "digest") bundle.artifacts[0]!.sha256 = "0".repeat(64);
      vi.mocked(createReadStream).mockImplementation((file, options) => {
        const stream = fs.createReadStream(file, options);
        if (file === reportPath) {
          reads++;
          if (mode === "cancel") stream.once("data", () => controller.abort());
        }
        return stream;
      });
      return { taskId: "task.1", plan: { effective_options: request.options }, bundle, diagnostics: [], metrics: {} };
    });
    try {
      const client = new DocWenClient(machine(vi.fn().mockResolvedValue(inspection(input)), runTask));
      const result = client.validate(input, mode === "enabled" ? ["symbol"] : ["all"], controller.signal);
      if (mode === "valid") await expect(result).resolves.toMatchObject({ issues: [] });
      else await expect(result).rejects.toMatchObject({ code: mode === "cancel" ? "cli_cancelled" : "cli_integrity_error" });
      expect(reads).toBe(1);
      await expect(lstat(path.dirname(reportPath))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      vi.mocked(createReadStream).mockImplementation(fs.createReadStream);
    }
  });

  it("rejects the removed proofread report 1.x projection", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "１ note\n", "utf8");
    const query = vi.fn().mockResolvedValue(inspection(input));
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      const reportPath = path.join(request.output.staging_root.path, "report.json");
      const reportBytes = Buffer.from(JSON.stringify({
        schema: "docwen.proofread_report.v1",
        file: "note.md",
        source: { content_sha256: request.inputs[0]!.sha256, encoding: "utf-8", decode_errors: "replace" },
        location_contract: {
          id: "docwen.proofread-text-range",
          version: 1,
          coordinate_system: "unicode_code_point",
          offset_base: 0,
          line_base: 0,
          column_base: 0,
          range_end: "exclusive",
        },
        checks_enabled: {
          symbol_pairing: false,
          symbol_correction: true,
          typos_rule: false,
          sensitive_word: false,
        },
        issues: [{ line: 1, col_start: 1, col_end: 1, matched_text: "１" }],
        summary: { symbol_correct: 1 },
      }), "utf8");
      await writeFile(reportPath, reportBytes);
      return {
        taskId: "task.1",
        plan: { effective_options: request.options },
        bundle: bundleFor("task.1", reportPath, "application/json", "resource", reportBytes),
        diagnostics: [],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(query, runTask));

    await expect(client.validate(input, ["symbol"])).rejects.toMatchObject({ code: "cli_integrity_error" });
  });

  it("rejects an oversized proofreading report before reading it into memory", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    await writeFile(input, "# note\n", "utf8");
    const query = vi.fn().mockResolvedValue(inspection(input));
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      const reportPath = path.join(request.output.staging_root.path, "report.json");
      await writeFile(reportPath, "{}", "utf8");
      const reportBundle = bundleFor("task.1", reportPath, "application/json", "resource");
      reportBundle.artifacts[0]!.size_bytes = PROOFREAD_REPORT_LIMIT_BYTES + 1;
      return {
        taskId: "task.1",
        plan: { effective_options: request.options },
        bundle: reportBundle,
        diagnostics: [],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(query, runTask));

    await expect(client.validate(input, ["symbol"])).rejects.toMatchObject({ code: "cli_output_limit" });
  });

  it("maps numbering to the dedicated transform capability", async () => {
    const root = await temporaryRoot();
    const input = path.join(root, "note.md");
    const output = path.join(root, "numbered.md");
    await writeFile(input, "# note\n", "utf8");
    const runTask = vi.fn().mockImplementation(async (request: MachineTaskRequest) => {
      const artifactPath = path.join(request.output.staging_root.path, "note.md");
      await writeFile(artifactPath, "fixture", "utf8");
      return {
        taskId: "task.1",
        plan: {},
        bundle: bundleFor("task.1", artifactPath, "text/markdown"),
        diagnostics: [],
        metrics: {},
      };
    });
    const client = new DocWenClient(machine(vi.fn(), runTask));

    await client.numberMarkdown(input, output, "add", "gongwen_standard");
    expect(runTask.mock.calls[0]![0]).toMatchObject({
      capability_id: "transform.markdown.heading_numbering",
      options: { remove_numbering: true, add_numbering: true, numbering_scheme: "gongwen_standard" },
    });
  });

  it("revalidates staged bytes and leaves no output when the validated source changes", async () => {
    const staging = await temporaryRoot();
    const destination = await temporaryRoot();
    const artifactPath = path.join(staging, "note.docx");
    const outputPath = path.join(destination, "note.docx");
    await writeFile(artifactPath, "fixture", "utf8");
    const validated = bundleFor(
      "task.1",
      artifactPath,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    await writeFile(artifactPath, "tampered", "utf8");

    await expect(atomicCommitBundle(validated, outputPath, false)).rejects.toMatchObject({
      code: "cli_commit_failed",
    });
    await expect(lstat(outputPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await transactionResidue(destination)).toEqual([]);
  });

  it("keeps transport manifests out of repeated exports and preserves an existing user manifest", async () => {
    const staging = await temporaryRoot();
    const destination = await temporaryRoot();
    const source = path.join(staging, "note.md");
    const manifestPath = path.join(staging, "docwen-node.json");
    await writeFile(source, "# Document\n");
    await writeFile(manifestPath, "{}");
    await writeFile(path.join(destination, "docwen-node.json"), "user data");
    const bundle = bundleWithRelated(source, Buffer.from("# Document\n"), manifestPath, Buffer.from("{}"));
    bundle.artifacts[0].media_type = "text/markdown";
    bundle.artifacts[1].media_type = "application/json";
    bundle.artifacts[1].suggested_name = "docwen-node.json";
    bundle.relations = [{ type: "resource_of", role: "manifest", source_artifact_id: "artifact.related", target_artifact_id: "artifact.primary", ordinal: 0 }];
    for (const name of ["first.md", "second.md"]) {
      const output = path.join(destination, name);
      expect(await atomicCommitBundle(bundle, output, false)).toEqual({ outputs: [output], warnings: [] });
      expect(await readFile(output, "utf8")).toBe("# Document\n");
    }
    expect(await readFile(path.join(destination, "docwen-node.json"), "utf8")).toBe("user data");
    expect(await transactionResidue(destination)).toEqual([]);
  });

  it("replaces only the confirmed DOCX and preserves an unrelated old companion", async () => {
    const staging = await temporaryRoot();
    const destination = await temporaryRoot();
    const docxPath = path.join(staging, "producer-name.docx");
    const outputPath = path.join(destination, "chosen.docx");
    const oldCompanion = `${outputPath}.docwen`;
    const docxBytes = Buffer.from("new-docx", "utf8");
    await writeFile(docxPath, docxBytes);
    await writeFile(outputPath, "old-docx", "utf8");
    await writeFile(oldCompanion, "keep-old-companion", "utf8");
    const validated = bundleFor("task.1", docxPath,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document", docxBytes);

    await expect(atomicCommitBundle(validated, outputPath, false)).rejects.toMatchObject({ code: "cli_commit_failed" });
    expect(await readFile(outputPath, "utf8")).toBe("old-docx");
    await expect(atomicCommitBundle(validated, outputPath, true)).resolves.toEqual({ outputs: [outputPath], warnings: [] });
    expect(await readFile(outputPath)).toEqual(docxBytes);
    expect(await readFile(oldCompanion, "utf8")).toBe("keep-old-companion");
    expect(await transactionResidue(destination)).toEqual([]);
  });

  it.each(["source-conflict", "cancelled"])("preserves the destination and removes staging when publication is %s", async (reason) => {
    const staging = await temporaryRoot();
    const destination = await temporaryRoot();
    const artifactPath = path.join(staging, "new.docx");
    const outputPath = path.join(destination, "chosen.docx");
    await writeFile(artifactPath, "fixture", "utf8");
    await writeFile(outputPath, "keep-existing-output", "utf8");
    const bundle = bundleFor("task.guard", artifactPath,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const controller = new AbortController();
    const conflict = Object.assign(new Error("Source changed during conversion"), { code: "vault_content_conflict" });
    const pending = atomicCommitBundle(bundle, outputPath, true, controller.signal, async (commit) => {
      expect(await transactionResidue(destination)).toHaveLength(1);
      expect(await readFile(outputPath, "utf8")).toBe("keep-existing-output");
      if (reason === "source-conflict") throw conflict;
      controller.abort();
      return commit();
    });
    await expect(pending).rejects.toMatchObject({ code: reason === "source-conflict" ? "vault_content_conflict" : "cli_cancelled" });
    expect(await readFile(outputPath, "utf8")).toBe("keep-existing-output");
    expect(await transactionResidue(destination)).toEqual([]);
  });

  it("overwrites only the explicitly selected primary and never clobbers a related artifact", async () => {
    const staging = await temporaryRoot();
    const destination = await temporaryRoot();
    const primaryPath = path.join(staging, "note.docx");
    const relatedPath = path.join(staging, "image.png");
    const outputPath = path.join(destination, "result.docx");
    const relatedOutput = path.join(destination, "image.png");
    const primaryBytes = Buffer.from("new-primary", "utf8");
    const relatedBytes = Buffer.from("new-related", "utf8");
    await writeFile(primaryPath, primaryBytes);
    await writeFile(relatedPath, relatedBytes);
    await writeFile(outputPath, "old-primary", "utf8");
    await writeFile(relatedOutput, "keep-related", "utf8");
    const validated = bundleWithRelated(primaryPath, primaryBytes, relatedPath, relatedBytes);

    await expect(atomicCommitBundle(validated, outputPath, false)).rejects.toMatchObject({
      code: "cli_commit_failed",
    });
    expect(await readFile(outputPath, "utf8")).toBe("old-primary");
    expect(await readFile(relatedOutput, "utf8")).toBe("keep-related");

    await expect(atomicCommitBundle(validated, outputPath, true)).rejects.toMatchObject({
      code: "cli_commit_failed",
    });
    expect(await readFile(outputPath, "utf8")).toBe("old-primary");
    expect(await readFile(relatedOutput, "utf8")).toBe("keep-related");
    expect(await transactionResidue(destination)).toEqual([]);

    await rm(relatedOutput);
    await expect(atomicCommitBundle(validated, outputPath, true)).resolves.toEqual({ outputs: [outputPath, relatedOutput], warnings: [] });
    expect(await readFile(outputPath)).toEqual(primaryBytes);
    expect(await readFile(relatedOutput)).toEqual(relatedBytes);
    expect(await transactionResidue(destination)).toEqual([]);
  });

  it("refuses directory and supported symlink targets without moving or deleting them", async () => {
    const staging = await temporaryRoot();
    const destination = await temporaryRoot();
    const artifactPath = path.join(staging, "note.docx");
    const bytes = Buffer.from("fixture", "utf8");
    await writeFile(artifactPath, bytes);
    const validated = bundleFor(
      "task.1",
      artifactPath,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    const directoryTarget = path.join(destination, "directory.docx");
    await mkdir(directoryTarget);

    await expect(atomicCommitBundle(validated, directoryTarget, true)).rejects.toMatchObject({
      code: "cli_commit_failed",
    });
    expect((await lstat(directoryTarget)).isDirectory()).toBe(true);

    const symlinkTarget = path.join(destination, "linked.docx");
    try {
      await symlink(artifactPath, symlinkTarget, "file");
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      if (["EACCES", "EPERM", "ENOSYS", "ENOTSUP"].includes(String(code))) return;
      throw error;
    }
    await expect(atomicCommitBundle(validated, symlinkTarget, true)).rejects.toMatchObject({
      code: "cli_commit_failed",
    });
    expect((await lstat(symlinkTarget)).isSymbolicLink()).toBe(true);
    expect(await readFile(artifactPath)).toEqual(bytes);
    expect(await transactionResidue(destination)).toEqual([]);
  });
});
