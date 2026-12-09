# Machine integration contract

DocWen Assistant requires DocWen 0.23.0 or later on Windows and 0.17.0 or later on Linux. Content operations consume `docwen.machine.v2` and Artifact Bundle v3 from a verified local DocWen launch target; other Bundle schemas, older product releases, and incompatible process envelopes fail closed. GUI launch/open is intentionally a separate local control path described below.

When Core admits plain paragraphs in a Markdown file with `FILE_FORMAT_COMPATIBLE_TEXT`, the original Markdown snapshot can use the advertised Markdown routes. For Markdown detected in a text file or a mismatch admitted with `FILE_FORMAT_SAME_FAMILY_MISMATCH`, Assistant uses a byte-identical snapshot with the detected extension and asks Core to verify it before export review. Inputs requiring explicit acceptance still open the format confirmation dialog.

## Process boundary

- Automatic mode verifies and launches the fixed `%LOCALAPPDATA%/Microsoft/WindowsApps/docwen.exe` execution alias from a safe temporary working directory. Windows resolves the installed package; no arbitrary package-directory search, bare PATH lookup or persistent package-path setting is used. Linux does not use automatic alias discovery.
- Manual mode accepts an extracted DocWen folder, `DocWen.exe`, or `DocWenCLI.exe` on Windows and an extracted folder, `DocWen`, or `DocWenCLI` on Linux, then resolves exactly one sibling CLI and keeps the validated absolute-path behavior. Every Linux export, including a single DOCX or XLSX, requires x64. The client checks atomic directory publication before it knows the result layout.
- Windows content operations spawn `serve --stdio --managed --parent-pid PID` and wait for `DOCWEN_PROCESS_OWNER_READY:1` on stderr before initializing Machine v2. Core owns worker creation and Job cleanup; no temporary Windows EXE is generated. Linux content operations use `serve --stdio`. Both use `shell: false`, a bounded environment, canonical `Content-Length` framing, and a hidden console where the host supports it. A missing Windows automatic alias is a typed setup failure; no shell or recursive fallback is allowed.
- Launching DocWen or opening the active file does not start a Machine session. It runs the same fixed launch target as `gui open --json --quiet --timeout SECONDS [ABSOLUTE_FILE]`, using the remaining budget described below, validates the bounded CLI protocol-3 success envelope, and then exits the short-lived control process. Machine negotiation failure therefore cannot hide the desktop app. This path does not resolve a bare command, invoke a shell, or own/kill the GUI process tree.
- Within a conversion task session, source reinspection, capability discovery when needed, planning and execution share one initialized process. The Machine deadline starts before waiting for the Windows process queue. Preparation queries keep their 30-second response deadline inside the remaining ten-minute task budget. Earlier action checks, filesystem preparation and user selections are outside that session budget; direct Markdown proofreading first inspects the source in a separate query session. The process closes after validation; no process is cached between sessions, and input/output integrity checks remain in place.
- Changing the connection mode or manual path cancels active work and atomically resets connection checks, the runtime capability projection, file capability caches, and pending preloads. Request generations and entry identity prevent invalidated work from restoring stale results.
- An in-flight capability query stops when its last waiting action or discovery request ends. File actions, sidebar discovery and background preloads settle their own inspection cleanup before completing. Obsidian quit cancels checks and Machine requests, then waits for their cleanup and native process closure. Quitting Obsidian or disabling the plugin starts a ten-second wait for inspection cleanup, including one retry of still-owned inspection directories. Cleanup failure and timeout are reported separately. Explicit connection checks and sidebar format refresh discard cached discovery for future consumers. A superseded query continues while an active file action needs it.
- Successful discovery can return a file with no matching capability. The sidebar and menus use that empty result. An attempted task without an available capability reports a typed failure.
- The client initializes JSON-RPC 2.0 as `docwen.machine` 2.0, requires `server.name` to be exactly `DocWen`, Artifact Bundle v3, and a stable DocWen product version at least 0.23.0 on Windows (0.17.0 on Linux). Machine/Bundle identities remain separate from the product-version gate; package acceptance can additionally pin an exact candidate version. Every Artifact Bundle must repeat the exact product version returned by that session's initialize response; a mismatch fails closed.
- An `incompatible_protocol` response retains the protocol sent by Assistant plus the received/supported protocol and server identity returned by DocWen. A generic initialize `-32602` remains an invalid-parameter error and is never promoted to a version mismatch merely because of its JSON-RPC code.
- Machine v2 uses stdout for protocol frames and permits human-readable diagnostics on stderr. Assistant accepts bounded stderr diagnostics on successful exit and rejects complete JSON-RPC 2.0 frames found on stderr, including when mixed with logs. The stderr byte limit and all exit, framing, task, and process ownership checks still apply. Raw diagnostics from a successful session stay in transient process memory and do not appear in results or shareable diagnostics.
- The bounded child environment preserves the relevant platform home and profile-directory variables, temporary directories, `DOCWEN_DATA_DIR`, `DOCWEN_CONFIG_DIR`, `DOCWEN_LOG_DIR` and truthy `DOCWEN_LOG_TO_TEMP`. DATA selects a whole profile; CONFIG and LOG override only their components. Relative selectors are resolved before changing the child working directory. No unrelated `DOCWEN_*` variables, credentials or Node options are forwarded. Start Obsidian with the intended profile selection; changing the DocWen executable alone does not override it.
- Queries and tasks have timeouts. Machine stdin Writable errors are observed explicitly: asynchronous write failures such as `EPIPE` fail the shared session queue, reject bounded waiters, and start the same idempotent process-tree cleanup. Cancellation sends `task/cancel` after task acceptance, but if normal close has already called `stdin.end()` the cancellation path fails the waiter and cleans up without writing to the ended stream. If the server does not settle within two seconds, cancellation terminates the owned process tree; cancellation before acceptance and plugin unload also settle waiting callers and terminate every owned process tree. Stderr is capped at 256 KiB, protocol frames at 16 MiB, and queued messages at 64. Responses must match an outstanding request. Only the accepted task may send progress and one terminal notification. Consecutive valid increasing progress messages for one task are safely coalesced without dropping control or terminal messages. Linux x64/arm64 uses an embedded dual-subreaper lifetime owner with authenticated wait-child pidfd termination; completion requires every owned child to be reaped. A lost ownership proof stays unconfirmed and blocks further sessions on that client instance. Unknown Linux architectures fail before image writes or business spawn; no procfs/group fallback remains.
- Every file handle contains an absolute local locator, immutable `kind`/`role`, a unique normalized relative-POSIX `logical_path`, media type, byte length, and SHA-256. Inputs are preflighted before hashing, limited to 256 files, 512 MiB per file and 1 GiB total, then hashed sequentially with identity revalidation. Capability `input_shape` declares role/kind/media-type slots and rejects undeclared roles; DocWen rechecks handles at plan and execute boundaries.
- Markdown-to-DOCX uses the source-native `convert.markdown_source.to_docx` capability. The task contains exactly one isolated Markdown `source` plus zero or more declared image `linked_resource` inputs resolved through Obsidian's metadata cache. PNG, JPEG, GIF, BMP, and WebP bytes are deduplicated by Vault path, authenticated, and supplied with canonical logical paths. The Assistant never discovers sibling files or scans the Vault/CWD. Missing, unsupported, stale-cache, empty, or over-budget images fail before task planning. Number Suite runtime state is not consulted. Request-scoped Word numbering preferences are sent only when the selected capability advertises `remove_numbering`, `add_numbering`, `numbering_scheme`, or `heading_numbering_render_mode`; Markdown extension selection remains owned by DocWen. Declared-image exports and ordinary local Wiki navigation require the advertised `markdown_resource_bindings` option: `{authored_sha256, images: [{authored_token, logical_path}], wiki_links?: [{authored_token, href}]}`. Image bindings reference only visible image tokens and declared resources. Optional Wiki bindings authenticate visible ordinary Wiki tokens and Obsidian's chosen `obsidian://` note, heading, or block URI; they add no linked note content or absolute Vault paths to the task. Source hash mismatch, conflicting mappings, missing required capability support, and undeclared resources fail closed. Original source bytes are preserved, including UTF-8 BOM and line endings. Wiki and Markdown image policies remain independent. Markdown transclusion remains outside this route, and unresolved navigation never triggers sibling-file discovery or a Vault/CWD scan.

Vault capture checks a closed file's known size before reading and its actual size before staging. An open Markdown editor uses its current UTF-8 byte length. Its text must round-trip through UTF-8 and still match the captured editor text immediately before publication. When a different detected format is accepted, the Assistant hashes the canonical copy in bounded chunks and honors cancellation before reinspection.

Heading numbering accepts exactly one Markdown document, one preferred primary entry and no relations. It supports the flat `docwen.artifact_layout.v1` bundle and Core's single-document `docwen.document_node.v1` bundle. The document node requires entry ordinal zero, matching `locator` and `logical_path` of the form `<node>/<node>.md`, and the matching `suggested_name`. Both the client and the final host write boundary validate UTF-8 before replacing note content.

Full, collapsed and shortcut local reference images are declared by the current CommonMark syntax tree. If Obsidian omits their embed records, Assistant resolves each explicit definition destination through the host's `getFirstLinkpathDest` API and applies the same resource-binding and byte checks. Existing records with nonmatching overlapping ranges, displaced identical tokens or conflicting definition targets still fail closed. An inline Markdown image with an explicit relative path inside the source folder can use one exact Vault file lookup when its embed record is absent and no raw cache record conflicts. This lookup uses no basename search or other guessed target. Wiki images and ordinary Wiki navigation still require exact cache records, and missing required resources stop the export.

Coverage validates the current reference target as well as the image occurrence, so a changed definition cannot authorize an older cache target. For an uncached reference, URI query and fragment delimiters are separated before its path segments are decoded once for the host resolver. An encoded separator, delimiter or percent sign has no unambiguous host linkpath representation and still requires exact cache metadata; Assistant never tries alternate raw and decoded paths. Escaped percent signs and URI delimiters retain their literal meaning; ambiguous cache representations are rejected instead of being decoded repeatedly or selecting a different resource.

## Methods used

GUI open has one 90-second budget beginning before the Windows queue; waiting for that queue is capped at 15 seconds. The remaining process budget includes a 15-second CLI-startup allowance, with the rest passed to Core as the control deadline. Status queries use a 15-second total budget and a five-second Core deadline. Successful open still requires Core's accepted response; a visible window alone does not establish file delivery. Structured nonzero-exit error codes are retained separately from queue and process timeout phases. Cancellation terminates only the owned control CLI, not an independently running GUI.

Explicit GUI opens take priority among waiting Windows requests without interrupting the current process owner. Background file inspections run serially, coalesce the same pending path, and discard superseded results. Edits to the active file debounce for 300 ms; edits to other files invalidate their cached inspection without eagerly starting a process. Opening those files or explicitly requesting an action performs the required inspection.

The resource-query locale is a display preference, not a conversion default. Conversion tasks do not derive `options.locale` from Assistant's interface language; the connected Core owns omitted output-language defaults. Numeric Windows owner startup diagnostics pass through the finite shareable-diagnostic filter. Before a target exists, the Windows owner retries only sharing/locking errors (32/33) at 100 ms intervals for at most five seconds, within the parent operation deadline and cancellation boundary. Other errors fail immediately. A failed creation with its empty Job handle confirmed closed reports a spawn failure without blocking later operations; unconfirmed runtime cleanup still blocks them. A target's reserved exit codes cannot impersonate this pre-creation result. No antivirus exception or protection change is made.

Optimization choices join `resource/list` IDs to available `transform` capabilities through
`optimization_id`. Input slots and output media types must match, and the match must be unique.
Ordinary conversion excludes optimizer capabilities. The chosen capability and its supported options
are passed into execution, avoiding a second discovery query; a missing or unavailable optimizer fails
without falling back to ordinary conversion. Core checks the full Office preconversion chain again at
planning and acceptance. Global settings contribute only options exposed by the chosen capability.


| Plugin behavior | Boundary |
|---|---|
| Diagnostics / connection check | Machine `health/check` |
| Start, activate, or open in DocWen | Local CLI `gui open --json` (no Machine handshake) |
| Inspect an isolated input | Machine `file/inspect` |
| Discover stable capabilities | Machine `capability/list` |
| Discover templates, optimizations, numbering schemes | Machine `resource/list` |
| Markdown to DOCX | Machine `convert.markdown_source.to_docx` |
| Markdown to XLSX | Machine `convert.markdown.to_xlsx` |
| DOCX to Markdown | Machine `convert.docx.to_markdown` |
| XLSX to Markdown | Machine `convert.xlsx.to_markdown` |
| Markdown proofreading | Machine `validate.markdown` |
| Markdown heading numbering | Machine `transform.markdown.heading_numbering` |

Support comes from the conjunction of content-derived `file/inspect` results and available Machine capabilities for the admitted source media type. The Assistant does not infer conversion support from extensions or DocWen route IDs. Route-specific optimizers are not exposed until DocWen promotes them to a normalized Machine capability.

## Artifact Bundle consumption

DocWen writes only to a request-owned staging directory. Before using a completed task, the Assistant validates:

- Bundle schema, producer, task identity, artifact and entry uniqueness;
- a supported `layout_schema` (`docwen.artifact_layout.v1` or `docwen.document_node.v1`) and normalized artifact `logical_path` values;
- producer product version equality with the initialized Machine server for that same process;
- normalized relative locators and containment after canonical path resolution;
- regular-file status, byte length, and SHA-256 for every artifact;
- entry roles, relation roles/kinds/ordinals, structural ownership, acyclicity, and reachability.

Validation accepts at most 1,024 artifacts, 1,024 entries and 4,096 relations, with a 512 MiB per-artifact and 1 GiB total artifact budget. Proofreading JSON is additionally capped at 16 MiB before it is read into memory.

Conversion selects an existing output parent. A `docwen.artifact_layout.v1` Bundle is accepted only for one DOCX or XLSX document matching the requested target, one preferred primary entry at ordinal zero, no other artifacts or relations, and equal portable `logical_path` and `suggested_name` basenames. Its prepared file is published with one atomic no-replace hard link. Markdown and grouped outputs preserve every validated `logical_path` inside one `docwen.document_node.v1` result directory, without requiring a node JSON. Source-native Markdown-to-DOCX requires one preferred DOCX and one primary entry, with exact size and SHA-256 in the Bundle. The preferred output is selected by the entry, not artifact ordering; manifests are excluded from the business output list. Names retain the producer's source stem, timestamp and admitted input format. Staged and prepared bytes are revalidated before publication. Both forms preserve the selected parent identity, cancellation and the synchronous host source guard; existing files or directories are never replaced. Grouped outputs use one atomic no-replace directory publication. The final absence check is diagnostic only: Windows uses the operating system's directory rename behavior, while Linux x64 uses an embedded Node-API 8 `renameat2(RENAME_NOREPLACE)` helper whose SHA-256 is checked before loading. The helper is bundled inside `main.js`; it adds no loose plugin asset or runtime dependency on another repository. Unsupported Linux architectures, runtimes, kernels or filesystems fail before publication. Existing result roots, including empty or non-empty roots created by an external writer after the final check, changed parents, source conflicts and cancellation before commit prevent publication; cancellation after publication does not turn a completed export into failure. The CLI never receives the user's destination path.

Markdown-to-Word export proofreading is separate from direct Markdown validation. Only
`convert.markdown_source.to_docx` may receive the advertised closed `proofread` object.
Assistant sends all four booleans: `enable_symbol_pairing`, `enable_symbol_correction`,
`enable_typos_rule`, and `enable_sensitive_word`, including explicit false values so
request choices override Core configuration. All false means no checks. Disabling
Word export proofreading omits the object and retains ordinary conversion behavior,
including with older backends. Enabled requests require the object and all four
boolean properties in the selected capability schema; missing or incompatible
support fails before review/planning with upgrade or disable guidance. There is no
fallback to Markdown validation, resolved-document conversion, or an unproofread
success. Core checks the generated Word document and embeds Word comments before
returning the result. Spreadsheet exports never request proofreading. Export success
alone does not claim that comments were generated; the document may have no issues.

Proofreading and in-place heading numbering use the same detected-format admission as exports. Numbering checks closed notes as strict UTF-8 and inspects a snapshot with the original file extension before writing. If explicit format acceptance is required, the numbering confirmation identifies the file that will change. Proofreading reports for attachments remain readable when there is no open Markdown editor. Clicking an issue only reveals an attachment in an existing Markdown editor.

Direct Markdown proofreading always selects the `validate.markdown` capability, reads the preferred `docwen.proofread_report.v2` JSON resource, and never commits that report. It does not invoke Markdown→DOCX conversion or DocWen's conversion post-processing pipeline. Numbering still passes through the existing editor/Vault snapshot, conflict, and reconciliation transaction before changing a note.

## Source ownership

| File | Responsibility |
|---|---|
| `src/docwen/machine-framing.ts` | Canonical `Content-Length` encoder and incremental decoder |
| `src/docwen/process-launch.ts` | Shared fixed launch-target validation and bounded child environment |
| `src/docwen/machine-client.ts` | Content-process lifecycle, JSON-RPC, negotiation, cancellation, terminal state, and strict Bundle validation |
| `src/docwen/gui-control-client.ts` | Machine-independent `gui open` process, CLI envelope validation, timeout and output bounds |
| `src/docwen/client.ts` | Consumer-neutral option mapping, report parsing, and atomic output commit |
| `src/docwen/capability-service.ts` | Inspection plus Machine capability projection for Assistant use cases |
| `src/docwen/path.ts` | Fixed execution-alias target plus deterministic manual `DocWenCLI.exe` validation |
| `src/docwen/connection-monitor.ts` | Transient connection checking, product version, and typed status state |
| `src/docwen/errors.ts` | Local boundary errors and remote Machine failures |
| `src/host/vault-read-snapshot.ts` | Isolated source snapshots plus Obsidian-resolved declared Markdown/image inputs and ordinary WikiLink navigation bindings |
| `src/host/vault-write-transaction.ts` | Editor/Vault conflict-safe numbering commit |

New DocWen operations require a versioned Machine capability, mocked process-boundary tests, Bundle/commit negative tests, and packaged CLI verification before UI exposure. Automatic-discovery changes additionally require a signed MSIX install/upgrade/alias-disable/uninstall matrix; the portable package remains a separate fallback claim.
