# Changelog

This changelog records notable source changes to DocWen Assistant. A source version or tag does not by itself prove that a GitHub Release was published, that Community Plugins accepted the plugin, or that any Vault was updated.

## [Unreleased]

### 4.0.0

- Export one Markdown note or combine selected notes into a Word document. Right-click the selection in Files and check the order before exporting. The first note supplies template fields. For unclosed fences and duplicate identifiers, the error shows the affected notes and positions when available.
- Markdown to Word now requires a DocWen release with Machine 2.1. Earlier supported packages still provide Machine 2.0 operations. Assistant prompts for an upgrade before Word export review without creating a Word file.
- After choosing the template and folder, Assistant rereads the selected notes. It checks each image and WikiLink against its own note, preserves literal percent signs and stops if a source or attachment changes. The review shows the number of distinct external images, limited to 6,000,000 bytes in total.
- Bundle the Machine client with Assistant. Recheck inputs before execution, deliver from verified private copies and check proofreading results against source text and enabled rules.
- Use DocWen · 博文简记 and DocWen · 博文簡記 in the Chinese interface and guides. The plugin name, command IDs and installation folder stay the same.
- Open settings without rewriting them. Keep earlier DocWen paths, numbering choices and extension fields on edit. Before upgrading older settings, verify a recovery copy in Obsidian’s local storage for this Vault. Refuse to overwrite damaged, newer or externally changed settings.
- Reload the available formats and options when checking the DocWen connection or refreshing the sidebar. Operations already in progress can finish.
- Check file formats using temporary copies so DocWen receives no original Vault path during format discovery.
- Check Folder Nodes Contents insertions in the real Obsidian host when another editor extension rejects or rewrites a transaction, including retained selections, recovery notices, exact retries and undo.
- Check Structural Tables cell drafts in the real host when editor filters refuse or rewrite a commit, including retry, undo and reopening recovered drafts.
- Require current WikiLink metadata for links after an escaped exclamation mark before Word export, so an incomplete cache cannot silently omit their navigation bindings.

## [3.7.0] - 2026-12-02

- Put sidebar actions above proofreading on one page, with responsive two-column buttons and one proofreading/cancel control beside sorting.
- Follow the current note in the sidebar and restore matching results from a bounded, Vault-local memory cache. Preserve unsaved-text checks, reject stale results and prevent late tasks from replacing another note's display.
- Keep cached reports across sidebar closure within one plugin session, clear them on reload, and update all twelve interface languages and user guides without adding persisted settings.
- Keep a finished report when the first connection check finds the same DocWen version. Mark reports stale when their source, rules or DocWen version changes.
- Discard a pending connection result for an older DocWen version after an operation verifies a different version.
- Preserve existing results and files written by another app if a folder export fails. Show a separate warning when temporary data could not be cleaned up.
- Use the Obsidian menu labels in all twelve installation guides and document the restart and enable steps for manual installation.

## [3.6.6] - 2026-11-30

- Use the displayed Markdown for Reading view operations. Recheck the source and destination editors before saving export results.
- Keep the saved Windows connection preference when opening a synced Vault on Linux. Ignore stale program and folder chooser results.
- Explain when a DocWen Machine request or response exceeds the 16 MiB limit.
- Keep sidebar layout inside the Assistant view, improve status text contrast, and preserve modified keyboard shortcuts in tabs.
- Lead with setup and a first Word export in all twelve guides.

## [3.6.5] - 2026-11-28

- Keep file actions and Word export resources bound to the selected Vault files while the task starts.
- Preserve cancellation deadlines, validate Machine events in order, and read reports from the verified artifact bytes.
- Improve connection and export recovery, keyboard focus, and proofreading match selection.

## [3.6.4] - 2026-11-22

- Keep Word-export images and links between opening horizontal rules and after an empty properties block. Resolve relative inline images missing from Obsidian's index, including in notes with Windows line endings.
- Export Markdown tables saved as `.txt` to Excel. Keep image and link bindings when accepting a file with a different extension as Markdown for Word export.
- Inspect notes before proofreading and numbering headings. Ask before writing when the filename conflicts with the contents, and keep the original bytes on cancellation.
- Refresh export targets when the DocWen connection changes. Keep proofreading navigation on the latest selected issue and make operation feedback and cancellation easier to use.
- On Linux, explain when the required process ownership interface is unavailable before starting DocWen.

## [3.6.3] - 2026-11-21

- Keep local images and note links after an opening horizontal rule when exporting to Word. Treat matched math expressions as literal content when identifying linked resources and keep resources after an unmatched delimiter.
- Show the proofreading and heading-numbering commands for inspected files when the connected DocWen runtime offers the corresponding action.
- Recognize exact YAML delimiters when finding resources for Word export, including the alternate closing delimiter and files with Windows line endings.
- Make the Word export guide easier to recognize as expandable with a theme-accented arrow and a subtle border.

## [3.6.2] - 2026-11-20

- Add and clear Markdown heading numbers with the single-document output returned by DocWen 0.23.0.
- Update the heading numbering format control immediately when the Word export numbering scheme changes, while keeping keyboard focus on the selected scheme.
- Keep short settings guidance visible and place the longer Word export tutorial in a keyboard-accessible disclosure. Separate the Word guide into template, input-extension and numbering steps, with a decorative book icon after its title. The settings tabs and their panels expose the active language and matching accessibility relationships.
- Restore the last valid numeric setting when an invalid edit loses focus. Recognize Hong Kong and Macao Traditional Chinese when following the host language.
- Reuse successful file inspections when navigating between notes. Editing or renaming the file invalidates its cached result, and starting an export still checks the input again.
- Clarify file-menu actions, connection checks and Word export limits in all twelve user guides.

## [3.6.1] - 2026-11-15

- Reject numbering results with the wrong artifact shape, media type or UTF-8 encoding before replacing an open or closed note. Preserve valid BOM, line endings and Unicode.
- Support full, collapsed and shortcut reference images when Obsidian omits their embed metadata. Resolve current local definitions through Obsidian while preserving exact inline/Wiki coverage and rejecting stale or conflicting reference records before conversion.
- Document schema v2 settings migration and the numbering output contract.

- Split the Assistant sidebar into Proofreading and Actions tabs, using the equal-width theme-accent navigation and native controls shared by sibling plugins. Keep reports and running proofreading when switching tabs, and remember the selected tab.
- Add capability-filtered current-file exports to Actions alongside the independent DocWen launch and open-file controls. Retain context-menu and Command Palette actions, and expose export-discovery failures with retry and details.
- Update sidebar labels, usage help and guides in all twelve interface languages.
- Show file-menu proofreading and numbering only when both file inspection and the applicable Machine capability support the action, preventing an unusable DOCX proofreading command.

- Move Windows Machine lifetime management into installed DocWenCLI 0.23.0 or later. Stop generating a temporary helper EXE, wait for managed readiness, and preserve bounded cancellation and descendant cleanup.
- Retry brief Windows executable sharing contention within the existing operation deadline, and keep confirmed pre-creation failures separate from unconfirmed process cleanup so a failed start does not unnecessarily block later operations.
- Give cold GUI launches a bounded 90-second request budget, preserve structured Core failure codes, and prioritize explicit GUI opens over queued background work.
- Serialize background capability inspections, debounce active-file edits, and invalidate other changed files without eagerly inspecting the whole Vault.

## [3.6.0] - 2026-11-09

- Make the ribbon and a dedicated command open or focus the Assistant sidebar, with separate controls for opening DocWen, opening the current file and proofreading current Markdown.
- Reuse existing sidebar leaves and reports, refresh current-file actions through the host contract, and keep GUI and proofreading lifecycle ownership separate.
- Update sidebar labels, usage help and guides in all twelve interface languages.
- Place manual installation controls directly after the connection method and combine Check, Launch and Details in one connection card with distinct application/background status and repeated-click/dismissal guards.

- Identify Windows lifetime-helper failures with redacted build hash, phase and system-code diagnostics, and provide safe recovery guidance without bypassing process ownership or security software.
- Remove the unused resolved-document snapshot producer and its Number Suite interop adapter. Markdown exports retain the declared-source path, resource checks and publication guards.

- Reject embedded images whose known size exceeds the remaining resource budget before reading their bytes. Declared snapshots retain actual-byte validation and count repeated resources once.
- Diagnose Linux native test prerequisites once before Machine lifecycle cases, preserve failure observations, and expose separate source and native test commands while retaining the complete default quality gate.

- Proofread generated Word documents through DocWen's explicit four-rule conversion contract instead of advisory Markdown validation. Keep standalone Markdown proofreading and its sidebar independent.
- Exclude spreadsheet exports from proofreading and its review options. Explain upgrade or disable steps when an older backend lacks Word proofreading support.

- Clarify where Word, Excel and Markdown exports are saved and show platform-specific installation guidance in all twelve interface languages.
- Pin the shared maintenance scripts and verify their hashes before build, install and lint.
- Accept bounded runtime diagnostics from successful Machine sessions while rejecting protocol frames on stderr. On Linux, upgrade Assistant 3.5.2 or earlier before using a DocWen package that emits runtime warnings on this stream.

## [3.5.2] - 2026-11-02

- Update the development-only minimatch dependencies to 11.0.4 with reviewed legacy lint-call adaptations and installed-caller regression checks.

- Show the source, declared format, detected format and resulting read behavior before accepting a file-format mismatch, in all twelve interface languages.
- Point the Word export guide to DocWen's current Parse Markdown settings in all twelve interface languages.
- Allow accepted detected-format exports when the temporary directory uses a path alias, while retaining exact source, inspection and content checks.
- Align the resolved-numbering protocol example with Core's optional task-language override: omitted locale stays omitted.

## [3.5.1] - 2026-11-01

- Recheck cancellation and source identity immediately before Linux result-directory publication, including after native-helper loading.
- Serialize settings storage across plugin reloads, suppress stale startup migrations, and wait for pending settings writes during host quit.
- Exclude frontmatter, comments, raw HTML and code from the compatibility heading inventory while preserving source offsets.
- Publish valid single DOCX and XLSX conversion results directly in the selected output folder, preserving no-overwrite, source-snapshot, parent-identity and cancellation checks; keep Markdown, attachments and grouped outputs in their complete result directories.

## [3.5.0] - 2026-10-25

- Pin the original Vault file and editor identity for numbering and export snapshots; stop on rename or replacement before publication and retain warnings after a confirmed write.
- Review the source, destination and capability-filtered options before export, including the selected template's name and built-in or custom source; open the completed result folder on request.
- Convert an explicitly accepted detected format through an owned, same-byte snapshot with the canonical suffix, rechecked by Core before export review; preserve the visible source path and reject stale inspections or changed sources.
- Separate Linux process ownership and declared Markdown resources from their orchestration modules without changing compatibility routes.
- Clarify installation, conversion ownership and limits across all twelve guides; correct registered Store package handling and replace empty proofreading material with a synthetic issue-navigation example.
- Update test dependencies to address published Happy DOM and fast-uri advisories.

## [3.4.1]

- Update open proofreading reports immediately after an interface-language change, including Arabic direction and accessible labels.
- Preserve proofreading focus and scroll during necessary refreshes, and leave the report intact when unrelated background operations change.
- Replace proofreading and view-state test doubles with DOM-backed interaction fixtures while retaining source ownership and cancellation regressions.
- Complete OCR, image-link and Word numbering translations; add localized guide/problem-report links and align language navigation and host cursor preferences.
- Use process-owned Node timers for shutdown deadlines so operation cleanup does not depend on renderer-window timers.

## [3.4.0] - 2026-10-18

- Add Arabic translations and scoped right-to-left layout, with shared language navigation in all README guides.
- Keep interface language independent of conversion language, templates and OCR configuration; localize resource display names without adding implicit task options.
- Make Launch DocWen available without an active file and clarify setup, commands and compatibility guidance.
- Retain Linux process ownership checks when per-thread descendant files are unavailable, using verified process identity evidence.
- Preserve numeric Windows process-creation errors separately from cleanup results, without exposing executable paths or arguments in shareable diagnostics.
- Forward an explicitly configured runtime root to the owned Machine process.
- Preserve the Windows username in the restricted child environment so local Machine startup can resolve its user namespace.
- Resolve automatic background connections through the registered Microsoft Store package, avoiding execution-alias activation failures while preserving Job Object ownership.
- Coordinate Windows GUI-control and background sessions so initial discovery and capability preloading cannot overlap Store activation with an owned Machine process.

## [3.3.1] - 2026-10-09

- Reject stale source snapshots when a note is moved, deleted or replaced before export publication, including changes during the final output checks.
- Invalidate capability caches after file and folder changes and discard outdated asynchronous results.
- Check atomic output-directory publication support before conversion starts and provide actionable filesystem diagnostics.
- Clarify the independent Markdown input and output extension settings and correct Korean and Spanish guidance.

## [3.3.0] - 2026-10-07

- Keep proofreading refresh bound to the displayed note in detached windows, and preserve the command's selected note when opening the results view.
- Route proofreading results and cancellation to the initiating results view; discard late results after that view closes or is replaced.
- Require DocWen 0.17.0 or later for the declared WikiLink contract; reject older backends before content operations and retain the independent desktop-app launch path.
- Bind ordinary local WikiLink navigation to the authored source hash and Obsidian-resolved target without reading linked note contents.
- Reject stale image or navigation metadata before declared-source export, including images with angle-bracket or parenthesized destinations. Ignore syntax inside protected source regions and Markdown link destinations.
- Update the pinned source-map parser to address indexed source-map denial of service.

## [3.2.0] - 2026-10-04

- Own every Windows Machine session with an embedded integrity-checked Job Object controller so normal root exit, timeout, cancellation, broken stdin and plugin unload collect descendants without stale-PID `taskkill` authority.

- Send authored Markdown unchanged through the declared-source conversion route so DocWen owns Number Suite and Structural Tables parsing under its effective configuration.
- Bind cross-folder images to their declared Vault resource paths using the source hash; reject unsupported or conflicting bindings instead of rewriting authored links.
- Remove the obsolete resolved-document export path and align compatibility documentation with source-native conversion.

## [3.1.2] - 2026-09-28

- Handle closed or failed Machine input streams without an uncaught stream error, preserving cancellation and timeout results.
- Strengthen Linux process cleanup with process identity and per-thread descendant checks, including processes whose main thread has exited while worker threads remain active. Report cleanup that cannot be confirmed separately from the operation result.
- Publish result directories without replacing an existing destination; Linux x64 uses an integrity-checked native atomic rename and rejects unsupported filesystems.

## [3.1.1] - 2026-09-27

- Match Core source input kinds for PDF, spreadsheet and image snapshots.
- Preserve conversion diagnostics using the Machine severity field, show warning/error counts and keep conversion notices separate from cleanup failures.
- Keep bounded diagnostic details free of source text and private paths.

## [3.1.0] - 2026-09-21

### Breaking changes

- Require DocWen 0.13.0 or later. Content operations continue to require Machine Protocol v2 and Artifact Bundle v3; older product releases are rejected even when they expose the same protocol identity.

### Changed

- Open or activate the DocWen desktop app through the public local `gui open` CLI control command instead of first negotiating the conversion Machine session. A Machine incompatibility can therefore disable background integration without preventing the user from opening DocWen.
- Preserve the exact Machine protocol sent by Assistant plus the received/supported protocol and server identity returned by DocWen. Generic initialize parameter failures are no longer mislabeled as version mismatches, and the settings row shows both sides of a protocol conflict.
- Show application control and background integration separately, with a direct application launch button and bounded copyable diagnostics including manifest/runtime identities.
- Validate the independent GUI-control CLI success envelope, bound its output and timeout, and reuse the same fixed launch target and bounded child environment as Machine startup without sharing process ownership.
- Keep direct Markdown proofreading on the dedicated `validate.markdown` Machine capability and `docwen.proofread_report.v2`; it does not pass through Markdown→DOCX conversion or the new DocWen post-conversion proofreading pipeline.
- Update compatibility and integration documentation for the DocWen 0.13.0 / Assistant 3.1.0 pairing.

## [3.0.0] - 2026-09-20

### Breaking changes

- Require DocWen 0.12.1 or later with Machine Protocol v2 and Artifact Bundle v3. Update DocWen before using this plugin version; an incompatible Store installation can be replaced in plugin settings by a compatible, fully extracted portable package.

### Changed

- Discover templates by canonical ID with their origin, default state and server order, and validate options against the selected conversion or optimization capability.
- Share one initialized DocWen process across discovery, planning and execution within an operation; close it afterward while retaining query deadlines, task cancellation and source checks.
- Preserve the selected DocWen profile and publish complete result directories without node JSON or hidden layout manifests. Keep valid outputs and report cleanup warnings after the commit boundary.
- Reject malformed framing, invalid UTF-8, mismatched task events and incomplete or contradictory Bundle graphs using the shared, provenance-bound conformance fixtures.
- Preserve editor/Vault snapshots, destination identity and output conflicts across conversion, cancellation and numbering commits. Dispose of superseded action pickers and requests without starting late operations.
- Bind proofreading navigation to the checked source version; request a refresh when the note or editor changes, and discard navigation from superseded reports or closed views.
- Add localized diagnostic details and a bounded sharing preview with recovery advice. Keep raw paths, document text and producer errors out of copied summaries.
- Report files without an available Machine capability as unsupported or unavailable, rather than as malformed responses; preserve actual discovery failures.
- Cancel active work on normal Obsidian exit and give its cleanup up to ten seconds to settle through the host's quit task collector.
- Synchronize the 11-language compatibility and output documentation, and remove the temporary workflow that modified product source remotely.

## [2.4.0] - 2026-09-07

### Changed

- Match inspected document formats to their correct media types, including OFD and XPS, when discovering Machine operations.
- Place dropdowns below their descriptions at a consistent full width, preserving room for translated choices and numbering retry controls.
- Keep the manual installation path on its own row with two equal-width picker buttons across languages and panel widths.
- Clarify subheading/body paragraph merging and its adjacency and ending-punctuation rules in every interface language.
- Offer direct table export before optional Excel templates, including when no templates are installed.

- Capture output-parent identity before conversion and reject source changes, directory conflicts or open editors inside a new result root before atomic publication.
- Show a persistent cancelled proofreading status instead of presenting previous results as a completed check.
- Keep long-note proofreading responsive by constructing semantic inputs only for exports that need them and indexing text positions once per snapshot.
- Publish complete result directories with timestamped source names, linked resources and layout manifests; omit manifests from business output counts and preserve existing result directories.
- Preserve the source document name when exporting resolved Markdown to Word.
- Export both `.md` and `.markdown` sources through the same resolved document path.
- Validate editor and Vault snapshots before publishing converted files or proofreading results; preserve outputs when source content conflicts or an operation is cancelled before commit.
- Localize proofreading issue types and distinguish diagnostic explanations from actual text replacements.
- Keep every operation discoverable by searching for DocWen in the command palette after settings changes.

- Open an action picker from an uncached file menu so users can choose a conversion or edit without reopening the menu.
- Use consistent settings control widths, an explicit connection-check button, and localized failure summaries with expandable technical details.
- Replace command-line wording in image settings and remove obsolete sidecar guidance.
- Require DocWen 0.10.x and accept its independent DOCX output without an original-source sidecar.
- Preserve unnumbered cross references in the neutral document so DocWen can display the target title or Alias.
- Pass capability-supported Markdown extension overrides without changing DocWen's saved settings.
- Preserve existing result directories and adjacent files during Word export.
- Allow a bounded five-second normal CLI shutdown while still terminating a server that does not exit.

## [2.3.0] - 2026-09-04

### Added

- Added a fixed-layout rendering DPI override for PDF, OFD, and XPS Markdown exports.

### Changed

- Replaced the standalone Usage settings tab with contextual help cards on the four relevant tabs.
- Made conversion options capability-specific and clarified that Assistant overrides never rewrite
  DocWen's saved settings.
- Grouped the DocWen file menu and added safe loading, error, folder-target, and submenu-fallback states.
- Updated the non-major development dependency group in line with Dependabot PRs #6 and #7.

## [2.2.3] - 2026-09-01

### Changed

- Migrated release handoff to the single Candidate Bundle v3 contract backed by release-core 2.0,
  with source-candidate and transport-candidate verification kept as separate claims.
- Kept candidate verification offline and added a repository-owned product scenario contract for
  independently reproducible desktop acceptance.

## [2.2.2] - 2026-08-31

### Fixed

- Restored the exact production assets from the fixed candidate handoff before detached GitHub
  publication and post-verification jobs validate it, keeping those jobs independent from
  untracked build output.

## [2.2.1] - 2026-08-31

### Fixed

- Protected settings that use an invalid or newer schema from being overwritten, presented them as
  read-only, and kept failed settings saves visible and retryable.

## [2.2.0] - 2026-08-30

### Added

- Added strict consumption of `number-suite.interop.v2`, including H1-H9 targets, nine counters,
  and the shared Number Suite/DocWen H7-H9 extension.
- Added strict consumption and atomic adjacent publication of DocWen's single-file DOCX round-trip
  sidecar resource.

### Fixed

- Accepted ID-only caption declarations and rejected Number Suite Heading literals that DocWen
  cannot materialize safely.
- Failed resolved DOCX export closed before publication when its required sidecar is missing,
  damaged, extra, or ambiguously related.
- Corrected Usage help so it no longer claims that merely opening a file sends its path to DocWen.

## [2.1.1] - 2026-08-30

### Fixed

- Updated the Community directory description to remove redundant host branding and added a
  repository contract that keeps the public package and plugin descriptions synchronized.

## [2.1.0] - 2026-08-29

### Added

- Added automatic Microsoft Store discovery through the fixed `%LOCALAPPDATA%\\Microsoft\\WindowsApps\\docwen.exe` execution alias while retaining the portable ZIP installation as a manual fallback.
- Added verified connection states for product identity, version, protocol compatibility, health, missing aliases, and manual-location failures.

### Changed

- Reworked first-run settings and recovery text around automatic detection, a conditional manual-installation picker, Microsoft Store and portable download choices, and a user-facing **Check DocWen connection** action.
- Migrated existing saved paths to manual mode without discarding them, while new installations default to automatic discovery.
- Updated all supported UI languages, public READMEs, and product/architecture/testing contracts for Microsoft Store installation and alias-safe upgrades.

### Fixed

- Reset connection checks, runtime capabilities, file caches, and pending preloads as one fail-closed unit whenever the DocWen target changes.
- Prevented invalidated capability requests from restoring stale results, de-duplicated same-file preloads and connection checks, and kept failed discovery retryable.
- Rejected relative automatic launch targets so a same-named program on `PATH` can never replace the registered Store alias.

## [2.0.1] - 2026-08-27

### Fixed

- Replaced the removed GraphQL `Release.isImmutable` readback with the GitHub REST `immutable: true` field and added a manual CI trigger for governance-only recovery checks.
- Adopted the official Obsidian plugin lint rules, removed unsafe DOM HTML assignment, and type-checked the desktop Electron fallback boundary.
- Made picker and workspace promises explicit so UI callbacks cannot leak rejected work.
- Disclosed the exact Vault-external filesystem access required for local DocWen conversion and export in every public README language.
- Refreshed directory screenshots to the Community listing's exact `1200x800` desktop size.

## [2.0.0] - 2026-08-26

### Changed

- Rebuilt the DocWen boundary around `docwen.machine.v1` and the single accepted `docwen.artifact_bundle.v2` schema, with typed inputs, bounded process lifecycle, strict Bundle validation, and atomic output commit.
- Added fixed-package acceptance for the Machine boundary while keeping package evidence separate from ordinary source tests.
- Added five synchronized product and engineering document pairs plus executable README, documentation, formatting, and release checks.
- Unified settings into five accessible top tabs backed by one shared page model and removed the unused speculative settings adapter.
- Kept that custom tabbed surface independent of declarative host rendering and restored the supported Obsidian floor to 1.12.7.
- Bound proofreading reports to `docwen.proofread_report.v2` and fail closed on older report shapes.
- Revalidated Vault file identity, fixed path, editor state, and content at every numbering commit boundary.
- Added deterministic, immutable numeric-tag publication governance and synchronized the public documentation with the actual 2.0.0 source state.

## [v1.2.0] - 2026-03-06

### Added

- Added file-explorer context-menu conversion and path-selection improvements recorded by the local source tag.

## [1.0.0] - 2026-01-17

### Added

- Established the first locally tagged source baseline for DocWen Assistant.

[Unreleased]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.7.0...HEAD
[3.7.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.6.6...3.7.0
[3.6.3]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.6.2...3.6.3
[3.6.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.5.2...3.6.0
[3.5.2]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.5.1...3.5.2
[3.5.1]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.5.0...3.5.1
[3.1.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/3.0.0...3.1.0
[3.0.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.4.0...3.0.0
[2.4.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.3.0...2.4.0
[2.3.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.2.3...2.3.0
[2.2.3]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.2.2...2.2.3
[2.2.2]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.2.1...2.2.2
[2.2.1]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.2.0...2.2.1
[2.2.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.1.1...2.2.0
[2.1.1]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.1.0...2.1.1
[2.1.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.0.1...2.1.0
[2.0.1]: https://github.com/ZHYX91/obsidian-docwen-assistant/compare/2.0.0...2.0.1
[2.0.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/tree/2.0.0
[v1.2.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/tree/v1.2.0
[1.0.0]: https://github.com/ZHYX91/obsidian-docwen-assistant/tree/1.0.0
