---
source_language: zh-CN
translation_of: product-requirements.zh-CN.md
translation_status: synced
---

# DocWen Assistant — Product requirements

[简体中文源文](product-requirements.zh-CN.md)

## Product position

DocWen Assistant is a Windows and Linux desktop Obsidian plugin that connects the current note or an explicitly selected Vault file to local DocWen. Windows supports automatic Microsoft Store discovery or a manual package path; Linux uses a manual package path. It serves users who want to launch DocWen, convert documents, manage heading numbering within one file, and review proofreading advice without leaving Obsidian.

## Compatibility prerequisites

The plugin requires Windows or Linux desktop, Obsidian 1.12.7 or later, and DocWen 0.23.0 or later on Windows (0.17.0 or later on Linux). Windows can use Microsoft Store or a fully extracted portable package; Linux uses a fully extracted package selected manually. Every Linux export requires x64, including a single DOCX or XLSX. Assistant checks that the filesystem can publish a new result directory without replacing an existing one before DocWen reports the output layout. Conversion, proofreading, numbering, discovery, and connection checks accept only `docwen.machine.v2` and `docwen.artifact_bundle.v3`; older product releases, other Bundle schemas, and incompatible process envelopes fail closed. Launch/open uses the independent local `gui open --json` control command and does not require a successful Machine negotiation to open the desktop app.

## Core capabilities

- Open or focus the general Assistant sidebar from the ribbon or independent command, even without a file or configured DocWen installation; repeated opens preserve valid results and view state.
- Show actions above proofreading on one page without a persistent duplicate filename or path. Buttons use two columns when space allows and wrap for narrow sidebars and long translations.
- Export the current file, open DocWen or open the current file in DocWen. Recheck the sidebar window's current file at click time, and retain context-menu and Command Palette entries.
- Offer Word, Excel, and Markdown export according to file inspection and Machine capabilities.
- Add or remove heading numbering within one Markdown file.
- Show Markdown proofreading results in a read-only sidebar and retain recent results in a bounded in-memory cache for the current Vault.
- Follow the current note, restoring matching cached results or explicitly showing that a check has not run or must run again. Switching does not start proofreading; starting or rerunning proofreading targets the current note.
- Publication must pass source-snapshot and initiating-view lifetime checks. A late result belongs only to its original note and cannot replace another note's display. Closing another view does not cancel the task; closing its owner or unloading the plugin does.
- Check the DocWen connection and expose a failure state when the installation, protocol, health, or a capability is unavailable.

## Data and write boundaries

The plugin creates an isolated snapshot only for a user-selected file, using its uniquely path-matched open Markdown editor content, including unsaved text in a background split, or the Vault file when it is closed. Multiple open editors for the same path fail closed. It does not enumerate the Vault for DocWen or upload documents. For Markdown-to-DOCX it resolves declared images and ordinary local Wiki navigation through Obsidian's host APIs. Wiki tokens require exact cache metadata. When an embed record is absent, a local reference image may use its current parsed definition, and an inline Markdown image with an explicit relative path may use the exact file at that path from the source folder. Conflicting or stale records still fail closed. Obsidian's chosen image bytes become neutral resources; ordinary Wiki links become authenticated `obsidian://` navigation bindings for the chosen note, heading, or block. It does not read linked note contents, expand transclusions, or expose absolute Vault paths to DocWen. Missing, oversized, or unsupported images fail closed; required bindings also fail closed when the selected capability does not advertise them. Export targets are explicit, proofreading does not rewrite the source, and the separate numbering action commits once through the Obsidian Editor or Vault API only while the source snapshot and target identity still match. The CLI never writes a Vault path directly.

Proofreading results are not written to notes, workspace layout or `data.json`. Closing and reopening the sidebar within one plugin runtime can restore results that remain valid; reloading or unloading the plugin or restarting Obsidian clears them. The text digest must include unsaved edits and current Reading view text rather than relying only on disk modification times. Known rule or Core connection changes invalidate results. External Core dictionary or configuration revisions cannot always be detected; an explicit recheck must bypass the result cache.

## Failure semantics

An operation fails closed when the registered DocWen alias or manual location, the relevant CLI/Machine response, input snapshot, Artifact Bundle, editor state, or target identity cannot be verified. Capability-query failures never masquerade as an empty supported set, and existing outputs are never silently replaced without confirmation.

## Non-goals

The plugin does not download DocWen, search arbitrary Microsoft Store package directories or save the versioned package path in settings, recursively search for executables, support mobile, provide a second content-processing protocol, or treat the Vault as a bulk-scan directory. The independent `gui open` path is local desktop-app control only and carries no conversion data. It does not define cross-file composition numbering. Markdown-to-DOCX exposes no source heading-number controls; users use the separate numbering action when they need to change source Markdown heading numbers. There is no special Markdown syntax for starting, stopping, or resetting numbering within one file; embedded files retain their own real numbering; and the plugin adds no numbering- or OCR-specific YAML fields.

## Acceptance boundary

Source tests, fixed DocWen package tests, real-host acceptance on Obsidian 1.12.7 (minimum), 1.13.x and the latest stable desktop release, Windows manual checks, Linux x64 manual checks, and public release are separate evidence layers. Passing a lower layer does not substitute for candidate or host evidence.
