import { Setting } from "obsidian";

import { getUnsupportedPlatformMessage, getWindowsOwnerRecoveryMessage } from "./actions/action-errors";
import { LocalCliError } from "./docwen/errors";
import type { DocWenConnectionStatus } from "./docwen/connection-status";
import { DOCWEN_RELEASES_URL, DOCWEN_STORE_URL } from "./docwen/links";
import { resolveDocWenCliPath } from "./docwen/path";
import { getElectronOpenDialog } from "./host/electron-dialogs";
import { t } from "./i18n";
import type { DocWenConnectionMode } from "./settings-model";

export type DocWenLocationKind = "program" | "directory";
export type DocWenPathStatus = {
  message: string;
  state: "valid" | "error" | "empty";
};

export function configureDocWenLocationSetting(
  setting: Setting,
  value: string,
  selectLocation: (kind: DocWenLocationKind) => void,
  readOnly = false,
): void {
  setting.settingEl.addClass("docwen-location-setting");
  setting
    .setName(t("settingsCliPath"))
    .setDesc(t("settingsCliPathDesc"))
    .addText((text) => {
      text.setPlaceholder(t("settingsCliPathPlaceholder")).setValue(value);
      text.inputEl.readOnly = true;
      text.inputEl.setAttribute("aria-label", t("settingsCliPath"));
      text.inputEl.addClass("docwen-path-input");
    })
    .addButton((button) => button
      .setButtonText(t("settingsSelectProgram"))
      .setTooltip(t("settingsSelectProgram"))
      .setDisabled(readOnly)
      .onClick(() => selectLocation("program")))
    .addButton((button) => button
      .setButtonText(t("settingsSelectFolder"))
      .setTooltip(t("settingsSelectFolder"))
      .setDisabled(readOnly)
      .onClick(() => selectLocation("directory")));
  if (readOnly) setting.settingEl.setAttribute("aria-disabled", "true");
}

export function configureDocWenDownloadSetting(
  setting: Setting,
  platform: NodeJS.Platform = process.platform,
): void {
  setting.setName(t("settingsDownloadDocWen")).setDesc(t("settingsDownloadDocWenDesc"));
  setting.descEl.createEl("br");
  if (platform === "win32") {
    const storeLink = setting.descEl.createEl("a", { text: t("settingsGetFromStore") });
    storeLink.href = DOCWEN_STORE_URL;
    storeLink.target = "_blank";
    storeLink.rel = "noopener noreferrer";
    setting.descEl.createSpan({ text: " · " });
  }
  const portableLink = setting.descEl.createEl("a", { text: t("settingsDownloadPortable") });
  portableLink.href = DOCWEN_RELEASES_URL;
  portableLink.target = "_blank";
  portableLink.rel = "noopener noreferrer";
}

export function getDocWenConnectionDisplay(
  mode: DocWenConnectionMode,
  manualPath: string,
  connection: DocWenConnectionStatus,
  platform: NodeJS.Platform = process.platform,
): DocWenPathStatus {
  if (connection.state === "checking") {
    return { message: t("settingsConnectionChecking"), state: "empty" };
  }
  if (connection.state === "connected") {
    const source = connection.mode === "automatic"
      ? t("settingsConnectionAutomatic")
      : t("settingsConnectionManual");
    return {
      message: t("settingsConnectionConnected", {
        source,
        version: connection.productVersion,
      }),
      state: "valid",
    };
  }
  if (connection.state === "error") {
    const recovery = getWindowsOwnerRecoveryMessage(connection.code, connection.details);
    if (recovery) return { message: recovery, state: "error" };
    if (connection.code === "cli_alias_not_found") {
      return { message: t("settingsConnectionStoreMissing"), state: "error" };
    }
    if (connection.code === "cli_platform_unsupported") {
      return { message: getUnsupportedPlatformMessage(connection.details), state: "error" };
    }
    if (connection.code === "cli_incompatible_version") {
      return {
        message: incompatibleConnectionMessage(connection.details),
        state: "error",
      };
    }
    if (connection.code === "cli_health_failed") {
      return { message: t("settingsConnectionHealthFailed"), state: "error" };
    }
    if (mode === "manual") {
      const manualStatus = getDocWenPathStatus(manualPath, platform);
      if (manualStatus.state !== "valid") return manualStatus;
    }
    return { message: t("settingsConnectionFailed"), state: "error" };
  }
  if (mode === "automatic") {
    return { message: t("settingsConnectionAutomaticReady"), state: "empty" };
  }
  const manualStatus = getDocWenPathStatus(manualPath, platform);
  if (manualStatus.state !== "valid") return manualStatus;
  return { message: t("settingsConnectionManualReady"), state: "empty" };
}

function incompatibleConnectionMessage(details: Record<string, unknown> | undefined): string {
  if (!details) return t("settingsConnectionIncompatible");

  if (details.incompatibility === "machine_protocol") {
    const sent = protocolVersion(details.sentProtocol);
    const supported = protocolVersion(details.supported_protocol)
      ?? protocolVersion(details.supportedProtocol)
      ?? protocolVersion(details.receivedProtocol);
    if (sent || supported) {
      return t("settingsConnectionProtocolMismatch", {
        sent: sent ?? "?",
        supported: supported ?? "?",
      });
    }
  }

  if (details.incompatibility === "product_version") {
    const minimum = boundedVersion(details.minimumProductVersion);
    const actual = boundedVersion(details.actualProductVersion);
    if (minimum || actual) {
      return t("settingsConnectionProductMismatch", {
        minimum: minimum ?? "?",
        actual: actual ?? "?",
      });
    }
  }

  if (details.incompatibility === "artifact_bundle") {
    const expected = boundedContract(details.expectedArtifactBundleSchema);
    const actual = boundedContract(details.actualArtifactBundleSchema);
    if (expected || actual) {
      return t("settingsConnectionBundleMismatch", {
        expected: expected ?? "?",
        actual: actual ?? "?",
      });
    }
  }
  return t("settingsConnectionIncompatible");
}

function protocolVersion(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (!Number.isSafeInteger(item.major) || !Number.isSafeInteger(item.minor)) return null;
  const name = typeof item.name === "string" && item.name.length <= 128 ? item.name : "";
  const version = `${String(item.major)}.${String(item.minor)}`;
  return !name || name === "docwen.machine" ? version : `${name} ${version}`;
}

function boundedVersion(value: unknown): string | null {
  return typeof value === "string"
    && /^\d{1,8}(?:\.\d{1,8}){2}$/u.test(value)
    ? value
    : null;
}

function boundedContract(value: unknown): string | null {
  return typeof value === "string" && /^[a-zA-Z0-9._-]{1,128}$/u.test(value) ? value : null;
}

export function getDocWenPathStatus(
  value: string,
  platform: NodeJS.Platform = process.platform,
): DocWenPathStatus {
  try {
    const cliPath = resolveDocWenCliPath(value, platform);
    return { message: `${t("settingsPathValid")}: ${cliPath}`, state: "valid" };
  } catch (error) {
    return pathErrorStatus(error);
  }
}

function pathErrorStatus(error: unknown): DocWenPathStatus {
  if (!(error instanceof LocalCliError)) {
    return { message: t("settingsPathInvalid"), state: "error" };
  }
  if (error.code === "cli_path_not_configured") {
    return { message: t("settingsCliPathNotSet"), state: "empty" };
  }
  if (error.code === "cli_not_file") {
    return { message: t("settingsPathNotFile"), state: "error" };
  }
  if (error.code === "cli_not_executable") {
    return { message: t("settingsPathNotExecutable"), state: "error" };
  }
  if (error.code === "cli_platform_unsupported") {
    return { message: t("settingsPlatformUnsupported"), state: "error" };
  }
  if (error.code === "cli_wrong_filename") {
    return { message: t("settingsPathUnsupportedSelection"), state: "error" };
  }
  return { message: t("settingsPathInvalid"), state: "error" };
}

export async function pickDocWenCliPath(
  kind: DocWenLocationKind,
  platform: NodeJS.Platform = process.platform,
): Promise<{ path: string } | { error: string } | null> {
  const dialog = getElectronOpenDialog();
  if (!dialog) return { error: t("settingsFileChooserFailed") };
  const programOptions = {
    title: t("settingsSelectProgram"),
    properties: ["openFile"],
    ...(platform === "win32" ? {
      filters: [
        { name: "DocWen", extensions: ["exe"] },
        { name: "All Files", extensions: ["*"] },
      ],
    } : {}),
  };
  let result;
  try {
    result = await dialog.showOpenDialog(kind === "program" ? programOptions : {
      title: t("settingsSelectFolder"),
      properties: ["openDirectory"],
    });
  } catch {
    return { error: t("settingsFileChooserFailed") };
  }
  if (result.canceled || result.filePaths.length === 0) return null;
  try {
    return { path: resolveDocWenCliPath(result.filePaths[0], platform) };
  } catch (error) {
    return { error: pathErrorStatus(error).message };
  }
}
