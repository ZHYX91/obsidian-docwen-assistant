# Security Policy

DocWen Assistant handles local Vault text, executable paths, subprocesses, staged artifacts, and release assets. A vulnerability that crosses those boundaries should be reported privately.

## Reporting a vulnerability

Report vulnerabilities and sensitive security concerns only through [GitHub’s private reporting form](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new). Keep these reports out of public issues and pull requests, even if the private form is unavailable.

Include the affected plugin revision, DocWen version, Obsidian version, operating system and version, impact, and the smallest sanitized reproduction. Remove credentials, note contents, Vault and document paths, executable locations, unsanitized CLI output, and unrelated `data.json` values.

## Security scope

Relevant reports include stale editor or Vault writes, path or staging escape, unsafe symlink or overwrite handling, process-tree or protocol-boundary failures, malformed Bundle graph/path/hash acceptance, loss of `data.json`, exposure of private content, and release provenance or hosted-byte substitution.

DocWen Core conversion, OCR, proofreading, or CLI vulnerabilities outside the Assistant boundary belong exclusively in [DocWen Core’s private reporting form](https://github.com/ZHYX91/docwen/security/advisories/new).

## Supported revisions and response

Reports are evaluated against the current default branch and relevant tagged revisions. There is no guaranteed support lifetime, response deadline, or remediation deadline. The maintainer will coordinate disclosure according to reproducibility, impact, affected revisions, and release readiness.

## Public reports

Ordinary bugs, feature requests, unsupported-host questions, and already-public hardening suggestions belong in [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) unless they demonstrate a concrete confidentiality, integrity, or availability impact.
