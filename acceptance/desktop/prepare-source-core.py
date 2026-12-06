"""Identify a frozen Core source runtime without treating it as a release bundle."""

import hashlib
import importlib
import importlib.metadata
import json
import platform
from pathlib import Path
import re
import shutil
import subprocess
import sys


def prepare(checkout, commit, output):
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Source Core must be an exact lowercase 40-hex commit")

    def git(*args):
        return subprocess.check_output(["git", "-C", str(checkout), *args], text=True).strip()

    if git("rev-parse", "HEAD") != commit or git("status", "--porcelain"):
        raise ValueError("Source Core must be a clean checkout of the requested commit")
    modules = {}
    for name in ("docwen_core", "docwen_bundle", "docwen_plugin_document", "docwen_plugin_presentation", "docwen_plugin_proofread"):
        path = Path(importlib.import_module(name).__file__).resolve(strict=True)
        if not path.is_relative_to(checkout):
            raise ValueError("Core import escaped the requested checkout")
        modules[name] = str(path.relative_to(checkout))
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    launcher = output / "DocWenCLI"
    # Preserve the installed console script's absolute venv shebang. A symlink
    # would resolve to the differently named entry point during host discovery.
    shutil.copyfile(checkout / ".venv/bin/docwen", launcher)
    launcher.chmod(0o700)
    version = importlib.metadata.version("docwen-core")
    cli_version = subprocess.check_output([str(launcher), "--version"], text=True, timeout=30).strip()
    if version not in cli_version:
        raise ValueError("Source CLI and installed source metadata versions differ")
    record = {
        "kind": "source-checkout-not-release-bundle", "repository": "ZHYX91/docwen",
        "commit": commit, "tree": git("rev-parse", "HEAD^{tree}"),
        "uvLockSha256": hashlib.sha256((checkout / "uv.lock").read_bytes()).hexdigest(),
        "launcherSha256": hashlib.sha256(launcher.read_bytes()).hexdigest(),
        "version": version, "cliVersion": cli_version, "importSources": modules,
        "pythonVersion": platform.python_version(),
        "uvVersion": subprocess.check_output(["uv", "--version"], text=True, timeout=10).strip(),
    }
    (output / "SOURCE_CORE.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(record))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("prepare-source-core.py CHECKOUT COMMIT OUTPUT")
    prepare(Path(sys.argv[1]).resolve(strict=True), sys.argv[2], Path(sys.argv[3]).resolve())
