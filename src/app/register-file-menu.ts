import { TFile, type Menu, type Plugin, type TAbstractFile } from "obsidian";

import type { ExportActions } from "../actions/export-actions";
import type { GuiActions } from "../actions/gui-actions";
import type { NumberingActions } from "../actions/numbering-actions";
import type { ProofreadActions } from "../actions/proofread-actions";
import type { ActionRunner } from "../actions/action-runner";
import { LocalCliError, type DocWenCapabilityService, type FileCapability } from "../docwen";
import { getFailureWarnings, recordFailureWarning } from "../docwen/operation-outcome";
import { resolveAbsoluteFilePath, resolveTargetFile } from "../host/vault-files";
import { showNotice } from "../host/notices";
import { t } from "../i18n";
import { pickItem } from "../utils/suggest-modal";

type MenuItemWithOptionalSubmenu = { setSubmenu?: () => Menu };

type MenuEntry = {
  readonly title: string;
  readonly icon: string;
  readonly action?: () => Promise<void> | void;
};

export interface FileMenuActions {
  readonly runner: ActionRunner;
  readonly exports: ExportActions;
  readonly gui: GuiActions;
  readonly numbering: NumberingActions;
  readonly proofread: ProofreadActions;
  readonly capabilities: DocWenCapabilityService;
  readonly presentCapabilityFailure: (error: Error, presentation?: "details") => void;
}

export function registerFileMenu(plugin: Plugin, actions: FileMenuActions): void {
  let disposed = false;
  plugin.register(() => { disposed = true; });
  plugin.registerEvent(plugin.app.workspace.on("files-menu", (menu, selected) => {
    if (selected.length < 2 || !selected.every((item): item is TFile =>
      item instanceof TFile && ["md", "markdown"].includes(item.extension.toLowerCase()))) return;
    const files = [...selected];
    const paths = files.map(file => file.path);
    addEntry(menu, actionEntry("contextMenuCombineDocx", "file-output", async () => {
      if (files.some((file, i) => file.path !== paths[i] || plugin.app.vault.getFileByPath(paths[i]) !== file)) {
        showNotice(t("contextMenuTargetChanged"));
        return;
      }
      await actions.exports.combine(files);
    }), true, () => !disposed);
  }));
  plugin.registerEvent(
    plugin.app.workspace.on("file-menu", (menu: Menu, abstractFile: TAbstractFile) => {
      const targetFile = resolveTargetFile(abstractFile);
      if (!targetFile) return;
      const filePath = resolveAbsoluteFilePath(plugin.app.vault, targetFile);
      if (!filePath) return;

      const vaultPath = targetFile.path;
      let reportedChange = false;
      const isActive = (): boolean => {
        if (disposed || reportedChange) return false;
        if (targetFile.path === vaultPath && plugin.app.vault.getFileByPath(vaultPath) === targetFile) return true;
        reportedChange = true;
        showNotice(t("contextMenuTargetChanged"));
        return false;
      };
      const cached = actions.capabilities.peek(filePath);
      if (!cached || cached instanceof Error) void actions.capabilities.preload(filePath);
      const folderTargetPath = targetFile === abstractFile ? null : targetFile.path;
      const chooseActions = async (): Promise<void> => {
        if (!isActive()) return;
        const action = await actions.runner.run({ key: `file-menu:${filePath}`, kind: "choose-action" }, "noticeCapabilityFailed", async (lease) => {
          showNotice(t("contextMenuLoading"));
          let current: FileCapability;
          try {
            // The picker displays the same menu preview already requested above.
            // The selected command still inspects its own frozen input before acting.
            current = await actions.capabilities.previewFile(filePath, lease.signal, false);
          } catch (error) {
            if (lease.isCurrent() && isActive()) throw error;
            if (error instanceof LocalCliError && error.code === "cli_cleanup_failed") throw error;
            const warnings = getFailureWarnings(error).filter((warning) => warning.phase === "cleanup");
            if (warnings.length === 0) return;
            const cancelled = new LocalCliError("cli_cancelled", "The file-menu lookup was cancelled.");
            for (const warning of warnings) recordFailureWarning(cancelled, warning);
            throw cancelled;
          }
          if (!lease.isCurrent() || !isActive()) return;
          const available = actionSections(current, targetFile, folderTargetPath, actions, chooseActions, isActive)
            .flat().filter((entry) => entry.action !== undefined);
          if (available.length === 0) {
            showNotice(t("contextMenuNoActions"));
            return;
          }
          const chosen = await pickItem(
            plugin.app,
            available.map((entry, index) => ({
              id: String(index), label: entry.title, description: targetFile.path,
            })),
            t("contextMenuChooseAction"),
            lease.signal,
          );
          return chosen ? available[Number(chosen.id)]?.action : undefined;
        });
        if (action && isActive()) await action();
      };
      let usedFallback = false;

      menu.addItem((item) => {
        const optional = item as unknown as MenuItemWithOptionalSubmenu;
        if (typeof optional.setSubmenu === "function") {
          item.setTitle(t("contextMenuSubmenuTitle")).setIcon("file-text");
          renderSubmenu(optional.setSubmenu(), cached, targetFile, filePath, folderTargetPath, actions, chooseActions, isActive);
          return;
        }

        usedFallback = true;
        item
          .setTitle(prefixed(t("contextMenuOpenInDocWen")))
          .setIcon("external-link")
          .onClick(() => { if (isActive()) void actions.gui.open(filePath); });
      });

      if (usedFallback) {
        for (const section of actionSections(cached, targetFile, folderTargetPath, actions, chooseActions, isActive)) {
          for (const action of section) addEntry(menu, action, true, isActive);
        }
      }
    }),
  );
}

function renderSubmenu(
  menu: Menu,
  cached: FileCapability | Error | null,
  file: NonNullable<ReturnType<typeof resolveTargetFile>>,
  filePath: string,
  folderTargetPath: string | null,
  actions: FileMenuActions,
  chooseActions: () => Promise<void>,
  isActive: () => boolean,
): void {
  const sections = actionSections(cached, file, folderTargetPath, actions, chooseActions, isActive);
  sections.push([{
    title: t("contextMenuOpenInDocWen"),
    icon: "external-link",
    action: () => actions.gui.open(filePath),
  }]);
  sections.forEach((section, index) => {
    if (index > 0) menu.addSeparator();
    for (const action of section) addEntry(menu, action, false, isActive);
  });
}

function actionSections(
  cached: FileCapability | Error | null,
  file: NonNullable<ReturnType<typeof resolveTargetFile>>,
  folderTargetPath: string | null,
  actions: FileMenuActions,
  chooseActions: () => Promise<void>,
  isActive: () => boolean,
): MenuEntry[][] {
  const sections: MenuEntry[][] = [];
  if (folderTargetPath !== null) {
    sections.push([{
      title: t("contextMenuFolderTarget", { path: folderTargetPath }),
      icon: "file-symlink",
    }]);
  }
  if (cached instanceof Error) {
    sections.push([{
      title: t("contextMenuCapabilityUnavailable"),
      icon: "alert-triangle",
      action: () => actions.presentCapabilityFailure(cached, "details"),
    }, {
      title: t("contextMenuChooseAction"),
      icon: "list",
      action: chooseActions,
    }]);
    return sections;
  }
  if (!cached) {
    sections.push([{ title: t("contextMenuChooseAction"), icon: "list", action: chooseActions }]);
    return sections;
  }

  const conversion: MenuEntry[] = [];
  const canConvert = (target: "md" | "docx" | "xlsx") =>
    actions.capabilities.findConversionRoute(cached, target) !== null || (target === "docx" && cached.markdownWordUpgrade === true);
  if (canConvert("md")) {
    conversion.push(actionEntry("contextMenuConvertToMd", "file-text", () => actions.exports.toMarkdown(file)));
  }
  if (canConvert("docx")) {
    conversion.push(actionEntry("contextMenuConvertToDocx", "file-output", () => actions.exports.toDocx(file)));
  }
  if (canConvert("xlsx")) {
    conversion.push(actionEntry("contextMenuConvertToXlsx", "table", () => actions.exports.toXlsx(file)));
  }
  if (conversion.length > 0) sections.push(conversion);

  const editing: MenuEntry[] = [];
  if (actions.capabilities.supportsAction(cached, "number markdown")) {
    editing.push(actionEntry("contextMenuAddNumbering", "list-ordered", () => actions.numbering.add(file)));
    editing.push(actionEntry("contextMenuRemoveNumbering", "list-x", () => actions.numbering.remove(file)));
  }
  if (actions.capabilities.supportsAction(cached, "validate")) {
    editing.push(actionEntry("contextMenuProofread", "check-circle",
      () => actions.proofread.activateAndRun(file, isActive)));
  }
  if (editing.length > 0) sections.push(editing);
  return sections;
}

function actionEntry(
  title: Parameters<typeof t>[0],
  icon: string,
  action: () => Promise<void>,
): MenuEntry {
  return { title: t(title), icon, action };
}

function addEntry(menu: Menu, entry: MenuEntry, withPrefix: boolean, isActive: () => boolean): void {
  menu.addItem((item) => {
    item.setTitle(withPrefix ? prefixed(entry.title) : entry.title).setIcon(entry.icon);
    if (entry.action) item.onClick(() => { if (isActive()) void entry.action?.(); });
    else item.setDisabled(true);
  });
}

function prefixed(title: string): string {
  return `${t("contextMenuSubmenuTitle")}: ${title}`;
}
