import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureExportTarget } from "../src/host/export-target-snapshot";

vi.mock("obsidian", () => ({}));
vi.mock("../src/host/vault-files", () => ({
  resolveAbsoluteFilePath: (_vault: unknown, file: { absolutePath: string }) => file.absolutePath,
}));
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "docwen-assistant-export-directory-")));
  roots.push(root);
  const parent = path.join(root, "output");
  await mkdir(parent);
  const output = path.join(parent, "note_20260907_180000_fromMd");
  const leaf = { view: { file: { absolutePath: path.join(output, "note.md") }, editor: { getValue: () => "unsaved" } } };
  const leaves: typeof leaf[] = [];
  const app = { vault: {}, workspace: { getLeavesOfType: () => leaves } };
  const controller = new AbortController();
  return { parent, output, leaf, leaves, controller, assertSource: vi.fn(), capture: () => captureExportTarget(app as never, parent, controller.signal) };
}

describe("export directory snapshot", () => {
  it("publishes to a new root and permits unrelated parent edits", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    f.leaf.view.file.absolutePath = path.join(f.parent, "unrelated.md");
    f.leaves.push(f.leaf);
    await writeFile(f.leaf.view.file.absolutePath, "user");
    const commit = vi.fn().mockResolvedValue("published");
    expect(await snapshot.publish(f.output, commit, f.assertSource)).toBe("published");
    expect(commit).toHaveBeenCalledOnce();
  });

  it("preserves a result root created during conversion", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    await mkdir(f.output);
    await writeFile(path.join(f.output, "user.md"), "keep");
    const commit = vi.fn();
    await expect(snapshot.publish(f.output, commit, f.assertSource)).rejects.toMatchObject({ code: "vault_content_conflict" });
    expect(commit).not.toHaveBeenCalled();
    expect(await readFile(path.join(f.output, "user.md"), "utf8")).toBe("keep");
  });

  it.each(["already open", "opened during conversion"])("preserves a result editor %s", async (when) => {
    const f = await fixture();
    if (when === "already open") f.leaves.push(f.leaf);
    const snapshot = await f.capture();
    if (when !== "already open") f.leaves.push(f.leaf);
    const commit = vi.fn();
    await expect(snapshot.publish(f.output, commit, f.assertSource)).rejects.toMatchObject({ code: "vault_content_conflict" });
    expect(commit).not.toHaveBeenCalled();
  });

  it("rejects an editor at a flat output file while permitting unrelated editors", async () => {
    const f = await fixture();
    const target = path.join(f.parent, "output.docx");
    const snapshot = await f.capture();
    f.leaf.view.file.absolutePath = target;
    f.leaves.push(f.leaf);
    const commit = vi.fn();
    await expect(snapshot.publish(target, commit, f.assertSource)).rejects.toMatchObject({ code: "vault_content_conflict" });
    expect(commit).not.toHaveBeenCalled();
    f.leaf.view.file.absolutePath = path.join(f.parent, "other.md");
    await snapshot.publish(target, commit, f.assertSource);
    expect(commit).toHaveBeenCalledOnce();
  });

  it.each(["flat", "directory"])("keeps a %s editor opened during final preparation unpublished", async (shape) => {
    const f = await fixture();
    const snapshot = await f.capture();
    const root = shape === "flat" ? path.join(f.parent, "report.docx") : f.output;
    if (shape === "flat") f.leaf.view.file.absolutePath = root;
    const publish = vi.fn();
    const commit = async (guard?: () => void) => {
      await Promise.resolve();
      f.leaves.push(f.leaf);
      guard?.();
      publish();
    };
    await expect(snapshot.publish(root, commit, f.assertSource)).rejects.toMatchObject({ code: "vault_content_conflict" });
    expect(publish).not.toHaveBeenCalled();
    expect(f.leaf.view.editor.getValue()).toBe("unsaved");
  });

  it("stops before preparing the publication when the source has already changed", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    const changed = new Error("source changed during destination checks");
    const assertSource = () => { throw changed; };
    const commit = vi.fn(async (guard?: () => void) => guard?.());
    await expect(snapshot.publish(f.output, commit, assertSource)).rejects.toBe(changed);
    expect(commit).not.toHaveBeenCalled();
  });

  it("rechecks the captured source while permitting an unrelated late editor", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    const sourceGuard = vi.fn();
    const result = await snapshot.publish(f.output, async (guard) => {
      await Promise.resolve();
      f.leaf.view.file.absolutePath = path.join(f.parent, "another.md");
      f.leaves.push(f.leaf);
      guard?.();
      return "published";
    }, sourceGuard);
    expect(result).toBe("published");
    expect(sourceGuard).toHaveBeenCalledTimes(2);
  });

  it("rejects a replaced parent even at the same path", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    await rename(f.parent, `${f.parent}-moved`);
    await mkdir(f.parent);
    await expect(snapshot.publish(f.output, vi.fn(), f.assertSource)).rejects.toMatchObject({ code: "vault_content_conflict" });
  });

  it("rejects a root outside the selected parent", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    await expect(snapshot.publish(path.join(f.parent, "nested", "root"), vi.fn(), f.assertSource)).rejects.toMatchObject({ code: "vault_content_conflict" });
  });

  it("preserves cancellation before publication", async () => {
    const f = await fixture();
    const snapshot = await f.capture();
    f.controller.abort();
    const commit = vi.fn();
    await expect(snapshot.publish(f.output, commit, f.assertSource)).rejects.toMatchObject({ name: "AbortError" });
    expect(commit).not.toHaveBeenCalled();
  });
});
