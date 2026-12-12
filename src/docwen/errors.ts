import type { SegmentEvidence } from "@zhyx91/docwen-machine-client";

export type LocalCliErrorCode =
  | "cli_path_not_configured"
  | "cli_alias_not_found"
  | "cli_platform_unsupported"
  | "cli_output_filesystem_unsupported"
  | "cli_output_preflight_failed"
  | "cli_not_found"
  | "cli_not_file"
  | "cli_not_executable"
  | "cli_wrong_filename"
  | "cli_spawn_failed"
  | "cli_timeout"
  | "cli_cancelled"
  | "cli_cleanup_failed"
  | "cli_output_limit"
  | "cli_machine_frame_too_large"
  | "cli_invalid_envelope"
  | "cli_invalid_response"
  | "cli_document_proofread_unavailable"
  | "cli_capability_unavailable"
  | "cli_incompatible_version"
  | "cli_protocol_error"
  | "cli_integrity_error"
  | "cli_input_invalid"
  | "cli_health_failed"
  | "cli_gui_control_failed"
  | "cli_commit_failed";

export class LocalCliError extends Error {
  constructor(
    readonly code: LocalCliErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "LocalCliError";
  }
}

export function isUnconfirmedCleanupFailure(error: unknown): error is LocalCliError {
  return error instanceof LocalCliError && error.code === "cli_cleanup_failed"
    && error.details.cleanupState !== "confirmed";
}

export class RemoteMachineError extends Error {
  constructor(
    readonly category: string,
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly details: Record<string, unknown> = {},
    readonly segmentEvidence?: SegmentEvidence,
  ) {
    super(message);
    this.name = "RemoteMachineError";
  }
}

export function requireMarkdownUpgrade(): never {
  throw new LocalCliError("cli_incompatible_version", "Markdown export requires DocWen Machine 2.1 with resource analysis and bound export.", { sentProtocol: { name: "docwen.machine", major: 2, minor: 1 } });
}
