import { decodeFrames, encodeFrame, type JsonObject as WireObject } from "@zhyx91/docwen-machine-client";
import * as path from "node:path";
// The snapshot tests exercise individual Bundle graphs without a running server or a synthetic plan.
// Only tests reach inside the locked tarball. Production always uses the public session API.
import { validateGraph } from "../node_modules/@zhyx91/docwen-machine-client/dist/bundle-graph.js";
import { ARTIFACT_BUNDLE_LIMITS, type JsonObject, type ValidatedArtifactBundle } from "../src/docwen/machine-client";
import { isSafePortableFilenameSegment, verifyArtifactIdentity } from "../src/docwen/output-integrity";
import { LocalCliError } from "../src/docwen/errors";

export const methods = ["initialize", "capability/list", "health/check", "file/inspect", "resource/list",
  "gui/status", "gui/activate", "gui/open", "task/plan", "task/execute", "task/cancel"];
export const capability = {
  capability_id: "transform.markdown.heading_numbering", operation: "transform",
  input_shape: { slots: [{ role: "source", kind: "document", media_types: ["text/markdown"], min_items: 1, max_items: 1 }], undeclared_roles: "reject" },
  output_shape: { cardinality: "one", artifact_kinds: ["document"], relation_types: [], atomic_bundle: true },
  output_media_types: ["text/markdown"], availability: "available",
  options_schema: { type: "object", properties: {}, additionalProperties: false },
};
export const plan = {
  capability_id: capability.capability_id, plan_id: "plan.1", effective_options: {}, output_shape: capability.output_shape,
  warnings: [], limitations: [], requires_confirmation: false,
};

export function encodeMachineFrame(message: JsonObject): Buffer {
  return Buffer.from(encodeFrame(message as WireObject));
}

export async function decode(chunks: Iterable<Uint8Array>): Promise<JsonObject[]> {
  const result: JsonObject[] = [];
  for await (const frame of decodeFrames((async function* () { yield* chunks; })())) result.push(frame);
  return result;
}

export async function validateArtifactBundle(raw: JsonObject, root: string, task: string, version: string): Promise<ValidatedArtifactBundle> {
  try {
    const bundle = validateGraph(raw, ARTIFACT_BUNDLE_LIMITS);
    if (bundle.task_id !== task || bundle.producer.product_version !== version) throw new Error("fixture identity");
    const artifacts = bundle.artifacts.map((item) => ({ ...item, absolutePath: path.join(root, item.locator) }));
    for (const item of artifacts) {
      if (![item.suggested_name, ...item.logical_path.split("/"), ...item.locator.split("/")].every(isSafePortableFilenameSegment)) {
        throw new LocalCliError("cli_integrity_error", "Non-portable artifact.");
      }
      await verifyArtifactIdentity(item, item.absolutePath, true);
    }
    return { ...bundle, artifacts, entries: [...bundle.entries], relations: [...bundle.relations] };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const { code } = error as { code?: string };
    if (code === "bundle_limit") throw new LocalCliError("cli_output_limit", error.message);
    if (code !== "invalid_bundle") throw error;
    throw new LocalCliError("cli_integrity_error", error.message);
  }
}
