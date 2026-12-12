/** Shareable facts only: never serialize arbitrary exception details or messages. */
export function diagnosticCode(value: unknown): string {
  return typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_.-]{0,95}$/u.test(value) ? value : "";
}

export function diagnosticDetails(value: unknown, errorCode?: string): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  if (typeof value !== "object" || value === null) return details;
  const read = (key: string): unknown => ownValue(value, key);
  if (errorCode === "cli_health_failed") {
    const checks = healthCheckDetails(read("checks"));
    if (checks.length > 0) details.checks = checks;
  }
  for (const key of ["actualProductVersion", "expectedProductVersion", "minimumProductVersion"]) {
    const version = read(key);
    if (typeof version === "string" && /^\d{1,8}(?:\.\d{1,8}){1,3}(?:[-+][a-zA-Z0-9.-]{1,32})?$/u.test(version)) {
      details[key] = version;
    }
  }
  for (const key of ["timeoutMs", "exitCode", "limitBytes", "maxBytes", "sizeBytes", "expectedSize", "actualSize"]) {
    const count = read(key);
    if (typeof count === "number" && Number.isSafeInteger(count)) details[key] = count;
  }
  if (read("requirement") === "procfs_task_children") details.requirement = "procfs_task_children";
  const incompatibility = read("incompatibility");
  for (const key of ["phase", "primaryPhase"]) {
    const phase = read(key);
    if (["ready", "initialize", "close", "terminate", "queue", "gui_control", "create_process", "owner_materialize", "owner_verify", "owner_spawn", "owner_runtime"].includes(typeof phase === "string" ? phase : "")) {
      details[key] = phase;
    }
  }
  const ownership = read("ownershipState");
  if (ownership === "windows_job" || ownership === "linux_supervisor") details.ownershipState = ownership;
  const ownerStatus = read("ownerStatus");
  if (ownership === "linux_supervisor" && typeof ownerStatus === "string" && [
    "awaiting_ready", "awaiting_done", "done", "unconfirmed_1", "unconfirmed_3", "unconfirmed_4",
    "invalid_status", "control_error", "child_error", "missing_done",
  ].includes(ownerStatus)) details.ownerStatus = ownerStatus;
  if (read("ownerComponent") === "DocWenCLI") details.ownerComponent = "DocWenCLI";
  if (
    incompatibility === "machine_protocol"
    || incompatibility === "artifact_bundle"
    || incompatibility === "product_version"
    || incompatibility === "process_ownership"
    || incompatibility === "server_identity"
  ) {
    details.incompatibility = incompatibility;
  }
  for (const key of ["sentProtocol", "receivedProtocol", "supportedProtocol", "received_protocol", "supported_protocol"]) {
    const protocol = safeProtocolIdentity(read(key));
    if (protocol) details[key] = protocol;
  }
  for (const key of ["client", "server"]) {
    const identity = safeProductIdentity(read(key));
    if (identity) details[key] = identity;
  }
  for (const key of ["expectedArtifactBundleSchema", "actualArtifactBundleSchema"]) {
    const contract = read(key);
    if (typeof contract === "string" && /^[a-zA-Z0-9._-]{1,128}$/u.test(contract)) {
      details[key] = contract;
    }
  }
  const outputState = read("outputState");
  if (outputState === "published" || outputState === "not_published" || outputState === "unconfirmed") {
    details.outputState = outputState;
  }
  const mode = read("mode");
  if (mode === "automatic" || mode === "manual") details.mode = mode;
  const primaryCode = diagnosticCode(read("primaryCode"));
  if (primaryCode) details.primaryCode = primaryCode;
  const systemCode = diagnosticCode(read("systemCode"));
  if (systemCode) details.systemCode = systemCode;
  const primarySystemCode = diagnosticCode(read("primarySystemCode"));
  if (primarySystemCode) details.primarySystemCode = primarySystemCode;
  if (read("callbacksPending") === true) details.callbacksPending = true;
  const cleanupState = read("cleanupState");
  if (cleanupState === "unconfirmed" || cleanupState === "confirmed") details.cleanupState = cleanupState;
  const unconfirmedEvidenceCount = read("unconfirmedEvidenceCount");
  if (typeof unconfirmedEvidenceCount === "number" && Number.isSafeInteger(unconfirmedEvidenceCount) && unconfirmedEvidenceCount >= 0) {
    details.unconfirmedEvidenceCount = unconfirmedEvidenceCount;
  }
  return details;
}

function ownValue(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}

// Machine health/check reports these identifiers. Other input strings are private.
const HEALTH_CHECK_IDS = new Set([
  "path.temp_directory", "path.runtime_directory", "config.load", "security.dependency_egress_guard",
]);

function healthCheckDetails(value: unknown): Array<{ id: string; status: "ok" | "fail" }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((check: unknown) => {
    if (typeof check !== "object" || check === null || Array.isArray(check)) return [];
    const id = ownValue(check, "id");
    const status = ownValue(check, "status");
    if (typeof id !== "string" || !HEALTH_CHECK_IDS.has(id) || (status !== "ok" && status !== "error")) return [];
    return [{ id, status: status === "ok" ? "ok" : "fail" }];
  });
}

function safeProtocolIdentity(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  const name = typeof item.name === "string" && /^[a-zA-Z0-9._-]{1,128}$/u.test(item.name)
    ? item.name
    : null;
  const major = Number.isSafeInteger(item.major) ? item.major : null;
  const minor = Number.isSafeInteger(item.minor) ? item.minor : null;
  if (name === null && major === null && minor === null) return null;
  return {
    ...(name !== null ? { name } : {}),
    ...(major !== null ? { major } : {}),
    ...(minor !== null ? { minor } : {}),
  };
}

function safeProductIdentity(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  const name = typeof item.name === "string" && /^[a-zA-Z0-9 ._-]{1,128}$/u.test(item.name)
    ? item.name
    : null;
  const version = typeof item.version === "string"
    && /^\d{1,8}(?:\.\d{1,8}){1,3}(?:[-+][a-zA-Z0-9.-]{1,32})?$/u.test(item.version)
    ? item.version
    : null;
  if (name === null && version === null) return null;
  return {
    ...(name !== null ? { name } : {}),
    ...(version !== null ? { version } : {}),
  };
}
