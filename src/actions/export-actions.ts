import * as path from "node:path";
import { MARKDOWN_SOURCE_LIMIT_BYTES } from "@zhyx91/docwen-machine-client";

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
  RemoteMachineError,
} from "../docwen";
import type { RuntimeRoute } from "../docwen/client";
import { CONVERSION_MEDIA_TYPES, mediaTypeForPath } from "../docwen/formats";
import { admittedActionInput } from "./admitted-input";
import { getElectronOpenDialog } from "../host/electron-dialogs";
import { confirmExport } from "../host/export-review";
import { openResultFolder } from "../host/result-folder";
import { captureExportTarget } from "../host/export-target-snapshot";
import { showNotice } from "../host/notices";
import { conflictPositions, prepareMarkdown, publishSelection, withSelection } from "../host/markdown-selection";
import { VaultReadSnapshot } from "../host/vault-read-snapshot";
import { resolveAbsoluteFilePath } from "../host/vault-files";
import { VaultWriteError } from "../host/vault-write-transaction";
import { t } from "../i18n";
import type { PluginSettings } from "../settings-model";
import { pickItem, type PickerItem } from "../utils/suggest-modal";
import { ActionRunner } from "./action-runner";
import { buildConversionMachineOptions } from "../docwen/task-options";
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

  combine(files: readonly TFile[]): Promise<void> {
    return this.prepare(files[0], "docx", files);
  }

  toXlsx(file: TFile): Promise<void> {
    return this.prepare(file, "xlsx");
  }

  toMarkdown(file: TFile): Promise<void> {
    return this.prepare(file, "md");
  }

  private async prepare(file: TFile, target: ConvertTarget, files: readonly TFile[] = [file]): Promise<void> {
    const originalPath = file.path;
    const paths = files.map(item => item.path);
    const owner = typeof activeWindow === "undefined" ? undefined : activeWindow;
    const assertSelection = () => {
      if (owner && (owner.closed || activeWindow !== owner)) {
        throw new VaultWriteError("vault_target_changed", "The initiating window changed.");
      }
      if (files.some((item, index) => item.path !== paths[index] || (files.length > 1 && this.app.vault.getFileByPath(paths[index]) !== item))) {
        throw new VaultWriteError("vault_target_changed", "An export source moved or was replaced.");
      }
    };
    await this.runner.run(
      { key: `export:${originalPath}`, kind: "export" },
      "noticeExportFailed",
      async (lease) => {
        const { signal } = lease;
        if (files.length > 256 || new Set(files).size !== files.length) {
          throw new VaultWriteError("vault_input_invalid", "Invalid Markdown selection.");
        }
        assertSelection();
        // A collection is one segmented Markdown source. Its first note may be empty.
        if (files.length > 1 && files.some(item => mediaTypeForPath(item.path) !== CONVERSION_MEDIA_TYPES.md)) {
          throw new VaultWriteError("vault_input_invalid", "Expected Markdown notes.");
        }
        const combined = files.length > 1 ? await this.capabilities.combinedWord(signal) : undefined;
        const prepared = combined ? {
          value: { kind: "template" as const, items: combined.items }, warnings: [],
        } : await this.snapshots.run(file, signal, async (snapshot) => {
          const sourceInput = snapshot.sourceInput ?? snapshot.inputs[0];
          const capability = await this.capabilities.requireAction(sourceInput, "convert", signal);
          const route = this.capabilities.requireConversionRoute(capability, target);
          if (route.options.includes("template_name")) {
            return {
              kind: "template" as const,
              items: await this.docwen.templates(target, signal),
            };
          }
          const actionIds = this.capabilities.optimizationActionIds(capability, target);
          const resources = actionIds.length > 0 ? await this.docwen.optimizations(signal) : [];
          return {
            kind: "optimization" as const,
            items: this.capabilities.findApplicableOptimizations(capability, resources, target),
          };
        }, wordSourceBudget(file, target));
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
          await this.execute(files, assertSelection, target, selected, signal, {
            template: selectedTemplate,
            optimization: selectedOptimization,
            numberingSchemeName: async (id, lookupSignal) =>
              (await this.docwen.numberingSchemes(lookupSignal)).find((scheme) => scheme.id === id)?.name,
          }, combined?.route);
        }
      },
    );
  }

  private async execute(
    files: readonly TFile[],
    assertSelection: () => void,
    target: ConvertTarget,
    selected: Pick<ConvertOptions, "template" | "optimization">,
    signal: AbortSignal,
    labels: ExportResourceLabels,
    combined?: RuntimeRoute,
  ): Promise<void> {
    const file = files[0];
    assertSelection();
    const filePath = resolveAbsoluteFilePath(this.app.vault, file);
    if (!filePath) {
      throw new LocalCliError("cli_not_file", "The selected Vault file has no local filesystem path.");
    }
    const outputDirectory = await pickExportOutput(filePath, target);
    if (!outputDirectory || signal.aborted) return;

    const destination = await captureExportTarget(this.app, outputDirectory, signal);
    assertSelection();
    const completed = await withSelection(this.snapshots, files, signal, async (group) => {
      const snapshot = group[0];
      const capturedSource = snapshot.sourceInput ?? snapshot.inputs[0];
      const capability = combined ? undefined : await this.capabilities.requireAction(capturedSource, "convert", signal);
      const route = combined ?? this.capabilities.requireConversionRoute(capability!, target, selected.optimization);
      const mediaType = capability?.admittedFormat.mediaType ?? CONVERSION_MEDIA_TYPES.md;
      const useDetectedFormat = capability !== undefined && capability.admittedFormat.binding !== "original";
      const sourceInput = capability ? await admittedActionInput(this.app, capturedSource, capability, route, signal, selectedRoute =>
        snapshot.getAcceptedDetectedSource(capability.inspection, selectedRoute, input => this.docwen.inspect(input, signal))) : capturedSource;
      if (!sourceInput) return;

      const settings = { ...this.getSettings() };
      const markdown = combined !== undefined || capability?.source.category === "markdown";
      const markdownToWord = target === "docx" && markdown;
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
      if (markdown) {
        Object.assign(options, buildHeadingMergeOptions(settings));
      }

      this.capabilities.requireTaskInputs(route, [sourceInput]);
      const originalPaths = files.map(item => item.path);
      let prepared: Awaited<ReturnType<typeof prepareMarkdown>> | undefined;
      const request: ConvertRequest = {
        ...options, inputs: [sourceInput], sourceInput, outputDirectory,
        capabilityId: route.capabilityId, selectedCapability: route.capability,
        publish: async (root, commit) => {
          await prepared?.check();
          return publishSelection(group, guard => destination.publish(root, commit, () => {
            guard();
            prepared?.assertCurrent();
          }));
        },
      };
      if (markdownToWord) {
        if (settings.proofreadOnConvert) request.checks = buildProofreadChecks(settings);
        const initial = buildConversionMachineOptions(request, mediaType);
        prepared = await prepareMarkdown(this.app, files, group, sourceInput, signal, assertSelection,
          async (plan, images, warnings, active, scheme) => {
            const rows = buildExportSummary(request, mediaType, { template: labels.template, scheme }, plan.effective_options ?? initial);
            assertSelection();
            // Do not queue a new process while the pending plan owns the Windows queue.
            if (files.length > 1) {
              rows.splice(0, 1, ...originalPaths.map((item, i) => ({
                label: t("exportReviewOrder") + " " + (i + 1), value: item,
              })));
              rows.push({ label: t("exportReviewTemplate"), value: t("exportReviewFirstNote") });
            }
            rows.push({ label: t("exportReviewImages"), value: String(images.length) });
            if (warnings.length) rows.push({ label: t("exportReviewWarnings"), value: [...new Set(warnings)].join(", ") });
            return confirmExport(this.app, rows, active);
          });
        request.inputs = [prepared.input];
        if (combined) request.sourceInput = prepared.input;
        request.markdown = prepared.markdown;
      } else {
        const accepted = await confirmExport(this.app, buildExportSummary(request, mediaType, labels), signal);
        if (!accepted || signal.aborted) return;
      }
      assertSelection();
      try {
        return await this.docwen.convert(request, signal);
      } catch (error) {
        if (files.length > 1 && prepared) {
          if (error instanceof RemoteMachineError && error.segmentEvidence) {
            error.details.positions = conflictPositions(prepared.markdown.parts, originalPaths, error.segmentEvidence);
          } else if (error instanceof VaultWriteError && error.code === "vault_input_invalid") {
            error.details.combine = true;
          }
        }
        throw error;
      }
    }, wordSourceBudget(file, target));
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

function wordSourceBudget(file: TFile, target: ConvertTarget): number | undefined {
  return target === "docx" && mediaTypeForPath(file.path) === CONVERSION_MEDIA_TYPES.md
    ? MARKDOWN_SOURCE_LIMIT_BYTES : undefined;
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
