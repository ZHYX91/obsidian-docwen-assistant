import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n } from "../src/i18n";

const showOpenDialog = vi.fn();

vi.mock("obsidian", () => ({ Setting: class Setting {} }));
vi.mock("../src/host/electron-dialogs", () => ({
  getElectronOpenDialog: () => ({ showOpenDialog }),
}));

const workspaces: string[] = [];

afterEach(() => {
  for (const workspace of workspaces.splice(0)) rmSync(workspace, { recursive: true, force: true });
});

describe("DocWen settings location picker", () => {
  beforeEach(() => {
    initI18n("en");
    showOpenDialog.mockReset();
  });

  it.each(["en", "zh-cn"])("shows installed CLI recovery in %s without blaming the target installation", async (locale) => {
    initI18n(locale);
    const { getDocWenConnectionDisplay } = await import("../src/settings-docwen-location");
    const { getErrorMessage } = await import("../src/actions/action-errors");
    const { LocalCliError } = await import("../src/docwen/errors");
    const details = { ownershipState: "windows_job", phase: "owner_spawn", systemCode: "EACCES" };
    const result = getDocWenConnectionDisplay("manual", "", {
      state: "error", mode: "manual", code: "cli_spawn_failed", details,
    }, "win32");
    expect(result.message).toContain("DocWenCLI");
    expect(result.message).toContain("0.23.0");
    expect(result.message).not.toContain("windows-x64.exe");
    expect(result.message).toContain(locale === "en" ? "Keep protection enabled" : "保持防护开启");
    expect(getErrorMessage(new LocalCliError("cli_spawn_failed", "private", details))).toBe(result.message);
    const target = getDocWenConnectionDisplay("automatic", "", {
      state: "error", mode: "automatic", code: "cli_spawn_failed", details: { ...details, phase: "create_process" },
    }, "win32");
    expect(target.message).not.toContain("windows-x64.exe");
    const cleanup = getDocWenConnectionDisplay("automatic", "", {
      state: "error", mode: "automatic", code: "cli_cleanup_failed", details,
    }, "win32");
    expect(cleanup.message).toContain(locale === "en" ? "cleanup could not be confirmed" : "无法确认 Windows 进程清理完成");
  });

  it.each(["linux_supervisor", "windows_job", undefined])("explains unconfirmed cleanup for %s in actions and settings", async ownershipState => {
    const { getDocWenConnectionDisplay } = await import("../src/settings-docwen-location");
    const { getErrorMessage } = await import("../src/actions/action-errors");
    const { LocalCliError } = await import("../src/docwen/errors");
    const code = "cli_cleanup_failed";
    const details = { ownershipState, cleanupState: "unconfirmed" };
    const result = getDocWenConnectionDisplay("manual", "", {
      state: "error", mode: "manual", code, details,
    }, ownershipState === "windows_job" ? "win32" : "linux");
    expect(result.message).toContain("Wait for file operations");
    expect(result.message).toContain("close Obsidian");
    expect(getErrorMessage(new LocalCliError(code, "private", details))).toBe(result.message);
    const confirmed = new LocalCliError(code, "private", { ownershipState, cleanupState: "confirmed" });
    expect(getErrorMessage(confirmed)).not.toContain("Obsidian");
  });

  it("explains the missing Linux process list in connection and action failures", async () => {
    const { getDocWenConnectionDisplay } = await import("../src/settings-docwen-location");
    const { getErrorMessage } = await import("../src/actions/action-errors");
    const { LocalCliError } = await import("../src/docwen/errors");
    const code = "cli_platform_unsupported";
    const details = { requirement: "procfs_task_children", systemCode: "ENOENT" };
    const status = getDocWenConnectionDisplay("manual", "", { state: "error", mode: "manual", code, details }, "linux");
    expect(status.message).toContain("child processes");
    expect(getErrorMessage(new LocalCliError(code, "private", details))).toBe(status.message);
  });

  it("turns automatic connection outcomes into user-facing status messages", async () => {
    const { getDocWenConnectionDisplay } = await import("../src/settings-docwen-location");

    expect(getDocWenConnectionDisplay("automatic", "", { state: "unchecked" })).toMatchObject({
      state: "empty",
      message: expect.stringContaining("Microsoft Store"),
    });
    expect(getDocWenConnectionDisplay("automatic", "", {
      state: "connected",
      mode: "automatic",
      productVersion: "0.10.1",
    })).toMatchObject({ state: "valid", message: expect.stringContaining("0.10.1") });
    expect(getDocWenConnectionDisplay("automatic", "", {
      state: "error",
      mode: "automatic",
      code: "cli_alias_not_found",
    })).toMatchObject({ state: "error", message: expect.stringContaining("not found") });
    const incompatible = getDocWenConnectionDisplay("automatic", "", {
      state: "error",
      mode: "automatic",
      code: "cli_incompatible_version",
      details: {
        incompatibility: "machine_protocol",
        sentProtocol: { name: "docwen.machine", major: 1, minor: 0 },
        supported_protocol: { name: "docwen.machine", major: 2, minor: 0 },
      },
    });
    expect(incompatible).toMatchObject({ state: "error" });
    expect(incompatible.message).toContain("Assistant sent 1.0");
    expect(incompatible.message).toContain("DocWen supports 2.0");
    const oldProduct = getDocWenConnectionDisplay("automatic", "", {
      state: "error",
      mode: "automatic",
      code: "cli_incompatible_version",
      details: {
        incompatibility: "product_version",
        minimumProductVersion: "0.13.0",
        actualProductVersion: "0.12.1",
      },
    });
    expect(oldProduct.message).toContain("0.13.0");
    expect(oldProduct.message).toContain("0.12.1");
    const bundleMismatch = getDocWenConnectionDisplay("automatic", "", {
      state: "error",
      mode: "automatic",
      code: "cli_incompatible_version",
      details: {
        incompatibility: "artifact_bundle",
        expectedArtifactBundleSchema: "docwen.artifact_bundle.v3",
        actualArtifactBundleSchema: "docwen.artifact_bundle.v2",
      },
    });
    expect(bundleMismatch.message).toContain("docwen.artifact_bundle.v3");
    expect(bundleMismatch.message).toContain("docwen.artifact_bundle.v2");
  });

  it("reports when the native dialog cannot open and permits another attempt", async () => {
    const { pickDocWenCliPath } = await import("../src/settings-docwen-location");
    showOpenDialog.mockRejectedValueOnce(new Error("native dialog failed"));
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(pickDocWenCliPath("program", "linux")).resolves.toEqual({
      error: "Could not open the file chooser. Try again.",
    });
    await expect(pickDocWenCliPath("program", "linux")).resolves.toBeNull();
  });

  it("accepts the visible GUI and returns only its sibling CLI", async () => {
    const root = workspace();
    const gui = touch(root, "DocWen.exe");
    const cli = touch(root, "DocWenCLI.exe");
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [gui] });
    const { pickDocWenCliPath } = await import("../src/settings-docwen-location");

    await expect(pickDocWenCliPath("program", "win32")).resolves.toEqual({ path: cli });
    expect(showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ properties: ["openFile"] }));
  });

  it("accepts the extracted folder without recursively searching", async () => {
    const root = workspace();
    const cli = touch(root, "DocWenCLI.exe");
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [root] });
    const { pickDocWenCliPath } = await import("../src/settings-docwen-location");

    await expect(pickDocWenCliPath("directory", "win32")).resolves.toEqual({ path: cli });
    expect(showOpenDialog).toHaveBeenCalledWith({
      title: expect.any(String),
      properties: ["openDirectory"],
    });
  });

  it("keeps the previous setting when an unrelated executable is selected", async () => {
    const root = workspace();
    const other = touch(root, "Other.exe");
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [other] });
    const { pickDocWenCliPath } = await import("../src/settings-docwen-location");

    await expect(pickDocWenCliPath("program", "win32")).resolves.toEqual({ error: expect.stringContaining("DocWen") });
  });

  it("accepts the Ubuntu executable without applying a Windows extension filter", async () => {
    const root = workspace();
    const cli = touch(root, "DocWenCLI", true);
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [cli] });
    const { pickDocWenCliPath } = await import("../src/settings-docwen-location");

    await expect(pickDocWenCliPath("program", "linux")).resolves.toEqual({ path: cli });
    expect(showOpenDialog).toHaveBeenCalledWith({
      title: expect.any(String),
      properties: ["openFile"],
    });
  });
});

function workspace(): string {
  const result = mkdtempSync(path.join(tmpdir(), "docwen-picker-"));
  workspaces.push(result);
  return result;
}

function touch(root: string, filename: string, executable = false): string {
  const target = path.join(root, filename);
  writeFileSync(target, "fixture");
  if (executable) chmodSync(target, 0o755);
  return target;
}
