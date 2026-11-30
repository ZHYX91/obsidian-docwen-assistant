"""Build the pinned mobile plugins and a new, self-contained test vault."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

work = Path(os.environ["RUNNER_TEMP"])
evidence = work / "mobile-evidence"
evidence.mkdir(exist_ok=True)
vault = work / "PluginQA"
plugins = vault / ".obsidian" / "plugins"
plugins.mkdir(parents=True)
refs = json.loads((Path(__file__).resolve().parents[1] / "desktop/projects.json").read_text())
mobile_ids = {"chrono-notes", "folder-nodes", "link-integrity", "number-suite", "property-order", "structural-tables"}
if set(refs) != mobile_ids:
    raise ValueError("Expected exactly the six mobile plugin IDs in desktop/projects.json")


def build(item):
    name, sha = item
    if not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError(f"Invalid Git commit for {name}")
    src = work / f"mobile-src-{name}"
    src.mkdir()
    log_path = work / f"mobile-build-{name}.log"
    with log_path.open("w") as log:
        def run(*args):
            process = subprocess.run(args, cwd=src, stdout=log, stderr=subprocess.STDOUT)
            if process.returncode:
                print(log_path.read_text()[-4000:], flush=True)
                process.check_returncode()
        run("git", "init", "-q")
        run("git", "fetch", "-q", "--depth=1", f"https://github.com/ZHYX91/obsidian-{name}.git", sha)
        run("git", "checkout", "-q", "--detach", sha)
        run("npm", "ci", "--no-audit", "--no-fund")
        run("npm", "run", "build")
    folder = plugins / name
    folder.mkdir()
    hashes = {}
    manifest = json.loads((src / "dist/manifest.json").read_text())
    if manifest["id"] != name or manifest["isDesktopOnly"] is not False:
        raise ValueError(f"{name} is not an eligible mobile plugin")
    for asset in ("main.js", "manifest.json", "styles.css"):
        path = folder / asset
        shutil.copyfile(src / "dist" / asset, path)
        hashes[asset] = hashlib.sha256(path.read_bytes()).hexdigest()
    return name, {"commit": sha, "version": manifest["version"], "sha256": hashes}


with ThreadPoolExecutor(max_workers=2) as pool:
    identities = dict(pool.map(build, sorted(refs.items())))
(evidence / "plugin-builds.json").write_text(json.dumps(identities, indent=2))
(vault / ".obsidian/community-plugins.json").write_text(json.dumps(sorted(refs)))
(vault / ".obsidian/app.json").write_text(json.dumps({"livePreview": True, "propertiesInDocument": "visible"}))
(vault / "Start.md").write_text("---\naliases: [alpha, beta, gamma]\n---\n# Mobile fixture\n\nUnchanged witness 317592. [[MissingMobileTarget]].\n")
(vault / "Blank.md").write_text("\n")
