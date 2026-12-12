"""Install a verified Assistant bundle or source build with pinned peers in a disposable Vault."""

import concurrent.futures
import hashlib
import json
import base64
import os
from pathlib import Path
import re
import shutil
import subprocess

from wiki_fixture import wiki_line

projects = json.loads(Path(__file__).with_name("projects.json").read_text())
if os.environ.get("DESKTOP_PEER_COMMITS"):
    overrides = json.loads(os.environ["DESKTOP_PEER_COMMITS"])
    if not isinstance(overrides, dict) or set(overrides) != set(projects):
        raise ValueError("Extended desktop checks require all six reviewed peer revisions")
    projects = overrides
work = Path(os.environ["RUNNER_TEMP"]) / "obsidian-desktop-check"
work.mkdir()
vault = work / "vault"
plugins = vault / ".obsidian" / "plugins"
plugins.mkdir(parents=True)
profile = work / "profile"
profile.mkdir()
output = work / "exports"
output.mkdir()
evidence = work / "evidence"
evidence.mkdir()


def build(project, checkout, candidates=()):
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
        identity = {
            "id": plugin_id,
            "version": manifest["version"],
            "commit": run("git", "rev-parse", "HEAD").stdout.strip(),
            "tree": run("git", "rev-parse", "HEAD^{tree}").stdout.strip(),
            "candidates": list(candidates),
            "assets": {name: hashlib.sha256((folder / name).read_bytes()).hexdigest()
                       for name in ("main.js", "manifest.json", "styles.css")},
        }
        print(json.dumps(identity), flush=True)
        return identity
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f"{project}: {error.stdout[-2000:]} {error.stderr[-2000:]}") from error


def build_peer(item):
    project, configured = item
    commits = [configured] if isinstance(configured, str) else configured
    if not isinstance(commits, list) or not commits or any(
        not isinstance(commit, str) or not re.fullmatch("[0-9a-f]{40}", commit)
        for commit in commits
    ):
        raise ValueError(f"{project} must pin a full commit SHA")
    checkout = work / project
    checkout.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=checkout, check=True)
    subprocess.run(["git", "fetch", "--quiet", "--no-tags",
                    f"https://github.com/ZHYX91/obsidian-{project}.git", *commits], cwd=checkout, check=True)
    subprocess.run(["git", "checkout", "--quiet", "--detach", commits[0]], cwd=checkout, check=True)
    for commit in commits[1:]:
        # This disposable local composition never updates a remote branch or merges a PR.
        subprocess.run(["git", "-c", "user.name=Desktop acceptance",
                        "-c", "user.email=desktop-acceptance@example.invalid",
                        "merge", "--quiet", "--no-edit", "--no-ff", commit], cwd=checkout, check=True)
    if project == "chrono-notes":
        baseline_css = "\n".join(subprocess.run(
            ["git", "show", f"{commits[0]}:src/ui/styles/{name}.css"],
            cwd=checkout, check=True, capture_output=True, text=True,
        ).stdout for name in ("month-and-interval", "settings", "year-and-week"))
        (evidence / "chrono-baseline.css").write_text(baseline_css)
    return build(project, checkout, commits)


def install_assistant():
    bundle = Path(os.environ["RUNNER_TEMP"]) / "candidate-bundle"
    candidate = json.loads((bundle / "candidate-bundle.json").read_text())
    tree = subprocess.check_output(["git", "rev-parse", "HEAD^{tree}"], text=True).strip()
    if (candidate["plugin"]["id"] != "docwen-assistant" or candidate["source"]["commit"] != os.environ["GITHUB_SHA"]
            or candidate["source"]["tree"] != tree):
        raise ValueError("Assistant bundle does not match this checkout")
    folder = plugins / "docwen-assistant"
    folder.mkdir()
    assets = {}
    for name in ("main.js", "manifest.json", "styles.css"):
        artifact = next(asset for asset in candidate["product"]["assets"] if asset["name"] == name)
        source = bundle / name
        installed = folder / name
        if not source.is_file() or source.is_symlink():
            raise ValueError(f"Invalid Assistant asset: {name}")
        shutil.copyfile(source, installed)
        payload = installed.read_bytes()
        digest = hashlib.sha256(payload).hexdigest()
        if len(payload) != artifact["size"] or digest != artifact["sha256"]:
            raise ValueError(f"Assistant asset changed during installation: {name}")
        assets[name] = digest
    identity = {
        "id": "docwen-assistant",
        "version": candidate["plugin"]["version"],
        "commit": candidate["source"]["commit"],
        "tree": candidate["source"]["tree"],
        "assets": assets,
        "artifactId": os.environ["CANDIDATE_ARTIFACT_ID"],
        "bundleSha256": hashlib.sha256((bundle / "candidate-bundle.json").read_bytes()).hexdigest(),
        "installation": "official Candidate Bundle runtime members",
    }
    print(json.dumps(identity), flush=True)
    return identity


with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    assistant = (pool.submit(install_assistant) if os.environ.get("CANDIDATE_ARTIFACT_ID")
                 else pool.submit(build, "docwen-assistant", Path(__file__).resolve().parents[2]))
    builds = [*pool.map(build_peer, projects.items()), assistant.result()]
ids = [build["id"] for build in builds]
core_digest = hashlib.sha256(Path(os.environ["DOCWEN_TEST_BINARY"]).read_bytes()).hexdigest()
if os.environ.get("DOCWEN_SOURCE_CORE_SHA"):
    source = json.loads(Path(os.environ["DOCWEN_SOURCE_CORE_IDENTITY"]).read_text())
    if (source["kind"] != "source-checkout-not-release-bundle" or source["repository"] != "ZHYX91/docwen"
            or source["commit"] != os.environ["DOCWEN_SOURCE_CORE_SHA"]
            or source["launcherSha256"] != core_digest):
        raise ValueError("Source Core identity does not match the executable being installed")
    core_identity = {"core": source["version"], "coreKind": source["kind"],
                     "coreExecutableSha256": source["launcherSha256"], "coreSource": source}
    (evidence / "SOURCE_CORE.json").write_text(json.dumps(source, indent=2) + "\n")
else:
    core_identity = {
        "core": os.environ["DOCWEN_PACKAGE_VERSION"], "coreKind": "published-release",
        "coreArchiveSha256": os.environ["DOCWEN_ARCHIVE_SHA256"], "coreExecutableSha256": core_digest,
    }
wiki = wiki_line(core_identity)
(evidence / "builds.json").write_text(json.dumps({
    "host": os.environ.get("OBSIDIAN_TEST_VERSION"),
    **core_identity,
    "wikiLine": wiki,
    "builds": builds,
}, indent=2) + "\n")
(vault / ".obsidian" / "community-plugins.json").write_text(json.dumps(ids))
(vault / ".obsidian" / "app.json").write_text(json.dumps({"alwaysUpdateLinks": True, "showUnsupportedFiles": True}))
(vault / "Daily").mkdir()
(vault / "Calendars").mkdir()
(vault / "Calendars" / "team.ics").write_text(
    "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//ZHYX91//Chrono Host Acceptance//EN\n"
    "BEGIN:VEVENT\nUID:chrono-host-ics-317592@example.invalid\n"
    "DTSTAMP:20261203T000000Z\nDTSTART;VALUE=DATE:20261002\nDTEND;VALUE=DATE:20261003\n"
    "SUMMARY:Chrono Host ICS 317592\nEND:VEVENT\nEND:VCALENDAR\n"
)
(plugins / "chrono-notes" / "data.json").write_text(json.dumps({
    "schemaVersion": 22 if os.environ.get("DESKTOP_PEER_COMMITS") else 21,
    # Start the selection workflow empty; an unversioned partial settings file
    # otherwise exercises legacy CN/SG migration instead of choosing a region.
    "calendarExtensions": [],
    "holidayRegions": [],
    "periodicNotes": {"daily": {"enabled": True, "pattern": "[Daily]/YYYY-MM-DD", "templatePath": ""}},
    "confirmPeriodicNoteCreation": False,
    "ics": {"enabled": True, "sources": ["Calendars/team.ics"]},
}))
(plugins / "docwen-assistant" / "data.json").write_text(json.dumps({
    "docwenConnectionMode": "manual",
    "docwenCliPath": os.environ["DOCWEN_TEST_BINARY"],
}))
assets = vault / "assets"
assets.mkdir()
(assets / "witness.png").write_bytes(base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAG0lEQVR42mMQCdjyYZUGJsmAVVQkYAvDoNQBAKzVW0H1sA6kAAAAAElFTkSuQmCC"
))
(vault / "Desktop check.md").write_text(
    "# 1. Desktop check\n\n"
    "Renderer conversion witness 317592.\n\n"
    "| Table witness | Value |\n| --- | --- |\n| Ordered row | first |\n\n"
    "Before image witness.\n\n"
    "![[assets/witness.png]]\n\n"
    "After image witness.\n\n"
    f"{wiki}\n"
)
(vault / "Wiki navigation target.md").write_text("# Wiki navigation target\n\nNavigation-only fixture.\n")
(vault / "Clipboard.md").write_text("| Key | Value |\n| --- | --- |\n| 文本 | Καφές 🪴 |\n")
(profile / "obsidian.json").write_text(json.dumps({
    "vaults": {"736576656e746573": {"path": str(vault), "ts": 1, "open": True}},
    "updateDisabled": True,
    "disableGpu": True,
}))
