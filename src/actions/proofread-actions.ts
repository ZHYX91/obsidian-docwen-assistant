import { type App, type TFile } from "obsidian";

import { type DocWenClient, type DocWenCapabilityService } from "../docwen";
import { recordFailureWarning, type OperationWarning } from "../docwen/operation-outcome";
import { admittedActionInput } from "./admitted-input";
import { showNotice } from "../host/notices";
import { VaultReadSnapshot } from "../host/vault-read-snapshot";
import { t } from "../i18n";
import type { AssistantView } from "../assistant-view";
import { AssistantSidebarClosedError, type OpenAssistantSidebar } from "../host/assistant-sidebar";
import type { PluginSettings } from "../settings-model";
import { ActionRunner } from "./action-runner";
import { buildProofreadChecks } from "./conversion-options";

export class ProofreadActions {
  private readonly snapshots: VaultReadSnapshot;

  constructor(
    private readonly app: App,
    private readonly docwen: DocWenClient,
    private readonly capabilities: DocWenCapabilityService,
    private readonly getSettings: () => PluginSettings,
    private readonly runner: ActionRunner,
    private readonly openSidebar: OpenAssistantSidebar,
  ) {
    this.snapshots = new VaultReadSnapshot(app);
  }

  async run(file: TFile, view: AssistantView): Promise<void> {
    // No asynchronous gap before begin: a stale request must not replace live work.
    if (!view.captureLifetime()()) return;
    const checks = buildProofreadChecks(this.getSettings());
    if (checks.includes("none")) {
      showNotice(t("proofreadChecksDisabled"));
      return;
    }
    await this.runner.run(
      { key: "proofread", kind: "proofread" },
      "noticeProofreadFailed",
      async (lease) => {
        const environment = view.getReportEnvironment();
        const canPublish = view.ownOperation(lease, file);
        if (!canPublish()) return null;
        let taskWarnings: readonly OperationWarning[] = [];
        const completed = await this.snapshots.run(file, lease.signal, async (snapshot) => {
          const source = snapshot.inputs[0];
          const capability = await this.capabilities.requireAction(source, "validate", lease.signal);
          const admitted = await admittedActionInput(this.app, source, capability, "validate", lease.signal, route =>
            snapshot.getAcceptedDetectedSource(capability.inspection, route, input => this.docwen.inspect(input, lease.signal)));
          if (!admitted || !canPublish()) return null;
          const report = await this.docwen.validate(
            admitted,
            checks,
            lease.signal,
          );
          taskWarnings = report.warnings;
          if (!canPublish()) return null;
          return snapshot.publish(async () => {
            if (!canPublish()) return null;
            view.updateResults(report.issues, file, snapshot.proofreadSourceDigest(), report.producerVersion, environment);
            return report;
          });
        }).catch((error: unknown) => {
          for (const warning of taskWarnings) recordFailureWarning(error, warning);
          throw error;
        });
        const warnings = [...taskWarnings, ...completed.warnings];
        if (completed.value && canPublish()) {
          this.runner.presentCompletion(
            t("noticeProofreadSuccess", { count: String(completed.value.issues.length) }),
            warnings,
          );
        } else if (warnings.length) {
          this.runner.presentWarnings(warnings, "", "cancelled");
        }
        return completed.value;
      },
    );
  }

  async activateAndRun(file: TFile, isActive: () => boolean = () => true): Promise<void> {
    try {
      if (!isActive()) return;
      const view = await this.openSidebar(file);
      if (isActive() && view.getCurrentFile() === file) await this.run(file, view);
    } catch (error) {
      // Closing the requested view is a controlled cancellation. Other host
      // activation failures retain the normal proofreading error surface.
      if (isActive() && !(error instanceof AssistantSidebarClosedError)) {
        this.runner.presentFailure("noticeProofreadFailed", error);
      }
    }
  }

}
