import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n } from "../src/i18n";

const state = vi.hoisted(() => ({
  copied: [] as string[],
  copySucceeds: true,
  modals: [] as Array<{ contentEl: FakeElement; titleEl: FakeElement }>,
  notices: [] as string[],
  noticeActions: [] as Array<() => void>,
}));

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, () => void>();
  text = "";
  open = false;
  isConnected = true;
  readonly attributes = new Map<string, string>();
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  href = "";
  target = "";
  rel = "";

  createEl(_tag: string, options: { text?: string } = {}): FakeElement {
    const child = new FakeElement();
    child.text = options.text ?? "";
    this.children.push(child);
    return child;
  }

  createDiv(): FakeElement {
    return this.createEl("div");
  }

  addEventListener(name: string, listener: () => void): void {
    this.listeners.set(name, listener);
  }

  setText(value: string): void {
    this.text = value;
  }

  empty(): void {
    this.children.length = 0;
  }
}

vi.mock("obsidian", () => ({
  Modal: class Modal {
    readonly titleEl = new FakeElement();
    readonly contentEl = new FakeElement();
    constructor(_app: unknown) {}
    open(): void {
      state.modals.push(this);
      (this as { onOpen?: () => void }).onOpen?.();
    }
    close(): void {
      (this as { onClose?: () => void }).onClose?.();
    }
  },
}));
vi.mock("../src/host/notices", () => ({
  showNotice: (message: string) => state.notices.push(message),
  showNoticeWithAction: (message: string, _label: string, selected: () => void) => {
    state.notices.push(message);
    state.noticeActions.push(selected);
  },
}));
vi.mock("../src/host/clipboard", () => ({
  copyTextToClipboard: async (text: string) => {
    state.copied.push(text);
    return state.copySucceeds;
  },
}));

describe("ActionRunner", () => {
  beforeEach(() => {
    initI18n("en");
    state.copySucceeds = true;
    state.copied.length = 0;
    state.modals.length = 0;
    state.notices.length = 0;
    state.noticeActions.length = 0;
  });

  it("offers warning details and copying only when requested", async () => {
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const runner = new ActionRunner({} as never, new OperationCoordinator());
    runner.presentCompletion("Exported result.md", [{ code: "output_cleanup_failed", phase: "cleanup", detailCode: "EACCES" }]);
    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toContain("Exported result.md");
    expect(state.notices[0]).toContain("result is available");
    expect(state.modals).toHaveLength(0);
    expect(state.copied).toHaveLength(0);
    state.noticeActions[0]();
    expect(state.modals).toHaveLength(1);
    expect(allText(state.modals[0].contentEl)).toContain("completed_with_warnings");
    state.modals[0].contentEl.children.at(-1)?.listeners.get("click")?.();
    await vi.waitFor(() => expect(state.copied).toHaveLength(1));
    expect(JSON.parse(state.copied[0])).toMatchObject({ warnings: [{ detailCode: "EACCES" }] });
  });

  it("shows successful Core diagnostic codes without exposing diagnostic messages", async () => {
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const runner = new ActionRunner({} as never, new OperationCoordinator());
    const secret = "private source text C:\\Vault\\secret.md";

    runner.presentCompletion("Exported result.md", [], [
      { severity: "info", code: "conversion.ok", message: secret },
      { severity: "warning", code: "audit.conversion_loss", message: secret },
    ]);

    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toContain("Exported result.md");
    expect(state.notices[0]).toContain("Warnings: 1. Errors: 0.");
    expect(state.notices[0]).not.toContain("cleanup");
    state.noticeActions[0]();
    const details = allText(state.modals[0].contentEl);
    expect(details).toContain("audit.conversion_loss");
    expect(details).not.toContain("conversion.ok");
    expect(details).not.toContain(secret);
  });

  it("counts wire diagnostics separately from cleanup warnings and redacts unsafe codes", async () => {
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const runner = new ActionRunner({} as never, new OperationCoordinator());
    runner.presentCompletion("Exported result.md", [
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "EACCES" },
    ], [
      { severity: "warning", code: "conversion.loss", message: "private text" },
      { severity: "warning", code: "C:\\private\\note.md", message: "private text" },
      { severity: "error", code: "conversion.partial", message: "private text" },
    ]);
    expect(state.notices[0]).toContain("Warnings: 2. Errors: 1.");
    expect(state.notices[0]).toContain("cleanup");
    state.noticeActions[0]();
    const details = allText(state.modals[0].contentEl);
    expect(details).toContain('"severity": "warning"');
    expect(details).toContain("docwen.diagnostic");
    expect(details).toContain("output_cleanup_failed");
    expect(details).not.toContain("private");
  });

  it("does not label an informational wire diagnostic as a warning", async () => {
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    new ActionRunner({} as never, new OperationCoordinator()).presentCompletion("Exported result.md", [], [
      { severity: "info", code: "conversion.ok", message: "Completed" },
    ]);
    expect(state.notices).toEqual(["Exported result.md"]);
    expect(state.noticeActions).toHaveLength(0);
  });

  it("shows cleanup warnings on cancellation without claiming a result exists", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { recordFailureWarning } = await import("../src/docwen/operation-outcome");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const runner = new ActionRunner({} as never, new OperationCoordinator());
    await runner.run({ key: "proofread", kind: "proofread" }, "noticeProofreadFailed", async () => {
      throw recordFailureWarning(new LocalCliError("cli_cancelled", "cancelled"), {
        code: "input_cleanup_failed", phase: "cleanup", detailCode: "EACCES",
      });
    });
    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toContain("Temporary data cleanup");
    expect(state.notices[0]).not.toContain("result is available");
    state.noticeActions[0]();
    expect(allText(state.modals[0].contentEl)).toContain('"status": "cancelled"');
  });

  it.each([
    ["en", "Export failed", "Temporary data cleanup did not finish"],
    ["zh-cn", "导出失败", "临时数据清理未完成"],
  ] as const)("shows the %s cleanup warning when an export fails and preserves a probe entry", async (locale, failure, warning) => {
    const { DocWenClient } = await import("../src/docwen");
    const publication = await import("../src/docwen/publish-path");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    initI18n(locale);
    const output = await realpath(await mkdtemp(path.join(tmpdir(), "docwen-private-output-")));
    const publish = publication.publishDirectoryNoReplace;
    const machineTask = vi.fn();
    let retained = "";
    const hook = vi.spyOn(publication, "publishDirectoryNoReplace").mockImplementation(async (source, target, guard) => {
      await publish(source, target, guard);
      retained = path.join(target, "private-probe-entry.txt");
      await writeFile(retained, "preserved bytes");
    });
    try {
      const client = new DocWenClient({ runTask: machineTask } as never);
      const runner = new ActionRunner({} as never, new OperationCoordinator());
      await runner.run({ key: "export", kind: "export" }, "noticeExportFailed",
        () => client.convert({ inputs: [], target: "docx", outputDirectory: output }));

      expect(machineTask).not.toHaveBeenCalled();
      expect(state.notices).toHaveLength(1);
      expect(state.notices[0]).toContain(failure);
      expect(state.notices[0]).toContain(warning);
      expect(state.notices[0]).not.toContain(output);
      expect(await readFile(retained, "utf8")).toBe("preserved bytes");
      state.noticeActions[0]();
      const details = allText(state.modals[0].contentEl);
      expect(details).toContain("output_cleanup_failed");
      expect(details).not.toContain("private-probe-entry.txt");
      expect(details).not.toContain("preserved bytes");
    } finally {
      hook.mockRestore();
      await rm(output, { recursive: true, force: true });
    }
  });

  it("localizes incompatible-version failures while preserving their technical identity", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    initI18n("zh-cn");
    state.modals.length = 0;
    state.notices.length = 0;
    const runner = new ActionRunner({} as never, new OperationCoordinator());
    runner.presentFailure("noticeDoctorFailed", new LocalCliError(
      "cli_incompatible_version", "A stable DocWen 0.10.x version is required.",
      { actualProductVersion: "0.9.0" },
    ));
    expect(state.notices).toHaveLength(0);
    expect(state.modals).toHaveLength(1);
    expect(state.modals[0].contentEl.children.some((element) => element.open)).toBe(false);
    expect(state.modals[0].contentEl.children[0].text).toContain("版本不兼容");
    expect(allText(state.modals[0].contentEl)).toContain("cli_incompatible_version");
    expect(allText(state.modals[0].contentEl)).toContain("0.9.0");
  });

  it("identifies an unconfirmed write and does not suggest automatic retry", async () => {
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const { VaultWriteError } = await import("../src/host/vault-write-transaction");
    new ActionRunner({} as never, new OperationCoordinator()).presentFailure("noticeNumberingFailed",
      new VaultWriteError("vault_reconciliation_failed", "write result unknown", { outputState: "unconfirmed" }));
    expect(state.modals).toHaveLength(1);
    expect(allText(state.modals[0].contentEl)).toContain("Check the destination before running again");
  });

  it.each([
    ["en", "unsupported or currently unavailable"],
    ["zh-cn", "不支持或暂时无法使用"],
  ])("explains unavailable local capabilities in %s without opening a protocol-error modal", async (locale, expected) => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    initI18n(locale);
    new ActionRunner({} as never, new OperationCoordinator()).presentFailure("noticeCapabilityFailed",
      new LocalCliError("cli_capability_unavailable", "private raw detail", { mediaType: "text/plain" }));
    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toContain(expected);
    expect(state.modals).toHaveLength(0);
    state.noticeActions[0]();
    expect(allText(state.modals[0].contentEl)).toContain("cli_capability_unavailable");
    expect(allText(state.modals[0].contentEl)).not.toContain("private raw detail");
  });

  it.each(["cli_capability_unavailable", "cli_path_not_configured", "cli_invalid_envelope"] as const)(
    "opens an explicit Details request directly with expanded redacted data for %s", async (code) => {
      const { LocalCliError } = await import("../src/docwen");
      const { ActionRunner } = await import("../src/actions/action-runner");
      const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
      const runner = new ActionRunner({} as never, new OperationCoordinator());
      runner.presentFailure("noticeCapabilityFailed", new LocalCliError(code, "raw private details"), "details");
      expect(state.notices).toHaveLength(0);
      expect(state.modals).toHaveLength(1);
      const disclosure = state.modals[0].contentEl.children.find((element) => element.open);
      expect(disclosure).toBeDefined();
      expect(allText(disclosure!)).toContain(code);
      expect(allText(disclosure!)).not.toContain("raw private details");
      expect(state.copied).toHaveLength(0);
    },
  );

  it.each([
    ["cli_timeout", { timeoutMs: 1500, path: "/private/path" }, "1500"],
    ["cli_health_failed", { checks: [{ id: "config.load", status: "error", message: "/private/path" }] }, "config.load"],
  ] as const)("opens expanded, redacted %s details in the connection card and Doctor notice", async (code, details, expected) => {
    const { configureConnectionActions } = await import("../src/settings-connection");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { LocalCliError } = await import("../src/docwen");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const { DEFAULT_SETTINGS } = await import("../src/settings-model");
    const { t } = await import("../src/i18n");
    const controls = new Map<string, () => void>();
    const setting = {
      setClass: vi.fn(),
      addButton(create: (button: unknown) => void) {
        let label = "";
        create({
          buttonEl: { setAttribute: vi.fn() },
          setButtonText(text: string) { label = text; return this; },
          setDisabled() { return this; },
          onClick(action: () => void) { controls.set(label, action); },
        });
      },
    };
    const plugin = {
      settings: DEFAULT_SETTINGS, manifest: { version: "3.6.4" },
      getSettingsCompatibility: () => ({ status: "compatible" }),
      getGuiConnectionStatus: () => ({ state: "unchecked" }),
      getDocWenConnectionStatus: () => ({
        state: "error", code, details,
      }),
    };
    configureConnectionActions(setting as never, plugin as never, vi.fn());
    controls.get(t("dialogDetails"))!();
    new ActionRunner({} as never, new OperationCoordinator()).presentFailure(
      "noticeDoctorFailed", new LocalCliError(code, "private diagnostic", details),
    );
    state.noticeActions[0]();
    expect(state.modals).toHaveLength(2);
    for (const modal of state.modals) {
      const disclosure = modal.contentEl.children.find((entry) => entry.open);
      expect(disclosure).toBeDefined();
      const text = allText(disclosure!);
      expect(text).toContain(code);
      expect(text).toContain(expected);
      if (code === "cli_health_failed") expect(text).toContain('"status": "fail"');
      expect(text).not.toContain("/private/path");
    }
  });

  it.each(["cli_path_not_configured", "cli_invalid_envelope"] as const)(
    "opens redacted details when copying fails and permits another attempt for %s", async (code) => {
      const { ActionRunner } = await import("../src/actions/action-runner");
      const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
      const { LocalCliError } = await import("../src/docwen");
      const runner = new ActionRunner({} as never, new OperationCoordinator());
      runner.presentFailure("noticeDoctorFailed", new LocalCliError(code, "private failure"));
      const content = state.modals[0].contentEl;
      const copy = findByText(content, "Copy details")!;
      state.copySucceeds = false;
      copy.listeners.get("click")!();
      await vi.waitFor(() => expect(allText(content)).toContain("Copy failed"));
      expect(content.children.find(el => el.open)).toBeDefined();
      expect(allText(content)).not.toContain("private failure");
      expect(copy.text).toBe("Copy details");
      state.copySucceeds = true;
      copy.listeners.get("click")!();
      await vi.waitFor(() => expect(copy.text).toBe("Copied"));
      expect(allText(content)).not.toContain("Copy failed");
      expect(state.copied[0]).toBe(state.copied[1]);
    },
  );

  it("keeps failure details user-initiated instead of overwriting the clipboard", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    state.copied.length = 0;
    state.modals.length = 0;
    state.notices.length = 0;
    const runner = new ActionRunner({} as never, new OperationCoordinator());

    runner.presentFailure(
      "noticeDoctorFailed",
      new LocalCliError("cli_invalid_envelope", "Invalid response", { reason: "bad" }),
    );

    expect(state.notices).toHaveLength(0);
    expect(state.modals).toHaveLength(1);
    expect(state.copied).toHaveLength(0);
    const button = state.modals[0].contentEl.children.at(-1);
    button?.listeners.get("click")?.();
    await vi.waitFor(() => expect(state.copied).toHaveLength(1));
    expect(button?.text).toBe("Copied");
  });

  it("uses one redacted snapshot for preview and copying without serializing private details", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const secret = "private-note token-example /home/user/notes/private.md";
    const details: Record<string, unknown> = {
      outputState: "unconfirmed", actualProductVersion: "0.11.0", expectedProductVersion: "0.12.0",
      exitCode: 7, timeoutMs: 2500, primaryCode: "cli_cancelled",
      path: "C:\\private\\note.md", stdout: secret, stderr: secret,
      cause: secret, config: { password: secret }, command: ["DocWenCLI", secret],
    };
    details.cycle = details;
    Object.defineProperty(details, "maxBytes", { get: () => { throw new Error(secret); } });
    new ActionRunner({} as never, new OperationCoordinator()).presentFailure(
      "noticeDoctorFailed", new LocalCliError("cli_protocol_error", secret, details),
    );
    expect(state.modals).toHaveLength(1);
    const preview = allText(state.modals[0].contentEl);
    expect(preview).not.toContain(secret);
    expect(preview).not.toContain("private");
    expect(preview).toContain("local paths and credentials are omitted");
    expect(state.copied).toHaveLength(0);
    state.modals[0].contentEl.children.at(-1)?.listeners.get("click")?.();
    await vi.waitFor(() => expect(state.copied).toHaveLength(1));
    const copied = JSON.parse(state.copied[0]);
    expect(copied).toMatchObject({ redacted: true, code: "cli_protocol_error", details: {
      outputState: "unconfirmed", actualProductVersion: "0.11.0", expectedProductVersion: "0.12.0",
      exitCode: 7, timeoutMs: 2500, primaryCode: "cli_cancelled",
    } });
    expect(Object.keys(copied.details)).toHaveLength(6);
    expect(state.copied[0]).not.toContain(secret);
    expect(details.cause).toBe(secret);
  });

  it.each([
    ["metadata", "Wait for Obsidian to update its index"],
    ["missing", "Could not find the target of an internal link"],
  ])("explains internal link %s without naming the file or reporting an image", async (linkIssue, message) => {
    const { VaultWriteError } = await import("../src/host/vault-write-transaction");
    const { getErrorDiagnostics, getErrorMessage } = await import("../src/actions/action-errors");
    const error = new VaultWriteError("vault_input_invalid", "private/note.md", { linkIssue, target: "private/note.md" });
    expect(getErrorMessage(error, true)).toContain(message);
    expect(getErrorMessage(error, true)).not.toMatch(/private|image/iu);
    expect(JSON.stringify(getErrorDiagnostics(error))).not.toContain("private");
  });

  it.each([
    ["source", "32 MiB", "Split the note"],
    ["images", "6,000,000 bytes", "Compress the images"],
  ])("shows the specific Word %s budget even in combined exports", async (exportLimit, limit, action) => {
    const { VaultWriteError } = await import("../src/host/vault-write-transaction");
    const { getErrorDiagnostics, getErrorMessage } = await import("../src/actions/action-errors");
    const error = new VaultWriteError("vault_input_invalid", "private/note.md", { exportLimit, combine: true });
    expect(getErrorMessage(error)).toContain(limit);
    expect(getErrorMessage(error)).toContain(action);
    expect(JSON.stringify(getErrorDiagnostics(error))).not.toContain("private");
  });

  it("shows an image name locally while keeping the copyable diagnostics redacted", async () => {
    const { VaultWriteError } = await import("../src/host/vault-write-transaction");
    const { getErrorDiagnostics, getErrorMessage } = await import("../src/actions/action-errors");
    const error = new VaultWriteError("vault_input_invalid", "Internal path: private/marker.png", {
      imageIssue: "missing", imageName: "marker.png",
    });
    expect(getErrorMessage(error, true)).toContain("marker.png");
    expect(getErrorMessage(error, true)).not.toContain("private");
    expect(JSON.stringify(getErrorDiagnostics(error))).not.toContain("marker.png");
    expect(getErrorDiagnostics(error)).toMatchObject({ message: expect.stringContaining("Check the path") });
  });

  it("shows the frame limit in the user's language and retains it in diagnostics", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { getErrorMessage, getErrorDiagnostics } = await import("../src/actions/action-errors");
    const issue = new LocalCliError("cli_machine_frame_too_large", "internal", { limitBytes: 16 * 1024 * 1024 });
    expect(getErrorMessage(issue)).toBe("A DocWen message exceeded the 16 MiB limit.");
    expect(getErrorDiagnostics(issue)).toMatchObject({ code: "cli_machine_frame_too_large", details: { limitBytes: 16777216 } });
  });

  it("offers diagnostics for ordinary failures from the existing notice", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    new ActionRunner({} as never, new OperationCoordinator()).presentFailure(
      "noticeExportFailed", new LocalCliError("cli_input_invalid", "private document contents"),
    );
    expect(state.notices).toHaveLength(1);
    expect(state.modals).toHaveLength(0);
    state.noticeActions[0]();
    expect(state.modals).toHaveLength(1);
    expect(allText(state.modals[0].contentEl)).toContain("cli_input_invalid");
    expect(allText(state.modals[0].contentEl)).not.toContain("private document contents");
  });

  it("does not stringify unknown thrown values", async () => {
    const { getErrorDiagnostics } = await import("../src/actions/action-errors");
    const throwing = { toString: () => { throw new Error("must not serialize"); } };
    expect(getErrorDiagnostics(throwing)).toMatchObject({ code: "", redacted: true, details: {} });
    expect(JSON.stringify(getErrorDiagnostics("private note text"))).not.toContain("private note text");
  });

  it("suppresses user-facing failures for cancelled operations", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    state.notices.length = 0;
    const runner = new ActionRunner({} as never, new OperationCoordinator());

    await runner.run({ key: "proofread", kind: "proofread" }, "noticeProofreadFailed", async () => {
      throw new LocalCliError("cli_cancelled", "closed");
    });

    expect(state.notices).toHaveLength(0);
  });

  it("surfaces cleanup failures even when cancellation was the primary outcome", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    state.modals.length = 0;
    state.notices.length = 0;
    const runner = new ActionRunner({} as never, new OperationCoordinator());

    await runner.run({ key: "proofread", kind: "proofread" }, "noticeProofreadFailed", async () => {
      throw new LocalCliError("cli_cleanup_failed", "Temporary cleanup failed", {
        primaryCode: "cli_cancelled",
      });
    });

    expect(state.notices).toHaveLength(0);
    expect(state.modals).toHaveLength(1);
  });

  it("keeps setup guidance while run exposes redacted native-load and cleanup details on repeated failures", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { recordFailureWarning } = await import("../src/docwen/operation-outcome");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    const runner = new ActionRunner({} as never, new OperationCoordinator(), vi.fn());
    const secret = "/home/user/private-vault/secret.md";

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await runner.run({ key: "export", kind: "export" }, "noticeExportFailed", async () => {
        throw recordFailureWarning(
          new LocalCliError(
            "cli_platform_unsupported",
            `native load failed at ${secret}`,
            { systemCode: "ERR_DLOPEN_FAILED", path: secret },
          ),
          { code: "output_cleanup_failed", phase: "cleanup", detailCode: "EACCES" },
        );
      });
    }

    expect(state.notices).toHaveLength(0);
    expect(state.modals).toHaveLength(2);
    for (const modal of state.modals) {
      const text = allText(modal.contentEl);
      expect(text).toContain("DocWen");
      expect(text).toContain("cli_platform_unsupported");
      expect(text).toContain("ERR_DLOPEN_FAILED");
      expect(text).toContain("output_cleanup_failed");
      expect(text).toContain("EACCES");
      expect(text).not.toContain(secret);
      modal.contentEl.children.at(-1)?.listeners.get("click")?.();
    }
    await vi.waitFor(() => expect(state.copied).toHaveLength(2));
    for (const copiedText of state.copied) {
      const copied = JSON.parse(copiedText);
      expect(copied).toMatchObject({
        redacted: true,
        code: "cli_platform_unsupported",
        details: { systemCode: "ERR_DLOPEN_FAILED" },
        warnings: [{ code: "output_cleanup_failed", phase: "cleanup", detailCode: "EACCES" }],
      });
      expect(copiedText).not.toContain(secret);
    }
  });

  it("turns missing configuration into settings and download actions", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    state.modals.length = 0;
    state.notices.length = 0;
    const openSettings = vi.fn();
    const runner = new ActionRunner({} as never, new OperationCoordinator(), openSettings);

    runner.presentFailure(
      "noticeLaunchFailed",
      new LocalCliError("cli_path_not_configured", "DocWen location is not configured."),
    );

    expect(state.notices).toHaveLength(0);
    expect(state.modals).toHaveLength(1);
    expect(allText(state.modals[0].contentEl)).toContain("cli_path_not_configured");
    expect(allText(state.modals[0].contentEl)).toContain("Copy details");
    const button = findByText(state.modals[0].contentEl, "Open plugin settings");
    expect(button).toBeDefined();
    button?.listeners.get("click")?.();
    expect(openSettings).toHaveBeenCalledOnce();

    state.modals.length = 0;
    runner.presentFailure(
      "noticeLaunchFailed",
      new LocalCliError("cli_alias_not_found", "DocWen alias is unavailable."),
    );
    expect(state.modals).toHaveLength(1);
    expect(allText(state.modals[0].contentEl)).toContain("Microsoft Store");
    expect(allText(state.modals[0].contentEl)).toContain("portable ZIP");
  });

  it("preserves the error code and localized summary without raw exception text", async () => {
    const { LocalCliError } = await import("../src/docwen");
    const { ActionRunner } = await import("../src/actions/action-runner");
    const { OperationCoordinator } = await import("../src/runtime/operation-coordinator");
    state.modals.length = 0;
    state.notices.length = 0;
    const runner = new ActionRunner({} as never, new OperationCoordinator());

    runner.presentFailure(
      "noticeDoctorFailed",
      new LocalCliError("cli_invalid_envelope", "Invalid response"),
    );

    expect(state.notices).toHaveLength(0);
    expect(state.modals).toHaveLength(1);
    expect(allText(state.modals[0].contentEl)).toContain("cli_invalid_envelope");
    expect(allText(state.modals[0].contentEl)).not.toContain("Invalid response");
    expect(allText(state.modals[0].contentEl)).toContain("cli_invalid_envelope");
  });
});

function allText(element: FakeElement): string {
  return [element.text, ...element.children.map(allText)].join(" ");
}

function findByText(element: FakeElement, value: string): FakeElement | undefined {
  if (element.text === value) return element;
  for (const child of element.children) {
    const match = findByText(child, value);
    if (match) return match;
  }
  return undefined;
}

it.each(["zh-cn", "zh-tw", "en", "de", "fr", "ru", "pt", "ja", "ko", "es", "vi", "ar"])(
  "keeps the 2.1 upgrade and combined conflict guidance local in %s", async locale => {
    const { LocalCliError, RemoteMachineError } = await import("../src/docwen");
    const { getErrorDiagnostics, getErrorMessage } = await import("../src/actions/action-errors");
    const { t } = await import("../src/i18n");
    initI18n(locale);
    const upgrade = new LocalCliError("cli_incompatible_version", "", { sentProtocol: { name: "docwen.machine", major: 2, minor: 1 } });
    expect(getErrorMessage(upgrade)).toBe(t("errorBoundExportUnavailable"));
    expect(getErrorMessage(upgrade)).toContain("2.1");
    const positions = ["private/note.md:7:3"];
    const error = new RemoteMachineError("invalid_request", "segment_duplicate_tag", "", false, { positions }, {
      source: { input_id: "source", sha256: "1".repeat(64), encoding: "utf-8",
        coordinate_system: "unicode_code_point", offset_base: 0, range_end: "exclusive" },
      locations: [{ segment_id: "s1", range: { start: 0, end: 1 } }],
    });
    expect(getErrorMessage(error, true)).toBe(t("errorCombineDuplicate") + "\n" + positions[0]);
    expect(JSON.stringify(getErrorDiagnostics(error))).not.toContain("private");
  },
);
