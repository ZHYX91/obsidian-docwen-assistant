"""Build this Assistant checkout and pinned peer plugins into an isolated Obsidian vault."""

import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

projects = json.loads(Path(__file__).with_name("projects.json").read_text())
work = Path(os.environ["RUNNER_TEMP"]) / "obsidian-desktop-check"
work.mkdir()
vault = work / "vault"
plugins = vault / ".obsidian" / "plugins"
plugins.mkdir(parents=True)
profile = work / "profile"
profile.mkdir()
output = work / "exports"
output.mkdir()


def build(project, checkout):
    """Build the checkout whose tree will actually be installed in the host."""

    def run(*args):
        return subprocess.run(args, cwd=checkout, check=True, capture_output=True, text=True)

    try:
        run("npm", "ci", "--no-audit", "--no-fund")
        run("npm", "run", "build")
        dist = checkout / "dist"
        manifest = json.loads((dist / "manifest.json").read_text())
        plugin_id = manifest["id"]
        if plugin_id != project:
            raise ValueError(f"Unexpected plugin id {plugin_id}")
        folder = plugins / plugin_id
        folder.mkdir()
        for name in ("main.js", "manifest.json", "styles.css"):
            shutil.copyfile(dist / name, folder / name)
        print(f"{plugin_id} tree {run('git','rev-parse','HEAD^{tree}').stdout.strip()} "
              f"main.js sha256 {hashlib.sha256((folder / 'main.js').read_bytes()).hexdigest()}", flush=True)
        return plugin_id
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f"{project}: {error.stdout[-2000:]} {error.stderr[-2000:]}") from error


def build_peer(item):
    project, commit = item
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError(f"{project} must pin a full commit SHA")
    checkout = work / project
    checkout.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=checkout, check=True)
    subprocess.run(["git", "fetch", "--quiet", "--no-tags", "--depth=1",
                    f"https://github.com/ZHYX91/obsidian-{project}.git", commit], cwd=checkout, check=True)
    subprocess.run(["git", "checkout", "--quiet", "--detach", commit], cwd=checkout, check=True)
    return build(project, checkout)


with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    assistant = pool.submit(build, "docwen-assistant", Path(__file__).resolve().parents[2])
    ids = [*pool.map(build_peer, projects.items()), assistant.result()]
evidence = work / "ui-evidence"
evidence.mkdir(exist_ok=True)
identities = {
    plugin_id: {
        name: hashlib.sha256((plugins / plugin_id / name).read_bytes()).hexdigest()
        for name in ("main.js", "manifest.json", "styles.css")
    }
    for plugin_id in ids
}
(evidence / "installed-assets.json").write_text(json.dumps(identities, indent=2))
(vault / ".obsidian" / "community-plugins.json").write_text(json.dumps(ids))
(vault / ".obsidian" / "app.json").write_text(json.dumps({"alwaysUpdateLinks": True}))
(vault / "Daily").mkdir()
(plugins / "chrono-notes" / "data.json").write_text(json.dumps({
    "periodicNotes": {"daily": {"enabled": True, "pattern": "[Daily]/YYYY-MM-DD", "templatePath": ""}},
    "confirmPeriodicNoteCreation": False,
}))
(plugins / "docwen-assistant" / "data.json").write_text(json.dumps({
    "docwenConnectionMode": "manual",
    "docwenCliPath": os.environ["DOCWEN_TEST_BINARY"],
}))
(vault / "Desktop check.md").write_text("# 1. Desktop check\n\nRenderer conversion witness 317592.\n")
(vault / "Clipboard.md").write_text("| Key | Value |\n| --- | --- |\n| 文本 | Καφές 🪴 |\n")
(profile / "obsidian.json").write_text(json.dumps({
    "vaults": {"736576656e746573": {"path": str(vault), "ts": 1, "open": True}},
    "updateDisabled": True,
    "disableGpu": True,
}))
