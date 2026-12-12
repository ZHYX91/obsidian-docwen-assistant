# DocWen Assistant product fixtures

This directory contains deterministic notes and the product scenario matrix used to verify the
Assistant against real Obsidian hosts. It does not contain or depend on machine-local host launchers.
Use only a disposable Vault, install the exact packaged plugin candidate, and keep infrastructure
checks, product observations, and manual visual conclusions as separate evidence.

The acceptance matrix uses two packaged-DocWen evidence layers and keeps their claims separate:

1. **Local pre-push candidate.** Before publication, run `npm run acceptance:docwen-package` against
   the CLI in the full package (`DocWenCLI.exe` on Windows, `DocWenCLI` on Linux x64). Set
   `DOCWEN_TEST_BINARY` to its absolute path and set
   `DOCWEN_TEST_SHA256`, `DOCWEN_TEST_SIZE_BYTES`, and `DOCWEN_TEST_VERSION` to the candidate's exact
   immutable identity. The gate refuses missing inputs, a relative/non-file/link/wrong-name path,
   digest or size drift, a version outside the [platform requirements](../docs/cli-integration.md),
   a wrong Machine server identity/version, or a Bundle producer version that differs from initialization. This proves only that pre-push checkpoint.
2. **Public distribution verification.** After publication, download the canonical immutable Release
   asset into a fresh location, independently verify its published digest and size, and repeat the same
   command with the CLI from the extracted package. Only this second layer supports a public distribution
   claim. A local build, private package, mutable asset, or tag without a published Release cannot do so.

The default package gate requires Machine 2.1. It discovers a DOCX template, analyzes the original
Markdown, binds requests to the captured Vault files, reviews the plan and exports the document.
The packaged case opens the produced DOCX as a ZIP, verifies that the exact declared PNG bytes are
present under `word/media/`, verifies that the physical sibling decoy bytes are absent, and re-hashes
all three inputs after conversion. Ordinary `npm run check` intentionally skips this package-only suite
and therefore must not be reported as packaged acceptance.

For historical compatibility use `npm run acceptance:docwen-package -- --historical-upgrade`
with the same four identity variables. This mode accepts only 0.24.2 or the platform minimum
(Linux 0.17.0, Windows 0.23.0). The wrapper binds the expected result into the receipt. The suite
still checks discovery, format admission, numbering and DOCX import. A Markdown to Word attempt
must request a Machine 2.1 upgrade before reading an image or approving an export. No file may be
published. This outcome cannot qualify the current package for release.

## Product scenario matrix

`product-scenarios.json` is the desktop-only execution contract. Each scenario can be selected
independently and states its package, input and fault prerequisites. A full batch may share one
disposable Vault/profile and host; before each scenario reset scratch inputs, temporary settings,
open editors and idle operation state so it does not inherit earlier effects. Do not switch the
run's Vault outside the host lifecycle. Record the
candidate/contract and host identities, input hashes, case observations and cleanup outcome. A
scenario passes only when every declared case is observed; unavailable prerequisites or omitted
cases remain unverified. Run only scratch copies of the fixtures and never write outputs back to
this repository.

Each run proves only its recorded host/version. Coverage of Obsidian 1.12.7 (minimum), 1.13.x and the latest stable desktop release,
or a profile that must be seeded before launch (such as newer-schema settings), requires separate
prepared host runs and an explicit case summary. A single fixed host profile cannot prove all of
those environments. Retain untested matrix entries as unverified.

| Scenario | Independently prepared behavior |
| --- | --- |
| `desktop-detected-format-review` | Captured source and TXT/DOCX mismatch in English/Chinese, Cancel/Escape ownership and confirmed Markdown export |
| `desktop-settings-surface` | Four tabs and help cards, recorded-host/theme/layout/locale combinations, saved controls and save-failure Retry |
| `desktop-connection-discovery` | Native package/program selection, canonical CLI path, Doctor, capability/resource empty and failure states, Retry and obsolete-response suppression |
| `desktop-file-handoff` | All 35 format examples, explicit GUI selection in single/batch modes, repeated and alternating requests, command/ribbon entry points and admission explanations |
| `desktop-proofread-validation` | Direct Markdown validation, read-only sidebar results, sorting/keyboard navigation, source refresh and latest-request ownership |
| `desktop-conversion-exports` | DOCX/XLSX/Markdown routes, template/optimization choices, actual output content, successive single-file DOCX/XLSX and complete Markdown/grouped result directories, generated Word proofreading/comments, spreadsheet proofreading exclusion and detected-format confirmation |
| `desktop-heading-numbering` | Add/remove numbering on an unsaved unique editor buffer and a separately prepared inactive Vault file |
| `desktop-vault-conflicts` | Concurrent source/editor/file-identity changes, stale report/export rejection and unconfirmed-write handling |
| `desktop-output-conflicts` | Occupied/changed output destinations, staged artifact drift, related-output collisions and owned-staging cleanup |
| `desktop-cancellation-unload` | Cancelled choices/accepted tasks, view-close generation ownership, timeout, disable/re-enable and process-tree settlement |

The numbering scenario is a small normal-operation smoke scope. The full contract retains every scenario as a coverage inventory; routine publication selects representative affected cases and records omissions by risk. Direct proofreading already runs
Markdown validation; there is no additional standalone validation command. Export selects an output
parent and saves a single DOCX/XLSX directly there when Core returns a single-file result; Markdown
and grouped outputs retain complete result directories with their resources and attachments.
Neither publication form overwrites an existing file or directory.

Fault cases need a prepared, identity-recorded controlled endpoint or host fault arrangement:
empty/failed/delayed discovery replies, held task completion, malformed/colliding output bundles,
timeout, save failure or reconciliation failure. The scenario steps name the required behavior,
but these Assistant endpoint/output fault cases do not yet have a shipped real-host harness.
The separate peer-plugin probes use their own recorded CodeMirror arrangements and do not prove
these Assistant cases. If the required setup is unavailable,
record those cases as unverified. An endpoint simulation proves the Assistant boundary in the
declared host; it does not prove the real DocWen package produced that response. For timing cases,
observe the mutation before releasing completion; a task that already finished cannot prove the
conflict or cancellation path.

New scenario IDs and changed contract bytes require new evidence. Historical observations under an
older contract remain scoped to their original cases and verdict; do not relabel an old aggregate
or a subset of it as a pass for this matrix. Standalone selection does not itself qualify a pass for
retry carry-forward.

The current combined desktop probe also checks source-boundary regressions through their public
host entry points. An ordinary WikiLink after escaped `!` punctuation must render as navigation in
Reading view, have exact Obsidian metadata offsets, and remain an external Obsidian hyperlink in the
independently opened exported DOCX. The visible Word hyperlink must reference that relationship, and
the target note body must not appear as an embed. A visible export failure is retained with its public
Technical details instead of being reported only as a completion timeout. The source lane always requires the escaped punctuation and its literal exclamation mark in Word.
Only the pinned public 0.24.2 archive uses an ordinary WikiLink without that prefix. It must
show the upgrade message after folder selection, before final review, and leave the output
folder empty. Its grouped-output checks use the independently pinned `Formats/01-docx.docx`
fixture. All other package hashes require the escaped form, a review showing one external image
and an actual export. The delivered DOCX must contain the declared PNG bytes.
The missing-metadata rejection is a separate source-level test;
the successful host export does not prove an artificially delayed cache.

Use `candidate_artifact_id` for the exact verified Assistant Bundle at the dispatched commit. Leaving it
empty builds the checkout. Both paths convert the applicable DOCX to Markdown in an isolated
folder and check controlled additions, edits and occupied destinations during publication.

The following extended peer cases run only when `peer_commits` supplies a JSON object with the
same six keys as `desktop/projects.json` and full commit IDs or ordered lists of IDs. The standard
run retains the checked-in pins. Chrono's public language
selector and registered date-jump command are exercised in Arabic and English without changing the
host language: the modal root, native title and content follow the plugin language, and cancelling an
entered ISO date preserves every Markdown note. These observations apply only to the exact peer
commits in the generated `builds.json` and the recorded Core and Obsidian builds. Number Suite's ordinary
Wiki enhancement is enabled through its public settings on a note with virtual heading numbering:
escaped `!` and `@` links must first render as actual native anchors, then show the target number while
preserving their aliases and targets. Disabling the setting and unloading the plugin must remove the
badges without changing the Markdown. Both Core lanes run on all three pinned hosts.

Settings interactions wait for the actual connected, visible owner window and bring that window
forward before using its controls. Number's Wiki probe retains before/after Settings transitions,
Reading DOM, metadata and save status; any failure is captured before restoring its setting. It does
not extend the label deadline or reopen the note to make a failed enhancement pass. Export evidence
also retains the original Markdown before and after the operation, a direct final filesystem read,
their SHA256 identities and the declared image, so independent artifact review can verify source
integrity as well as the generated file.

The following broader checks retain their source/package/host evidence boundaries:

- Custom tabbed settings on Obsidian 1.12.7 (minimum), 1.13.x and the latest stable desktop release: all four pages and contextual help cards, index-time zero I/O, program/folder selection, canonical CLI-path save, failed-save pending state and Retry.
- Settings compatibility: an invalid/newer schema requires a separately seeded temporary profile; controls remain visibly read-only and the stored bytes are unchanged. Normal writable-settings runs do not prove this boundary.
- Popout: settings/proofreading use the owning document and window; closing the view cancels the active proofread child.
- Capability: successful empty results stay empty; typed discovery failures remain visible and never produce default actions.
- File admission: menus, commands and optimization scope follow Core inspection/capability, including detected-format confirmation.
- Vault safety: unsaved editor numbering, inactive-file numbering, simultaneous editor change, leaf/view replacement and reconciliation mismatch.
- Operations: doctor, resources, gui, convert, validate and number success/failure; latest proofread wins; bounded input/output resources; timeout, cancellation, unload and zero residual child process tree.
- Output commit: staged-source drift, a concurrently created target, related-output collisions, directories and supported symlinks all fail closed; only a confirmed output parent and absent target may receive the identity-checked single DOCX/XLSX or complete Markdown/grouped result directory. Source identity and cancellation guards apply to both forms. Foreign entries are preserved and cleanup failures remain visible.
- Accessibility and locale: keyboard issue buttons, `:focus-visible`, 12 interface languages, `zh-Hant-HK`, `zh-Hans-SG`, ribbon and command text refresh.
- Installation: only `main.js`, `manifest.json`, `styles.css` change; the fixture `data.json` hash is preserved.
- DocWen location: the full-package folder, `DocWen.exe`, and `DocWenCLI.exe` all resolve to the same exact CLI; unrelated executables, missing siblings, and recursive child-folder guesses fail visibly; a successful selection runs doctor.
