import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import * as path from "node:path";
import {
  buildMarkdownBindings, MARKDOWN_ANALYSIS_LIMIT_BYTES, MARKDOWN_SOURCE_LIMIT_BYTES, parseMarkdownAnalysis,
  sourceSegments, verifyText, type JsonObject, type MarkdownAnalysis, type MarkdownBinding, type Plan, type VerifiedText,
} from "@zhyx91/docwen-machine-client";
import type { ConvertRequest, TaskInput } from "./client";
import { LocalCliError } from "./errors";
import { supportedCatalog, type DocWenMachineClient, type MachineTaskCompleted, type MachineTaskRequest } from "./machine-client";
import { MachineStage } from "./machine-stage";
import { preferredArtifact, verifyArtifactIdentity } from "./output-integrity";
import { buildConversionMachineOptions } from "./task-options";

export type MarkdownExport = {
  parts: readonly VerifiedText[];
  resolve: (analysis: MarkdownAnalysis, signal: AbortSignal) => Promise<{
    inputs: readonly TaskInput[];
    hashes: readonly string[];
    items: readonly MarkdownBinding[];
    check: (signal: AbortSignal) => Promise<void>;
    assertCurrent: () => void;
  }>;
  review: (plan: Plan, images: readonly TaskInput[], warnings: readonly string[], signal: AbortSignal, scheme?: { id: string; name: string }) => Promise<boolean>;
};

export const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const ANALYZE = "analyze.markdown_source.resources";
const EXPORT = "convert.markdown_bound.to_docx";

function incompatible(): never {
  throw new LocalCliError("cli_incompatible_version", "Markdown export requires DocWen Machine 2.1 with resource analysis and bound export.", { sentProtocol: { name: "docwen.machine", major: 2, minor: 1 } });
}

type Prepare = (id: string, inputs: readonly TaskInput[], root: string, options: JsonObject, signal: AbortSignal) => Promise<MachineTaskRequest>;

/** The service receives only the frozen source until every request has an authorized host target. */
export async function runBoundExport(
  machine: DocWenMachineClient, request: ConvertRequest, host: MarkdownExport, root: string, prepare: Prepare,
  signal?: AbortSignal,
): Promise<MachineTaskCompleted> {
  if (request.target !== "docx" || !request.template || request.inputs.length !== 1) incompatible();
  return machine.runMarkdownExport(async (session, active, lengths, files) => {
    const first = new MachineStage(root, files);
    const second = new MachineStage(await mkdtemp(path.join(path.dirname(root), "export-")), files);
    const capabilities = await supportedCatalog(session);
    const analyze = capabilities.find(item => item.capability_id === ANALYZE);
    const convert = capabilities.find(item => item.capability_id === EXPORT);
    if (!analyze || !convert || analyze.availability === "unavailable" || convert.availability === "unavailable") incompatible();
    const { inputs } = await prepare(ANALYZE, request.inputs, first.root, {}, active);
    const text = host.parts.map(part => part.text).join("\n\n");
    const source = await verifyText(inputs[0], text, { sha256: digest, maxBytes: MARKDOWN_SOURCE_LIMIT_BYTES, signal: active });
    lengths.set(source.input_id, source.codePoints);
    const { proofread, ...rest } = buildConversionMachineOptions(request, "text/markdown");
    const options = {
      ...rest, template_name: request.template!, markdown_extensions: { input: request.markdownExtensions?.input ?? {} },
      source_segments: sourceSegments(source, host.parts),
    } as JsonObject;
    const analysisPlan = await session.plan({ capability: analyze, inputs, options }, first);
    if (analysisPlan.requires_confirmation) incompatible();
    const analyzed = await session.execute(analysisPlan, "authorized");
    const file = preferredArtifact(first.result(analyzed));
    if (file.size_bytes > MARKDOWN_ANALYSIS_LIMIT_BYTES) {
      throw new LocalCliError("cli_output_limit", "Markdown analysis exceeds the byte limit.");
    }
    const bytes = Buffer.alloc(file.size_bytes);
    await verifyArtifactIdentity(file, file.absolutePath, true, active, (chunk, offset) => chunk.copy(bytes, offset));
    const analysis = await parseMarkdownAnalysis(bytes, source, analysisPlan.effective_options, {
      parts: host.parts, sha256: digest, signal: active,
    });
    const resolved = await host.resolve(analysis, active);
    const prepared = await prepare(EXPORT, [...request.inputs, ...resolved.inputs], second.root, {}, active);
    if (resolved.hashes.length !== prepared.inputs.length - 1
      || resolved.hashes.some((hash, index) => hash !== prepared.inputs[index + 1].sha256)) {
      throw new LocalCliError("cli_input_invalid", "A staged image changed.");
    }
    const bindings = buildMarkdownBindings(analysis, resolved.items, prepared.inputs.slice(1));
    const plan = await session.plan({
      capability: convert, inputs: prepared.inputs,
      options: { ...options, ...(proofread ? { proofread } : {}), resource_bindings: bindings } as unknown as JsonObject,
    }, second);
    const warnings = [...analysisPlan.warnings, ...analysisPlan.limitations, ...analyzed.diagnostics, ...plan.warnings, ...plan.limitations];
    const id = plan.effective_options.numbering_scheme;
    let scheme: { id: string; name: string } | undefined;
    if (plan.effective_options.add_numbering && typeof id === "string" && request.addNumbering === id) {
      // A second CLI process would wait behind our own plan on Windows.
      const list = await session.query("resource/list", { kind: "numbering-schemes", locale: machine.locale() });
      if (list.kind === "numbering-schemes") scheme = list.resources.find(item => item.id === id);
    }
    active.throwIfAborted();
    resolved.assertCurrent();
    if (!await host.review(plan, resolved.inputs, warnings.map(item => item.code), active, scheme)) {
      throw new LocalCliError("cli_cancelled", "Markdown export cancelled.");
    }
    await resolved.check(active);
    const result = await session.execute(plan, "confirmed");
    return {
      taskId: result.bundle.task_id, plan, metrics: result.metrics,
      bundle: second.result(result), diagnostics: [...result.diagnostics],
    };
  }, signal);
}
