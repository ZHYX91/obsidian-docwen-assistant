# DocWen Assistant

[English](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/README.md) · [简体中文](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.zh-CN.md) · [繁體中文](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.zh-TW.md) · [日本語](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.ja-JP.md) · [한국어](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.ko-KR.md) · [Deutsch](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.de-DE.md) · [Français](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.fr-FR.md) · [Español](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.es-ES.md) · [Português (Brasil)](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.pt-BR.md) · [Русский](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.ru-RU.md) · [Tiếng Việt](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.vi-VN.md) · [العربية](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/i18n/README.ar.md)

Use DocWen without leaving Obsidian. Export notes to Word, convert documents and spreadsheets, check text for problems, and number headings. The work is done by [DocWen](https://github.com/ZHYX91/docwen) installed on your computer; this plugin is the connection between the two.

> **DocWen is required.** On Windows, install DocWen 0.23.0 or later from [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), or use the portable package. On Linux, fully extract DocWen 0.17.0 or later from [DocWen Releases](https://github.com/ZHYX91/docwen/releases).

## Requirements and compatibility

Use Obsidian Desktop 1.12.7 or later on Windows or Linux. All Linux exports, including a single Word or Excel file, require x64 and a filesystem that can safely create the result.

Windows can detect the Store installation through the `docwen.exe` alias. For a portable installation, select the extracted folder or `DocWen.exe` / `DocWenCLI.exe` on Windows, or the folder or `DocWen` / `DocWenCLI` on Linux. If the connection check asks for an update, update DocWen and try again. You can still open the DocWen desktop app separately.

**Markdown to Word requires Machine 2.1.** A successful connection check alone does not guarantee Word export. If prompted, update DocWen and try again.

## Installation

### Install DocWen and the plugin

1. On Windows, install compatible DocWen 0.23.0 or later from [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), or extract the Windows package from [DocWen Releases](https://github.com/ZHYX91/docwen/releases). On Linux x64, extract the Linux package from the same Releases page.
2. In Obsidian Settings, open **Community plugins → Browse**, search for DocWen Assistant and choose **Install**. For manual installation, download `docwen-assistant-x.y.z.zip` from [plugin Releases](https://github.com/ZHYX91/obsidian-docwen-assistant/releases) and copy `main.js`, `manifest.json` and `styles.css` to `<Vault>/.obsidian/plugins/docwen-assistant/`.
3. After a manual installation, restart Obsidian. Under **Community plugins**, enable DocWen Assistant.
4. Windows Store installations can use automatic detection. For portable Windows or Linux, open **Settings → DocWen Assistant → General**, choose **Choose installation manually**, then select the extracted folder or executable.

**Try a Word export.** Open a Markdown note and open the Assistant sidebar. Choose **Export to Word**, select an output folder and confirm the export. Open the DOCX in that folder; the note stays as it was.

### Keep your settings when updating

When updating manually, replace only `main.js`, `manifest.json` and `styles.css`. Keep `data.json` to preserve your settings; delete it only if you want to reset them. Keep the folder name `docwen-assistant`.

Startup leaves settings untouched. Before saving changes to older settings, Assistant verifies a recovery copy on this device for this vault. If saving is blocked, keep the current file and follow the [recovery steps](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/architecture.md#settings-upgrades-and-recovery).

## Features

- Open the active Obsidian file in DocWen or activate the DocWen window.
- Export to Word, Excel, or Markdown with an explicit output location.
- Add or remove Markdown heading numbering.
- Proofread Markdown in an Obsidian sidebar.
- Check the local DocWen connection.
- Use file-explorer context menu actions.

## Usage

**Choose the action for the current file.** Export commands appear only when the file and the connected DocWen capabilities support the conversion. Export saves separate output; proofreading reports issues without editing the note. **Add/Remove numbering changes Markdown text** after checking the current editor or saved-file snapshot for conflicts. Unsaved edits in the matching open editor are included; ambiguous multiple editors for one path are rejected.

Click the ribbon icon or run **Open DocWen Assistant sidebar** to open or focus the Assistant sidebar. It also opens without a current file or a configured DocWen installation.

The sidebar shows actions above proofreading on one page:

- **Actions** offers the export formats supported by the current file and DocWen, plus **Open DocWen** and **Open in DocWen**. Buttons use two columns when space allows and one column in a narrow sidebar. Without a local file, file actions are disabled; opening DocWen remains available.
- **Proofreading** follows the current Markdown note. Choose **Proofread** or **Proofread again** to run a check; while it runs, the same control offers cancellation. The sorting control sits beside it. Other file types cannot be proofread.

Switching notes updates the displayed result without starting a new check. A previous result is reused only when the current text, including unsaved edits, and the known proofreading settings still match. Otherwise the sidebar says that the note has not been checked or needs another check. A late result for another note cannot replace the current note’s display.

Recent results use a bounded in-memory cache for this Vault. Closing and reopening the sidebar can restore them, but reloading the plugin or restarting Obsidian clears them. They are not saved to notes or `data.json`. Closing the sidebar cancels its running check. If you change DocWen dictionaries or configuration outside Assistant, choose **Proofread again**; those changes cannot always be detected automatically.

Right-click a file and open **DocWen** to see its export, proofreading and heading-numbering actions. In the command palette, choose **Check DocWen connection** to check the connection. You can also launch DocWen there without opening a file.

Choose a template or conversion preset when offered, then an output folder. Review the source, format, destination and applicable options, then choose **Export**. The review uses the captured task settings; cancelling closes it without starting conversion. A single DOCX or XLSX is saved directly in that folder when DocWen returns one file. Markdown and grouped outputs retain their own result folder with linked resources and attachments. After completion, choose **Open result folder** in the notice to open the containing folder. Existing output files and result folders are never replaced.

In the file explorer, select several Markdown notes, right-click and choose **Combine selected notes into one Word document**. Choose a template and output folder. For one note or several, DocWen first analyzes the text to identify the images and links the template needs. Assistant checks those references and shows the note order, external image count and warnings. After you confirm, DocWen creates one DOCX.

Obsidian supplies the order. To change it, cancel and select the notes again. Only the first note supplies template fields. Export separately to keep each note’s fields.

## Screenshots

Desktop interface examples. The proofreading example uses a synthetic note.

### Proofreading sidebar

Read the issues found during proofreading and jump to the relevant line in your note. Proofreading never edits the note.

![DocWen proofreading sidebar](https://raw.githubusercontent.com/ZHYX91/obsidian-docwen-assistant/main/docs/assets/docwen-assistant-proofread-en.png)

### Proofreading settings

Choose the checks on the **Proofreading** tab shown here. DocWen installation selection and connection checks are on the separate **General** tab.

![Proofreading settings](https://raw.githubusercontent.com/ZHYX91/obsidian-docwen-assistant/main/docs/assets/docwen-assistant-settings-en.png)

### Export files

Choose the output format, review the options and select where to save the result.

![DocWen Assistant file export](https://raw.githubusercontent.com/ZHYX91/obsidian-docwen-assistant/main/docs/assets/docwen-assistant-export-en.png)

## Settings

Before Word export, enable the needed **input extensions** in **DocWen → Settings → Parse Markdown**. They are off in a new installation; the **Use Obsidian extensions** input preset enables the related group.

| Note content or task | Setting in DocWen |
| --- | --- |
| Merged Structural Tables cells | Structural Tables input extension |
| Number Suite captions and cross-references | Captions and references input extension |
| H7–H9 headings / typed endnotes | Matching heading / endnote input extensions |
| Word back to extended Markdown | **Settings → Generate Markdown**: Matching output extensions |

Word export reads Number Suite syntax from Markdown even when Number Suite is not installed. Exported numbers follow DocWen export options, not Number Suite’s display-only numbers. The separate Add/Remove numbering commands change the source note; exporting does not.

- Settings are grouped into four tabs: **General**, **Export to Markdown**, **Export to Word**, and **Proofreading**. Each tab includes help for its options, and the tab bar scrolls horizontally when needed.
- The interface language defaults to **Follow Obsidian**. You can also choose it manually in **General**.
- **Connection method** can detect Windows Microsoft Store installations automatically. For Linux or portable Windows installations, choose the installation manually. The connection status tells you whether DocWen is ready or needs updating.
- Use the arrow keys or Home/End to switch tabs. Buttons also provide larger targets on touchscreens.

The interface language changes Assistant’s own text and layout, including proofreading reports that are already open. Conversion language, templates and OCR are controlled by the task options and DocWen settings.

If a format is missing after updating DocWen, run **Check DocWen connection** from the command palette. In the sidebar’s **Actions** area, choose **Refresh available export formats** to reload the formats for the current file.

## Limitations

- When exporting Markdown to Word, use PNG, JPEG, GIF, BMP or WebP images. SVG and ICO stop the export. The images can total up to 6 MB (6,000,000 bytes); an image used several times counts once.
- If the file changes during processing, check the current file before starting again. If the notice says the write result could not be confirmed, check the chosen output folder for the file before retrying.

Word round trips have limits. Visible supported content is converted back, but it is not an exact backup of the original Markdown. Unsupported syntax, embedded-note expansion and some layout details may not survive; keep the source note and review the returned document.

## Privacy and security

Your documents stay on your computer. For export, proofreading, and heading numbering, the plugin gives local DocWen a temporary copy of the selected file. For a note with one matching open editor, this copy includes unsaved text. The plugin includes images explicitly referenced by the note. It does not scan the Vault for unrelated files or upload documents.

To find available export formats, the plugin checks a temporary copy of the saved file. When you choose **Open in DocWen**, the plugin passes the original file’s local path to the DocWen desktop app.

Export writes to the folder you choose. Proofreading does not edit the note. Heading-number changes are applied only while the original note remains at the same path with unchanged text; if a note is renamed or replaced during processing, run the action again on the current note. The Store installation path is not saved in plugin settings. See the [integration specification](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/cli-integration.md) for developer details.

## Related plugins

<details>
<summary>Which actions in these plugins change my notes?</summary>

| Project and guide | Display, source edits and output |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/README.md) | Creates converted files. Input extensions interpret source syntax; export settings control the output and its numbering. |
| [DocWen Assistant](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/product-requirements.md) | Export saves separate output; proofreading is read-only. Explicit heading-number actions edit the source Markdown. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/README.md) | Calendar and task views read the index. Completion and date edits update source Markdown; creation actions create notes. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/README.md) | Suggestions change menus. Reordering or moving values edits the affected YAML lists and can turn nontext values into strings. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/README.md) | Rules filter analysis results or change which graph connections count. They do not rewrite links in notes. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/README.md) | Views show node structure. Create, move, rename, merge and delete actions change notes, folders or structural Properties. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/README.md) | Virtual numbers affect display. Per-note choices save Properties; write, remove and renumber actions change heading text. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/README.md) | Viewing and the Appearance sample do not edit notes. Table edits write Markdown; Base conversion creates record files. |

</details>

## Development

Use Node.js 24.19.0 and npm 11.17.0.

```bash
npm ci
npm run check
npm run release
```

Runtime source is under `src/`; the DocWen boundary is under `src/docwen/`; tests are under `tests/`. Generated `dist/` and `release/` files are not source.

Stable documents: [Product requirements](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/product-requirements.md) · [UX specification](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/ux-spec.md) · [Architecture](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/architecture.md) · [Testing strategy](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/docs/testing-strategy.md)

Repository governance: [Changelog](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/CHANGELOG.md) · [Contributing](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/CONTRIBUTING.md) · [Security](https://github.com/ZHYX91/obsidian-docwen-assistant/blob/main/SECURITY.md)

## Support

For help from inside Obsidian, open **General → Help** and choose **User guide** or **Report a problem**.

- Use [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) for questions, bug reports and suggestions.
- [DocWen core issues](https://github.com/ZHYX91/docwen/issues): conversion, OCR, proofreading, or CLI behavior outside Obsidian.
- Use only [GitHub’s private reporting form](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new) for vulnerabilities or sensitive security concerns.
- Only the repository owner and invited collaborators may submit pull requests.

Remove private document content, file and Vault paths, CLI logs, executable locations, and credentials before posting publicly.

## License

MIT © ZhengYX
