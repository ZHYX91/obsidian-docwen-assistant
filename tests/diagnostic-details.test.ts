import { describe, expect, it } from "vitest";
import { diagnosticCode, diagnosticDetails } from "../src/actions/diagnostic-details";

describe("shareable diagnostic facts", () => {
  it.each(["confirmed", "unconfirmed"])("preserves %s Linux cleanup evidence without owner output", cleanupState => {
    const facts = { cleanupState, ownershipState: "linux_supervisor", primaryCode: "cli_cancelled", primaryPhase: "ready", ownerStatus: "missing_done" };
    expect(diagnosticDetails({ ...facts, ownerOutput: "/private/path" })).toEqual(facts);
    expect(diagnosticDetails({ ownershipState: "linux_supervisor", ownerStatus: "secret" })).toEqual({ ownershipState: "linux_supervisor" });
    expect(diagnosticDetails({ cleanupState: "other", ownershipState: "secret" })).toEqual({});
  });

  it("rejects malformed or private strings even under allowed field names", () => {
    expect(diagnosticDetails({
      actualProductVersion: "0.12.0 secret", expectedProductVersion: "C:\\Users\\private",
      outputState: "private", mode: "private", primaryCode: "error containing a note",
      timeoutMs: Infinity, maxBytes: Number.MAX_SAFE_INTEGER + 1, exitCode: "7",
    })).toEqual({});
    for (const value of [null, undefined, "private", 42]) expect(diagnosticDetails(value)).toEqual({});
    for (const value of [null, 4, "private content", "/private/path", "X".repeat(97)]) expect(diagnosticCode(value)).toBe("");
  });

  it("keeps only supported primitive facts without traversing arbitrary objects", () => {
    const value = Object.create({ outputState: "unconfirmed" });
    value.mode = "automatic";
    value.sizeBytes = 32;
    value.nested = { stdout: "private content" };
    expect(diagnosticDetails(value)).toEqual({ mode: "automatic", sizeBytes: 32 });
    expect(diagnosticCode("docwen.integrity_failed")).toBe("docwen.integrity_failed");
    expect(diagnosticDetails({ expectedProductVersion: "0.12.0-rc.1", mode: "manual" })).toEqual({
      expectedProductVersion: "0.12.0-rc.1", mode: "manual",
    });
  });

  it("projects known health-check facts and omits private or unrecognized fields", () => {
    const details = { checks: [
      { id: "path.temp_directory", status: "ok" },
      { id: "path.runtime_directory", status: "error", message: "/private/path" },
      { id: "config.load", status: "error", message: "private_config_value" },
      { id: "security.dependency_egress_guard", status: "ok" },
      { id: "unknown.private_identifier", status: "error" },
      { id: "config.load", status: "private" },
      Object.create({ id: "config.load", status: "error" }),
      { get id() { throw new Error("must not read accessors"); }, status: "error" },
    ] };
    expect(diagnosticDetails(details, "cli_health_failed")).toEqual({ checks: [
      { id: "path.temp_directory", status: "ok" },
      { id: "path.runtime_directory", status: "fail" },
      { id: "config.load", status: "fail" },
      { id: "security.dependency_egress_guard", status: "ok" },
    ] });
    expect(diagnosticDetails(details, "cli_timeout")).toEqual({});
  });
});
