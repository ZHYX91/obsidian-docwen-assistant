import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as integrity from "../src/docwen/output-integrity";
import type { ValidatedArtifactBundle } from "../src/docwen/machine-client";
import { atomicCommitDirectory, captureOutputDirectory, preflightOutputDirectory } from "../src/docwen/output-directory";
import { LocalCliError } from "../src/docwen/errors";
import { DocWenClient } from "../src/docwen/client";
import { getFailureWarnings } from "../src/docwen/operation-outcome";
import * as publication from "../src/docwen/publish-path";
import { VaultReadSnapshot } from "../src/host/vault-read-snapshot";

vi.mock("obsidian", () => ({ MarkdownView: class MarkdownView {}, TFile: class TFile {} }));

const roots: string[] = [];

describe("output filesystem preflight", () => {
  it("checks real publication and collision refusal without leaving probe entries", async () => {
    const f = await fixture();
    await writeFile(path.join(f.output, "keep.txt"), "original");
    await preflightOutputDirectory(await captureOutputDirectory(f.output));
    expect(await readdir(f.output)).toEqual(["keep.txt"]);
    expect(await readFile(path.join(f.output, "keep.txt"), "utf8")).toBe("original");
  });

  it("rejects unsupported storage before starting the Machine task", async () => {
    const f = await fixture();
    vi.spyOn(publication, "publishDirectoryNoReplace").mockRejectedValue(new LocalCliError(
      "cli_output_filesystem_unsupported", "Choose another folder", { systemCode: "EINVAL" },
    ));
    const runTask = vi.fn();
    await expect(new DocWenClient({ runTask } as never).convert({
      inputs: [], target: "docx", outputDirectory: f.output,
    })).rejects.toMatchObject({ code: "cli_output_filesystem_unsupported" });
    expect(runTask).not.toHaveBeenCalled();
    expect(await readdir(f.output)).toEqual([]);
  });

  it("rejects a publisher that replaces an existing target", async () => {
    const f = await fixture();
    vi.spyOn(publication, "publishDirectoryNoReplace").mockImplementation(async (source, target) => {
      await rm(target, { recursive: true, force: true });
      await rename(source, target);
    });
    await expect(preflightOutputDirectory(await captureOutputDirectory(f.output)))
      .rejects.toMatchObject({ code: "cli_output_filesystem_unsupported" });
    expect(await readdir(f.output)).toEqual([]);
  });

  it("reports inaccessible storage with an actionable category", async () => {
    const f = await fixture();
    vi.spyOn(publication, "publishDirectoryNoReplace").mockRejectedValue(new LocalCliError(
      "cli_commit_failed", "Publication failed", { systemCode: "EACCES" },
    ));
    await expect(preflightOutputDirectory(await captureOutputDirectory(f.output)))
      .rejects.toMatchObject({ code: "cli_output_preflight_failed", details: { systemCode: "EACCES" } });
    expect(await readdir(f.output)).toEqual([]);
  });

  it("preserves foreign data in a probe and reports that cleanup is incomplete", async () => {
    const f = await fixture();
    const publish = publication.publishDirectoryNoReplace;
    let foreignFile = "";
    vi.spyOn(publication, "publishDirectoryNoReplace").mockImplementation(async (source, target) => {
      await publish(source, target);
      foreignFile = path.join(target, "notes.txt");
      await writeFile(foreignFile, "probe neighbor");
    });

    const check = preflightOutputDirectory(f.parent);
    await expect(check).rejects.toMatchObject({ code: "cli_output_preflight_failed" });
    expect(getFailureWarnings(await check.catch(error => error))).toContainEqual(
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "cli_integrity_error" },
    );
    expect(await readFile(foreignFile, "utf8")).toBe("probe neighbor");
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "docwen-assistant-directory-")));
  roots.push(root);
  const source = path.join(root, "staging");
  const output = path.join(root, "output");
  await mkdir(source);
  await mkdir(output);
  const node = "通知_20260907_180000_fromDocx";
  const child = "通知_附件_20260907_180000_fromDocx";
  const bundle: ValidatedArtifactBundle = {
    schema: "docwen.artifact_bundle.v3", layout_schema: "docwen.document_node.v1", bundle_id: "bundle.directory", task_id: "task.directory",
    producer: { name: "DocWen", product_version: "0.10.0", machine_protocol: "docwen.machine.v2" },
    artifacts: [], entries: [{ artifact_id: "main", preferred: true, role: "primary", ordinal: 0 }],
    relations: [
      { type: "attachment_of", source_artifact_id: "attachment", target_artifact_id: "main", role: "attachment", ordinal: 0 },
      { type: "resource_of", source_artifact_id: "image", target_artifact_id: "main", role: "image", ordinal: 0 },
    ],
  };
  const files = [
    { id: "attachment", name: `${child}/${child}.md`, type: "text/markdown", kind: "document" as const, text: "![image](../seal.png)" },
    { id: "main", name: `${node}.md`, type: "text/markdown", kind: "document" as const, text: `[附件](${child}/${child}.md)` },
    { id: "image", name: "seal.png", type: "image/png", kind: "resource" as const, text: "png" },
  ];
  for (const file of files) {
    const absolutePath = path.join(source, file.id);
    const bytes = Buffer.from(file.text);
    await writeFile(absolutePath, bytes);
    bundle.artifacts.push({
      artifact_id: file.id, kind: file.kind, locator: file.id, logical_path: `${node}/${file.name}`,
      suggested_name: path.basename(file.name), media_type: file.type, size_bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), absolutePath,
    });
  }
  return { root, output, source, bundle, node, child, parent: await captureOutputDirectory(output) };
}

describe("conversion directory publication", () => {
  it("checks portable directory segments before preparing the result", async () => {
    const f = await fixture();
    const invalid = { ...f.bundle, artifacts: f.bundle.artifacts.map(artifact => ({
      ...artifact, logical_path: artifact.logical_path.replace(f.node + "/", "LPT³.notes/"),
    })) };
    await expect(atomicCommitDirectory(invalid, f.parent)).rejects.toMatchObject({ code: "cli_integrity_error" });
    expect(await readdir(f.output)).toEqual([]);
  });

  it.each(["rename", "delete", "replace"])("rejects a source %s after the host guard while acquiring the output lock", async (change) => {
    const f = await fixture();
    const file = { path: "source.md", extension: "md" };
    let currentFile: typeof file | null = file;
    let publicationStarted = false;
    const app = {
      workspace: { getLeavesOfType: () => [] },
      vault: {
        getFileByPath: () => currentFile,
        readBinary: async () => new TextEncoder().encode("# source\n").buffer,
      },
    };
    const checkParent = f.parent.assertCurrent.bind(f.parent);
    vi.spyOn(f.parent, "assertCurrent").mockImplementation(async () => {
      await checkParent();
      if (!publicationStarted) return;
      if (change === "rename") file.path = "moved.md";
      else currentFile = change === "delete" ? null : { ...file };
    });
    await expect(new VaultReadSnapshot(app as never).run(file as never, new AbortController().signal, async (snapshot) =>
      atomicCommitDirectory(f.bundle, f.parent, undefined, async (_target, commit) => snapshot.publish(async (assertIdentity) => {
        publicationStarted = true;
        return commit(assertIdentity);
      })),
    )).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(await readdir(f.output)).toEqual([]);
  });

  it("publishes nested links and resources without a node manifest and chooses the preferred output explicitly", async () => {
    const f = await fixture();
    const result = await atomicCommitDirectory(f.bundle, f.parent);
    expect(result.output).toBe(path.join(f.output, f.node, `${f.node}.md`));
    expect(result.outputs).toEqual([result.output, path.join(f.output, f.node, f.child, `${f.child}.md`)]);
    expect(await readFile(result.output, "utf8")).toBe(`[附件](${f.child}/${f.child}.md)`);
    expect(await readFile(path.join(f.output, f.node, "seal.png"), "utf8")).toBe("png");
    expect(await readdir(f.output)).toEqual([f.node]);
    expect(await readdir(path.join(f.output, f.node))).not.toContain("docwen-node.json");
  });

  it.each(["file", "directory"])("preserves a pre-existing %s with the chosen root name", async (kind) => {
    const f = await fixture();
    const target = path.join(f.output, f.node);
    if (kind === "file") await writeFile(target, "user");
    else await mkdir(target);
    await expect(atomicCommitDirectory(f.bundle, f.parent)).rejects.toMatchObject({ code: "cli_commit_failed" });
    expect(await readdir(f.output)).toEqual([f.node]);
    if (kind === "file") expect(await readFile(target, "utf8")).toBe("user");
  });

  it("preserves a root created while the host checks publication", async () => {
    const f = await fixture();
    await expect(atomicCommitDirectory(f.bundle, f.parent, undefined, async (target, commit) => {
      await mkdir(target);
      await writeFile(path.join(target, "user.txt"), "keep");
      return commit();
    })).rejects.toMatchObject({ code: "cli_commit_failed" });
    expect(await readFile(path.join(f.output, f.node, "user.txt"), "utf8")).toBe("keep");
    expect(await readdir(f.output)).toEqual([f.node]);
  });

  it.each(["empty", "non-empty"] as const)(
    "atomically refuses an external %s target created after the final collision check",
    async (kind) => {
      const f = await fixture();
      const target = path.join(f.output, f.node);
      const publish = publication.publishDirectoryNoReplace;
      let writerIdentity: { dev: bigint; ino: bigint } | null = null;
      vi.spyOn(publication, "publishDirectoryNoReplace").mockImplementation(async (source, destination) => {
        await mkdir(destination);
        if (kind === "non-empty") await writeFile(path.join(destination, "user.txt"), "keep");
        const identity = await lstat(destination, { bigint: true });
        writerIdentity = { dev: identity.dev, ino: identity.ino };
        await publish(source, destination);
      });

      await expect(atomicCommitDirectory(f.bundle, f.parent)).rejects.toMatchObject({ code: "cli_commit_failed" });
      const current = await lstat(target, { bigint: true });
      expect({ dev: current.dev, ino: current.ino }).toEqual(writerIdentity);
      if (kind === "non-empty") expect(await readFile(path.join(target, "user.txt"), "utf8")).toBe("keep");
      else expect(await readdir(target)).toEqual([]);
      expect(await readdir(f.output)).toEqual([f.node]);
    },
  );

  it("cancels after preparation without publishing a partial directory", async () => {
    const f = await fixture();
    const controller = new AbortController();
    await expect(atomicCommitDirectory(f.bundle, f.parent, controller.signal, async (_target, commit) => {
      controller.abort();
      return commit();
    })).rejects.toMatchObject({ code: "cli_cancelled" });
    expect(await readdir(f.output)).toEqual([]);
  });

  it("rejects and preserves a prepared file overwritten in place while the host checks the source", async () => {
    const f = await fixture();
    let changedFile = "";
    let inode: bigint | undefined;
    const changedBytes = "x".repeat(f.bundle.artifacts.find(artifact => artifact.artifact_id === "main")!.size_bytes);
    const conversion = atomicCommitDirectory(f.bundle, f.parent, undefined, async (_target, commit) => {
      const temporary = (await readdir(f.output)).find((name) => name.startsWith(".docwen-output-"))!;
      changedFile = path.join(f.output, temporary, `${f.node}.md`);
      inode = (await lstat(changedFile, { bigint: true })).ino;
      await writeFile(changedFile, changedBytes);
      return commit();
    });
    await expect(conversion).rejects.toMatchObject({ code: "cli_integrity_error" });
    expect(getFailureWarnings(await conversion.catch(error => error))).toContainEqual(
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "cli_integrity_error" },
    );
    expect((await lstat(changedFile, { bigint: true })).ino).toBe(inode);
    expect(await readFile(changedFile, "utf8")).toBe(changedBytes);
    expect(await readdir(path.dirname(changedFile))).toEqual([`${f.node}.md`]);
    expect(await readFile(path.join(f.source, "main"), "utf8")).toBe(`[附件](${f.child}/${f.child}.md)`);
    await expect(lstat(path.join(f.output, f.node))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves a copied file whose contents cannot be verified before entering the host guard", async () => {
    const f = await fixture();
    const originalVerify = integrity.verifyArtifactIdentity;
    let changedFile = "";
    vi.spyOn(integrity, "verifyArtifactIdentity").mockImplementation(async (...args) => {
      if (!args[2]) {
        changedFile = args[1];
        await writeFile(changedFile, "unverified data");
      }
      return originalVerify(...args);
    });

    const conversion = atomicCommitDirectory(f.bundle, f.parent);
    await expect(conversion).rejects.toMatchObject({ code: "cli_integrity_error" });
    expect(getFailureWarnings(await conversion.catch(error => error))).toContainEqual(
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "cli_integrity_error" },
    );
    expect(await readFile(changedFile, "utf8")).toBe("unverified data");
    await expect(lstat(path.join(f.output, f.node))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a foreign nested entry added just before the real filesystem rename", async () => {
    const f = await fixture();
    const publish = publication.publishDirectoryNoReplace;
    let foreignFile = "";
    vi.spyOn(publication, "publishDirectoryNoReplace").mockImplementation(async (source, target, guard) => {
      foreignFile = path.join(source, f.child, "notes.txt");
      await writeFile(foreignFile, "foreign data");
      await publish(source, target, guard);
    });

    const conversion = atomicCommitDirectory(f.bundle, f.parent);
    await expect(conversion).rejects.toMatchObject({ code: "cli_integrity_error" });
    expect(getFailureWarnings(await conversion.catch(error => error))).toContainEqual(
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "cli_integrity_error" },
    );
    expect(await readdir(path.dirname(foreignFile))).toEqual(["notes.txt"]);
    expect(await readFile(foreignFile, "utf8")).toBe("foreign data");
    await expect(lstat(path.join(f.output, f.node))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves a substituted nested link and the directory it points to", async () => {
    const f = await fixture();
    const outside = path.join(f.root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, `${f.child}.md`), "foreign data");
    let link = "";
    const conversion = atomicCommitDirectory(f.bundle, f.parent, undefined, async (_target, commit) => {
      const temporary = (await readdir(f.output)).find((name) => name.startsWith(".docwen-output-"))!;
      link = path.join(f.output, temporary, f.child);
      await rename(link, path.join(f.root, "moved"));
      await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
      return commit();
    });

    await expect(conversion).rejects.toMatchObject({ code: "cli_integrity_error" });
    expect(getFailureWarnings(await conversion.catch(error => error))).toContainEqual(
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "cli_integrity_error" },
    );
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readFile(path.join(outside, `${f.child}.md`), "utf8")).toBe("foreign data");
    await expect(lstat(path.join(f.output, f.node))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps a changed lock and returns a warning after a successful publication", async () => {
    const f = await fixture();
    const publish = publication.publishDirectoryNoReplace;
    let lock = "";
    vi.spyOn(publication, "publishDirectoryNoReplace").mockImplementation(async (source, target, guard) => {
      await publish(source, target, guard);
      const name = (await readdir(f.output)).find(entry => entry.endsWith(".lock"))!;
      lock = path.join(f.output, name);
      await writeFile(lock, "foreign data");
    });

    const result = await atomicCommitDirectory(f.bundle, f.parent);
    expect(result.warnings).toContainEqual(
      { code: "output_cleanup_failed", phase: "cleanup", detailCode: "cli_integrity_error" },
    );
    expect(await readFile(lock, "utf8")).toBe("foreign data");
    expect(await readFile(result.output, "utf8")).toBe(`[附件](${f.child}/${f.child}.md)`);
  });

  it("checks the live source after all prepared-byte validation finishes", async () => {
    const f = await fixture();
    const originalVerify = integrity.verifyArtifactIdentity;
    let sourceChanged = false;
    let preparedChecks = 0;
    vi.spyOn(integrity, "verifyArtifactIdentity").mockImplementation(async (...args) => {
      const result = await originalVerify(...args);
      if (!args[2] && ++preparedChecks === f.bundle.artifacts.length * 2) sourceChanged = true;
      return result;
    });
    await expect(atomicCommitDirectory(f.bundle, f.parent, undefined, async (_target, commit) => {
      if (sourceChanged) throw new Error("source changed");
      return commit();
    })).rejects.toThrow("source changed");
    expect(await readdir(f.output)).toEqual([]);
  });

  it("does not reinterpret a late cancellation as unpublished output", async () => {
    const f = await fixture();
    const controller = new AbortController();
    const result = await atomicCommitDirectory(f.bundle, f.parent, controller.signal, async (_target, commit) => {
      const outcome = await commit();
      controller.abort();
      return outcome;
    });
    expect(await readFile(result.output, "utf8")).toContain("附件");
  });

  it("permits unrelated parent contents but rejects parent replacement", async () => {
    const f = await fixture();
    await writeFile(path.join(f.output, "unrelated.md"), "user");
    await expect(f.parent.assertCurrent()).resolves.toBeUndefined();
    await rename(f.output, `${f.output}-moved`);
    await mkdir(f.output);
    await expect(atomicCommitDirectory(f.bundle, f.parent)).rejects.toMatchObject({ code: "cli_commit_failed" });
    expect(await readdir(f.output)).toEqual([]);
  });

  it.each(["../escape.md", "other/else.md", "root/CON.md"])("rejects an invalid logical output %s", async (logical) => {
    const f = await fixture();
    f.bundle.artifacts[0]!.logical_path = logical;
    await expect(atomicCommitDirectory(f.bundle, f.parent)).rejects.toMatchObject({ code: "cli_integrity_error" });
    expect(await readdir(f.output)).toEqual([]);
  });
});
