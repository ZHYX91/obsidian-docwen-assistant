import * as path from "node:path";

import { type App, type TFile } from "obsidian";

import {
  type ConvertOptions,
  type ConvertRequest,
  type ConvertTarget,
  type DocWenClient,
  type DocWenCapabilityService,
  type TemplateItem,
  type OptimizationItem,
  LocalCliError,
} from "../docwen";
import { admittedActionInput } from "./admitted-input";
import { getElectronOpenDialog } from "../host/electron-dialogs";
import { confirmExport } from "../host/export-review";
import { openResultFolder } from "../host/result-folder";
import { captureExportTarget } from "../host/export-target-snapshot";
import { showNotice } from "../host/notices";
import { VaultReadSnapshot } from "../host/vault-read-snapshot";
import { resolveAbsoluteFilePath } from "../host/vault-files";
import { VaultWriteError } from "../host/vault-write-transaction";
import { t } from "../i18n";
import type { PluginSettings } from "../settings-model";
import { pickItem, type PickerItem } from "../utils/suggest-modal";
import { ActionRunner } from "./action-runner";
import { buildExportSummary, type ExportResourceLabels } from "./export-summary";
import {
  buildHeadingMergeOptions,
  buildMarkdownExportOptions,
  buildNumberingOptions,
  buildProofreadChecks,
} from "./conversion-options";

export class ExportActions {
  private readonly snapshots: VaultReadSnapshot;

  constructor(
    private readonly app: App,
    private readonly docwen: DocWenClient,
    private readonly capabilities: DocWenCapabilityService,
    private readonly getSettings: () => PluginSettings,
    private readonly runner: ActionRunner,
  ) {
    this.snapshots = new VaultReadSnapshot(app);
  }

  toDocx(file: TFile): Promise<void> {
    return this.prepare(file, "docx");
  }

  toXlsx(file: TFile): Promise<void> {
    return this.prepare(file, "xlsx");
  }

  toMarkdown(file: TFile): Promise<void> {
    return this.prepare(file, "md");
  }

  private async prepare(file: TFile, target: ConvertTarget): Promise<void> {
    const originalPath = file.path;
    await this.runner.run(
      { key: `export:${originalPath}`, kind: "export" },
      "noticeExportFailed",
      async (lease) => {
        const { signal } = lease;
        const prepared = await this.snapshots.run(file, signal, async (snapshot) => {
          const sourceInput = snapshot.sourceInput ?? snapshot.inputs[0];
          const capability = await this.capabilities.requireAction(sourceInput, "convert", signal);
          const route = this.capabilities.requireConversionRoute(capability, target);
          if (route.options.includes("template_name")) {
            return {
              kind: "template" as const,
              items: await this.docwen.templates(target, signal),
              contentSha256: snapshot.contentSha256,
            };
          }
          const actionIds = this.capabilities.optimizationActionIds(capability, target);
          const resources = actionIds.length > 0 ? await this.docwen.optimizations(signal) : [];
          return {
            kind: "optimization" as const,
            items: this.capabilities.findApplicableOptimizations(capability, resources, target),
            contentSha256: snapshot.contentSha256,
          };
        });
        if (!lease.isCurrent()) {
          if (prepared.warnings.length) this.runner.presentWarnings(prepared.warnings, "", "cancelled");
          return;
        }
        this.runner.presentWarnings(prepared.warnings);
        const selection = prepared.value;
        const selected: Pick<ConvertOptions, "template" | "optimization"> = {};
        let selectedTemplate: TemplateItem | undefined;
        let selectedOptimization: OptimizationItem | undefined;
        if (selection.kind === "template") {
          if (selection.items.length === 0 && target !== "xlsx") {
            showNotice(t("noticeNoTemplatesAvailable"));
            return;
          }
          if (selection.items.length > 0) {
            const direct: PickerItem = { id: "", label: t("pickerNoSpreadsheetTemplate") };
            const items = selection.items.map(templatePickerItem);
            if (target === "xlsx") items.unshift(direct);
            const chosen = await pickItem(this.app, items, t("pickerTemplatePlaceholder"), signal);
            if (!chosen || !lease.isCurrent()) return;
            if (chosen !== direct) {
              selected.template = chosen.id;
              selectedTemplate = selection.items.find((item) => item.id === chosen.id);
            }
          }
        } else if (selection.items.length > 0) {
          const items: PickerItem[] = [
            { id: "__none__", label: t("pickerNoOptimization") },
            ...selection.items.map((item) => ({ id: item.id, label: item.name, description: item.description })),
          ];
          const chosen = await pickItem(this.app, items, t("pickerOptimizationPlaceholder"), signal);
          if (!chosen || !lease.isCurrent()) return;
          if (chosen.id !== "__none__") {
            selected.optimization = chosen.id;
            selectedOptimization = selection.items.find((item) => item.id === chosen.id);
          }
        }
        if (lease.isCurrent()) {
          await this.execute(file, { path: originalPath, contentSha256: selection.contentSha256 }, target, selected, signal, {
            template: selectedTemplate,
            optimization: selectedOptimization,
            numberingSchemeName: async (id, lookupSignal) =>
              (await this.docwen.numberingSchemes(lookupSignal)).find((scheme) => scheme.id === id)?.name,
          });
        }
      },
    );
  }

  private async execute(
    file: TFile,
    preparedSource: { path: string; contentSha256: string },
    target: ConvertTarget,
    selected: Pick<ConvertOptions, "template" | "optimization">,
    signal: AbortSignal,
    labels: ExportResourceLabels,
  ): Promise<void> {
    const assertOriginalPath = () => {
      if (file.path !== preparedSource.path) {
        throw new VaultWriteError("vault_target_changed", "The source was renamed while preparing the export.");
      }
    };
    assertOriginalPath();
    const filePath = resolveAbsoluteFilePath(this.app.vault, file);
    if (!filePath) {
      throw new LocalCliError("cli_not_file", "The selected Vault file has no local filesystem path.");
    }
    const outputDirectory = await pickExportOutput(filePath, target);
    if (!outputDirectory || signal.aborted) return;

    const destination = await captureExportTarget(this.app, outputDirectory, signal);
    assertOriginalPath();
    const completed = await this.snapshots.run(file, signal, async (snapshot) => {
      if (snapshot.contentSha256 !== preparedSource.contentSha256) {
        throw new VaultWriteError("vault_content_conflict", "The source changed while preparing the export.");
      }
      const capturedSource = snapshot.sourceInput ?? snapshot.inputs[0];
      const capability = await this.capabilities.requireAction(capturedSource, "convert", signal);
      const route = this.capabilities.requireConversionRoute(capability, target, selected.optimization);
      const { mediaType, binding } = capability.admittedFormat;
      const useDetectedFormat = binding !== "original";
      const sourceInput = await admittedActionInput(this.app, capturedSource, capability, route, signal, selectedRoute =>
        snapshot.getAcceptedDetectedSource(capability.inspection, selectedRoute, input => this.docwen.inspect(input, signal)));
      if (!sourceInput) return;

      const settings = { ...this.getSettings() };
      const markdownToWord = target === "docx" && capability.source.category === "markdown";
      const options: ConvertOptions = {
        target,
        ...selected,
        useDetectedFormat,
        supportedOptions: route.options,
      };
      if (target === "md") {
        Object.assign(options, buildMarkdownExportOptions(settings));
        if (route.options.some((name) => ["remove_numbering", "add_numbering", "numbering_scheme"].includes(name))) {
          Object.assign(
            options,
            buildNumberingOptions(
              settings,
              settings.docToMdCleanNumbering,
              settings.docToMdAddNumbering,
            ),
          );
        }
      }
      if (markdownToWord) {
        Object.assign(
          options,
          buildNumberingOptions(
            settings,
            settings.mdToDocCleanNumbering,
            settings.mdToDocAddNumbering,
          ),
        );
      }
      if (capability.source.category === "markdown") {
        Object.assign(options, buildHeadingMergeOptions(settings));
      }

      // Preserve authored dialect syntax and let the same effective DocWen
      // configuration govern direct conversion and Assistant export.
      const declaredMarkdown = markdownToWord
        ? await snapshot.getDeclaredMarkdownInputs(sourceInput.mediaType) : undefined;
      const taskInputs = (declaredMarkdown?.inputs ?? snapshot.inputs).map((input) =>
        useDetectedFormat && input === capturedSource ? sourceInput : input);
      this.capabilities.requireTaskInputs(route, taskInputs);

      const request: ConvertRequest = {
        ...options,
        markdownResourceBindings: declaredMarkdown?.resourceBindings,
        inputs: taskInputs,
        sourceInput,
        outputDirectory,
        capabilityId: route.capabilityId,
        selectedCapability: route.capability,
        publish: (root, commit) => snapshot.publish((assertIdentity) => destination.publish(root, commit, assertIdentity)),
      };
      if (markdownToWord && settings.proofreadOnConvert) {
        request.checks = buildProofreadChecks(settings);
      }
      const accepted = await confirmExport(this.app, buildExportSummary(
        request, mediaType, labels,
      ), signal);
      if (!accepted || signal.aborted) return;
      return this.docwen.convert(request, signal);
    });
    if (completed.value) {
      this.runner.presentCompletion(
        t("noticeExportSuccess", { filename: portableBasename(completed.value.output) }),
        [...completed.value.warnings, ...completed.warnings],
        completed.value.diagnostics,
        {
          label: t("dialogOpenResultFolder"),
          run: () => {
            const folder = completed.value!.resultDirectory ?? path.dirname(completed.value!.output);
            void openResultFolder(folder).then((opened) => {
              if (!opened) showNotice(t("noticeOpenResultFolderFailed", { path: folder }));
            });
          },
        },
      );
    } else {
      this.runner.presentWarnings(completed.warnings);
    }
  }
}

function templatePickerItem(item: TemplateItem): PickerItem {
  const origin = item.origin === "builtin" ? t("pickerTemplateBuiltin") : t("pickerTemplateCustom");
  const status = item.isDefault ? `${origin} · ${t("pickerTemplateDefault")}` : origin;
  return {
    id: item.id,
    label: item.isDefault ? `★ ${item.name}` : item.name,
    description: item.description ? `${status} · ${item.description}` : status,
  };
}

function portableBasename(filePath: string): string {
  return path.posix.basename(filePath.replace(/\\/gu, "/"));
}

async function pickExportOutput(filePath: string, target: ConvertTarget): Promise<string | null> {
  const dialog = getElectronOpenDialog();
  if (!dialog) throw new LocalCliError("cli_spawn_failed", "Directory dialog is unavailable.");
  const result = await dialog.showOpenDialog({
    title: `DocWen — ${target.toUpperCase()} — ${t("dialogExportDirectory")}`,
    defaultPath: path.dirname(filePath),
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled || result.filePaths.length !== 1 ? null : path.resolve(result.filePaths[0]);
}
