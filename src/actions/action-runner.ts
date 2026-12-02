import { type App, Modal } from "obsidian";

import { DOCWEN_PRODUCT_NAME, DOCWEN_RELEASES_URL, DOCWEN_STORE_URL } from "../docwen/links";
import { copyTextToClipboard } from "../host/clipboard";
import { showNotice, showNoticeWithAction, type NoticeAction } from "../host/notices";
import { getFailureWarnings, type OperationWarning } from "../docwen/operation-outcome";
import { applyInterfaceLocale } from "../host/interface-locale";
import { t, type Translations } from "../i18n";
import { diagnosticCode } from "./diagnostic-details";
import {
  OperationCoordinator,
  type OperationLease,
  type OperationRequest,
} from "../runtime/operation-coordinator";
import { getErrorDiagnostics, getErrorMessage, getLocalErrorCode, isCancellationError } from "./action-errors";

type FailureNoticeKey = {
  [K in keyof Translations]: K extends `notice${string}Failed` ? K : never;
}[keyof Translations];

const SETUP_ERROR_CODES = new Set([
  "cli_path_not_configured",
  "cli_alias_not_found",
  "cli_platform_unsupported",
  "cli_not_found",
  "cli_not_file",
  "cli_not_executable",
  "cli_wrong_filename",
]);

const TECHNICAL_DETAIL_CODES = new Set([
  "cli_incompatible_version",
  "cli_integrity_error",
  "cli_invalid_envelope",
  "cli_invalid_response",
  "cli_machine_protocol_error",
  "cli_protocol_error",
  "cli_cleanup_failed",
  "vault_reconciliation_failed",
]);

export class ActionRunner {
  constructor(
    private readonly app: App,
    private readonly operations: OperationCoordinator,
    private readonly openSettings: (() => void) | null = null,
  ) {}

  async run<T>(
    operation: OperationRequest,
    failureNotice: FailureNoticeKey,
    work: (lease: OperationLease) => Promise<T>,
  ): Promise<T | undefined> {
    let lease: OperationLease | null = null;
    try {
      lease = this.operations.begin(operation);
      const result = await work(lease);
      return lease.isCurrent() ? result : undefined;
    } catch (error) {
      if (!isCancellationError(error)) this.presentFailure(failureNotice, error);
      else this.presentWarnings(getFailureWarnings(error), "", "cancelled");
      return undefined;
    } finally {
      lease?.finish();
    }
  }

  presentFailure(failureNotice: FailureNoticeKey, error: unknown, presentation: "automatic" | "details" = "automatic"): void {
    const code = getLocalErrorCode(error) ?? "";
    const summary = getErrorMessage(error, true);
    const warnings = getFailureWarnings(error);
    const failureMessage = t(failureNotice, { error: summary });
    const notice = warnings.some((warning) => warning.phase === "cleanup")
      ? `${failureMessage}\n${t("noticeCleanupWarning")}` : failureMessage;
    const detailsText = JSON.stringify(getErrorDiagnostics(error), null, 2);
    if (presentation === "details") {
      new OperationDetailsModal(this.app, notice, detailsText).open();
      return;
    }
    if (SETUP_ERROR_CODES.has(code)) {
      new DocWenSetupModal(this.app, this.openSettings, notice, detailsText).open();
      return;
    }

    const showTechnicalDetails = code === "" || TECHNICAL_DETAIL_CODES.has(code);
    if (warnings.length > 0 || !showTechnicalDetails) {
      showNoticeWithAction(notice, t("dialogDetails"), () => {
        new OperationDetailsModal(this.app, notice, detailsText).open();
      });
      return;
    }

    // Internal/protocol failures get one detailed surface instead of a notice
    // immediately followed by a second modal for the same event.
    new OperationDetailsModal(this.app, notice, detailsText, false).open();
  }

  presentCompletion(
    summary: string,
    warnings: readonly OperationWarning[],
    diagnostics: readonly unknown[] = [],
    action?: NoticeAction,
  ): void {
    const safeDiagnostics = safeCompletionDiagnostics(diagnostics);
    if (warnings.length === 0 && safeDiagnostics.length === 0) {
      if (action) showNoticeWithAction(summary, action.label, action.run);
      else showNotice(summary);
    } else this.presentWarnings(warnings, summary, "completed_with_warnings", safeDiagnostics, action);
  }

  presentWarnings(
    warnings: readonly OperationWarning[],
    summary = "",
    status: "prepared_with_warnings" | "completed_with_warnings" | "cancelled" = "prepared_with_warnings",
    diagnostics: readonly SafeCompletionDiagnostic[] = [],
    action?: NoticeAction,
  ): void {
    if (warnings.length === 0 && diagnostics.length === 0) return;
    const message = [
      summary,
      diagnostics.length > 0 ? t("noticeConversionDiagnostics", {
        warnings: String(diagnostics.filter((item) => item.severity === "warning").length),
        errors: String(diagnostics.filter((item) => item.severity === "error").length),
      }) : "",
      warnings.length > 0 ? t(status === "completed_with_warnings" ? "noticeCompletedWithWarnings" : "noticeCleanupWarning") : "",
    ]
      .filter(Boolean).join("\n");
    const details = JSON.stringify({ status, warnings, diagnostics }, null, 2);
    showNoticeWithAction(message, t("dialogDetails"), () => {
      new OperationDetailsModal(this.app, message, details).open();
    }, action ? [action] : []);
  }
}

type SafeCompletionDiagnostic = {
  severity: "warning" | "error";
  code: string;
};

function safeCompletionDiagnostics(diagnostics: readonly unknown[]): SafeCompletionDiagnostic[] {
  const result: SafeCompletionDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (typeof diagnostic !== "object" || diagnostic === null || Array.isArray(diagnostic)) continue;
    const item = diagnostic as Record<string, unknown>;
    if (item.severity !== "warning" && item.severity !== "error") continue;
    const code = diagnosticCode(item.code);
    result.push({ severity: item.severity, code: code || "docwen.diagnostic" });
  }
  return result;
}


class DocWenSetupModal extends Modal {
  constructor(
    app: App,
    private readonly openSettings: (() => void) | null,
    private readonly failureSummary: string,
    private readonly detailsText: string,
  ) {
    super(app);
  }

  override onOpen(): void {
    applyInterfaceLocale(this.titleEl, this.contentEl);
    this.titleEl.setText(t("dialogDocWenSetupTitle"));
    this.contentEl.createEl("p", { text: t("settingsDownloadDocWenDesc") });
    this.contentEl.createEl("p", { text: t("settingsConnectionModeDesc") });
    const actions = this.contentEl.createDiv({ cls: "docwen-modal-actions" });
    const settingsButton = actions.createEl("button", {
      text: t("dialogOpenSettings"),
      cls: "mod-cta",
      attr: { type: "button" },
    });
    settingsButton.addEventListener("click", () => {
      this.close();
      this.openSettings?.();
    });
    if (process.platform === "win32") {
      const storeLink = actions.createEl("a", { text: t("settingsGetFromStore") });
      storeLink.href = DOCWEN_STORE_URL;
      storeLink.target = "_blank";
      storeLink.rel = "noopener noreferrer";
    }
    const releasesLink = actions.createEl("a", { text: t("settingsDownloadPortable") });
    releasesLink.href = DOCWEN_RELEASES_URL;
    releasesLink.target = "_blank";
    releasesLink.rel = "noopener noreferrer";

    renderDiagnostics(this.contentEl, this.failureSummary, this.detailsText, false);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

export class OperationDetailsModal extends Modal {
  constructor(
    app: App,
    private readonly summary: string,
    private readonly detailsText: string,
    private readonly expanded = true,
  ) {
    super(app);
  }

  override onOpen(): void {
    applyInterfaceLocale(this.titleEl, this.contentEl);
    this.titleEl.setText(DOCWEN_PRODUCT_NAME);
    renderDiagnostics(this.contentEl, this.summary, this.detailsText, this.expanded);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

function renderDiagnostics(content: HTMLElement, summary: string, text: string, expanded: boolean): void {
  content.createEl("p", { text: summary });
  const details = content.createEl("details", { cls: "docwen-error-details" });
  details.open = expanded;
  details.createEl("summary", { text: t("dialogDetails") });
  details.createEl("p", { text: t("dialogDiagnosticsPrivacy") });
  const preview = details.createEl("pre", { text, attr: { dir: "ltr", tabindex: "0" } });
  preview.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "a") return;
    const selection = preview.ownerDocument.getSelection();
    if (!selection) return;
    event.preventDefault();
    selection.selectAllChildren(preview);
  });
  const status = content.createDiv({ attr: { role: "status" } });
  const copy = content.createEl("button", {
    text: t("dialogCopyDetails"), cls: "mod-cta", attr: { type: "button" },
  });
  let copying = false;
  copy.addEventListener("click", () => {
    if (copying || !copy.isConnected) return;
    copying = true;
    copy.setAttribute("aria-disabled", "true");
    void copyTextToClipboard(text).then((copied) => {
      copying = false;
      if (!copy.isConnected) return;
      copy.setAttribute("aria-disabled", "false");
      copy.setText(t(copied ? "dialogCopied" : "dialogCopyDetails"));
      status.setText(copied ? "" : t("dialogCopyFailed"));
      if (!copied) details.open = true;
    });
  });
}
