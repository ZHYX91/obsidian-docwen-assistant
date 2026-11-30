"""Operate a new Android emulator through ADB touch input and public Android accessibility nodes."""
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import time
from xml.etree import ElementTree as ET

root = Path(os.environ["RUNNER_TEMP"])
evidence = root / "mobile-evidence"
remote = "/sdcard/Documents/PluginQA"
package = "md.obsidian"
checks = {}


def adb(*args, timeout=30, binary=False):
    p = subprocess.run(["adb", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if p.returncode:
        raise RuntimeError(f"adb {args[:3]}: {p.stderr.decode(errors='replace')[-1000:]}")
    return p.stdout if binary else p.stdout.decode(errors="replace").strip()


def shell(*args, timeout=30):
    return adb("shell", shlex.join(args), timeout=timeout)


def tree():
    shell("uiautomator", "dump", "/sdcard/mobile-qa-window.xml", timeout=18)
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/mobile-qa-window.xml", binary=True))


def labels(node):
    return [v for v in (node.get("text"), node.get("content-desc")) if v]


def find(nodes, *choices, partial=False, input_fields=False):
    for choice in choices:
        for node in nodes.iter("node"):
            if not input_fields and node.get("class") == "android.widget.EditText":
                continue
            for value in labels(node):
                matches = choice.casefold() in value.casefold() if partial else choice.casefold() == value.casefold()
                if matches and node.get("enabled", "true") == "true":
                    return node
    return None


def tap(node):
    coords = list(map(int, re.findall(r'-?\d+', node.get("bounds", ""))))
    if len(coords) != 4 or coords[2] <= coords[0] or coords[3] <= coords[1]:
        raise ValueError("No tappable area for " + str(labels(node)))
    shell("input", "tap", str((coords[0] + coords[2]) // 2), str((coords[1] + coords[3]) // 2))
    time.sleep(0.45)


def wait_for(look, label, seconds=22):
    end = time.monotonic() + seconds
    last = []
    while time.monotonic() < end:
        nodes = tree()
        value = look(nodes)
        if value is not None and value is not False:
            return value
        last = [v for n in nodes.iter("node") for v in labels(n)]
        time.sleep(0.45)
    raise RuntimeError(f"Timed out waiting for {label}. Visible: {last[:50]}")


def capture(label):
    (evidence / f"{label}.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    (evidence / f"{label}.xml").write_bytes(ET.tostring(tree(), encoding="utf-8"))


def save_results():
    (evidence / "results.json").write_text(json.dumps(checks, indent=2))


def open_file(name):
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d",
          f"obsidian://open?vault=PluginQA&file={name}", package)
    time.sleep(1)


def onboarding():
    shell("monkey", "-p", package, "-c", "android.intent.category.LAUNCHER", "1")
    opened = False
    chose_test_folder = False
    for index in range(30):
        nodes = tree()
        texts = [label for node in nodes.iter("node") for label in labels(node)]
        (evidence / f"onboarding-{index:02}.xml").write_bytes(ET.tostring(nodes))
        print("Onboarding:", texts[:25], flush=True)
        if find(nodes, "Trust author and enable plugins") is not None:
            tap(find(nodes, "Trust author and enable plugins"))
            opened = True
            continue
        if opened and any(n.get("package") == package for n in nodes.iter("node")):
            return
        choice = find(nodes, "Use my existing vault", "Choose folder", "Allow file access",
                      "ALLOW", "On this device", "Open folder as vault")
        if choice is not None:
            tap(choice)
            continue
        is_picker = any("documentsui" in n.get("package", "") for n in nodes.iter("node"))
        if is_picker:
            confirm = find(nodes, "Use this folder")
            in_test_folder = any(
                node.get("text") == "PluginQA" and node.get("resource-id", "").endswith(":id/breadcrumb_text")
                for node in nodes.iter("node")
            )
            if chose_test_folder and in_test_folder and confirm is not None:
                tap(confirm)
                continue
            folder = find(nodes, "PluginQA")
            if folder is not None:
                chose_test_folder = True
                tap(folder)
                continue
            location = find(nodes, "Documents")
            if location is not None:
                tap(location)
                continue
            menu = find(nodes, "Show roots", "Show navigation drawer")
            if menu is not None:
                tap(menu)
                continue
        if any("all files" in value.lower() for value in texts):
            toggle = next((n for n in nodes.iter("node") if n.get("checkable") == "true"), None)
            if toggle is not None and toggle.get("checked") != "true":
                tap(toggle)
            shell("input", "keyevent", "KEYCODE_BACK")
            continue
        if find(nodes, "Start", "Start.md", "Mobile fixture", "No file is open",
                "Close current tab", "New tab", partial=True) is not None:
            return
        time.sleep(1)
    raise RuntimeError("Vault onboarding did not reach the workspace")


def palette(command):
    shell("input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_P")
    wait_for(lambda n: next((v for v in n.iter("node") if v.get("class") == "android.widget.EditText"
                            and v.get("focused") == "true"), None), "command palette")
    shell("input", "text", command.replace(" ", "%s"))
    result = wait_for(lambda nodes: find(nodes, command, partial=True), command)
    tap(result)


def probe(name, command, expected, *, file="Start", action=None):
    try:
        open_file(file)
        palette(command)
        if name == "structural-tables":
            table = "| Region | Sales | < |\n| Quarter | Q1 | Q2 |\n| --- || --- | --- |\n| North | 10 | 12 |\n| ^ | 8 | 11 |"
            end = time.monotonic() + 15
            while shell("cat", remote + "/Blank.md") != table:
                if time.monotonic() >= end:
                    raise RuntimeError("The saved table differs from the inserted template")
                time.sleep(0.4)
            capture(name)
            checks[name] = {"passed": True, "command": command, "savedTable": table}
            return
        found = wait_for(lambda n: find(n, *expected, partial=True), name + " content")
        capture(name)
        if action:
            action(found)
        checks[name] = {"passed": True, "command": command, "observed": labels(found)}
    except Exception as exc:
        checks[name] = {"passed": False, "command": command, "error": str(exc)}
        try:
            capture(name + "-failure")
        except Exception as capture_error:
            print("Could not capture", capture_error, flush=True)
    finally:
        save_results()
        print("Probe:", name, checks[name], flush=True)
        shell("input", "keyevent", "KEYCODE_ESCAPE")


def reorder(last):
    tap(last)
    end = time.monotonic() + 12
    while time.monotonic() < end:
        text = shell("cat", remote + "/Start.md")
        if "[beta, gamma, alpha]" in text and "Unchanged witness 317592. [[MissingMobileTarget]]." in text:
            return
        time.sleep(0.35)
    raise RuntimeError("Saved note did not retain reordered aliases and the body witness")


def main():
    adb("wait-for-device", timeout=240)
    end = time.monotonic() + 260
    while shell("getprop", "sys.boot_completed") != "1":
        if time.monotonic() >= end:
            raise RuntimeError("Android did not finish booting")
        time.sleep(2)
    shell("wm", "size", "1080x1920")
    shell("wm", "density", "420")
    shell("settings", "put", "system", "font_scale", "1.20")
    shell("wm", "dismiss-keyguard")
    adb("install", "-r", str(root / "obsidian.apk"), timeout=120)
    shell("appops", "set", package, "MANAGE_EXTERNAL_STORAGE", "allow")
    shell("mkdir", "-p", "/sdcard/Documents")
    adb("push", str(root / "PluginQA"), "/sdcard/Documents/", timeout=120)
    identity = json.loads((evidence / "plugin-builds.json").read_text())
    for name, info in identity.items():
        for asset, digest in info["sha256"].items():
            data = adb("exec-out", "cat", remote + f"/.obsidian/plugins/{name}/{asset}", binary=True)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"Deployed {name}/{asset} hash mismatch")
    version = shell("dumpsys", "package", package)
    if not re.search(r"versionName=1\.12\.7\b", version):
        raise ValueError("Unexpected Obsidian package version")
    checks["device"] = {"android": shell("getprop", "ro.build.version.release"),
                        "api": shell("getprop", "ro.build.version.sdk"),
                        "abi": shell("getprop", "ro.product.cpu.abi"), "verifiedPluginFiles": 18,
                        "obsidian": "1.12.7", "fontScale": shell("settings", "get", "system", "font_scale")}
    save_results()
    onboarding()
    open_file("Start")
    capture("vault")
    probe("property-order", "Reorder property values", ["Move to last"], action=reorder)
    probe("link-integrity", "Diagnose broken links in the current note", ["MissingMobileTarget"], action=tap)
    probe("chrono-notes", "Jump to date", ["Use 2026", "Use a date", "Cancel"], action=lambda _: tap(
        wait_for(lambda n: find(n, "Cancel"), "date dialog cancel")))
    probe("number-suite", "Process a folder or the entire vault", ["Current folder", "Entire vault", "Preview"])
    probe("folder-nodes", "Open node contents", ["Node contents", "Files & folders", "Node path"])
    probe("structural-tables", "Insert structural table", ["Rows", "Columns", "Table size", "Insert"], file="Blank")
    failed = [name for name, value in checks.items() if value.get("passed") is False]
    if failed:
        raise RuntimeError("Mobile probes failed: " + ", ".join(failed))


if __name__ == "__main__":
    try:
        main()
    finally:
        save_results()
        try:
            (evidence / "android.log").write_text(adb("logcat", "-d", "-t", "1000", timeout=12))
            capture("last-screen")
        except Exception as exc:
            print("Final device capture:", exc, flush=True)
