import { readFile, writeFile } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ MarkdownView: class MarkdownView {} }));

describe("VaultWriteTransaction", () => {
  it.each(["unchanged", "changed-on-switch", "returned-to-reading"])("numbers the displayed Reading view from a verified editor (%s)", async (change) => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "Reading.md", name: "Reading.md" };
    const displayed = "# Current note\n";
    let mode = "preview";
    let text = "# Previously cached\n";
    const editor = {
      getValue: () => text,
      offsetToPos: () => ({ line: 1, ch: 0 }),
      transaction: vi.fn((transaction: { changes: Array<{ text: string }> }) => { text = transaction.changes[0].text; }),
    };
    const view = { file, editor, getMode: () => mode, getViewData: () => displayed, requestSave: vi.fn() };
    const previousState = { type: "markdown", state: { file: file.path, mode, source: false }, pinned: true };
    const leaf = {
      view, getViewState: () => previousState,
      setViewState: vi.fn(async (next: typeof previousState) => {
        mode = next.state.mode;
        text = change === "changed-on-switch" ? "# Different note content\n" : displayed;
      }),
    };
    const app = { workspace: { getLeavesOfType: () => [leaf] }, vault: { getFileByPath: () => file } };
    const transform = vi.fn(async (input: string, output: string) => {
      expect(await readFile(input, "utf8")).toBe(displayed);
      await writeFile(output, "# 1. Current note\n");
      if (change === "returned-to-reading") mode = "preview";
    });
    const operation = new VaultWriteTransaction(app as never).run(file as never, transform, new AbortController().signal);
    if (change === "unchanged") {
      await operation;
      expect(text).toBe("# 1. Current note\n");
      expect(editor.transaction).toHaveBeenCalledOnce();
      expect(view.requestSave).toHaveBeenCalledOnce();
    } else {
      await expect(operation).rejects.toMatchObject({ code: change === "changed-on-switch" ? "vault_content_conflict" : "vault_target_changed" });
      expect(editor.transaction).not.toHaveBeenCalled();
      expect(view.requestSave).not.toHaveBeenCalled();
      if (change === "changed-on-switch") expect(transform).not.toHaveBeenCalled();
    }
    expect(leaf.setViewState).toHaveBeenCalledWith({ ...previousState, state: { ...previousState.state, mode: "source" } });
  });

  it("preserves a confirmed editor commit but does not save a rebound view", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md" };
    let value = "# Heading\n";
    const view = { file, getMode: () => "source", requestSave: vi.fn() };
    const editor = {
      getValue: () => value,
      offsetToPos: () => ({ line: 1, ch: 0 }),
      transaction: vi.fn((transaction: { changes: Array<{ text: string }> }) => {
        value = transaction.changes[0].text;
        view.file = { path: "note.md" };
      }),
    };
    Object.assign(view, { editor });
    const leaf = { view };
    const app = {
      workspace: { getLeavesOfType: () => [leaf] },
      vault: { getFileByPath: () => file },
    };
    const warnings = await new VaultWriteTransaction(app as never).run(
      file as never,
      async (_input, output) => writeFile(output, "# 1. Heading\n", "utf8"),
      new AbortController().signal,
    );
    expect(value).toBe("# 1. Heading\n");
    expect(editor.transaction).toHaveBeenCalledOnce();
    expect(view.requestSave).not.toHaveBeenCalled();
    expect(warnings).toMatchObject([{ code: "post_publish_failed" }]);
  });

  it.each(["replacement", "missing", "rename", "view-rebound"] as const)(
    "rejects an open editor whose original file identity changes: %s",
    async (change) => {
      const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
      const file = { path: "note.md", name: "note.md" };
      const replacement = { path: "note.md", name: "note.md" };
      let registeredFile: typeof file | null = file;
      let value = "# Heading\n";
      const editor = {
        getValue: vi.fn(() => value),
        offsetToPos: vi.fn(() => ({ line: 1, ch: 0 })),
        transaction: vi.fn((transaction: { changes: Array<{ text: string }> }) => {
          value = transaction.changes[0].text;
        }),
      };
      const view = { file, editor, getMode: () => "source", requestSave: vi.fn() };
      const leaf = { view };
      const app = {
        workspace: { getLeavesOfType: vi.fn(() => [leaf]) },
        vault: { getFileByPath: vi.fn(() => registeredFile) },
      };

      await expect(new VaultWriteTransaction(app as never).run(
        file as never,
        async (_inputPath, outputPath) => {
          await writeFile(outputPath, "# 1. Heading\n", "utf8");
          if (change === "replacement") {
            registeredFile = replacement;
            view.file = replacement;
          } else if (change === "missing") registeredFile = null;
          else if (change === "rename") file.path = "renamed.md";
          else view.file = replacement;
        },
        new AbortController().signal,
      )).rejects.toMatchObject({ code: "vault_target_changed" });

      expect(value).toBe("# Heading\n");
      expect(editor.transaction).not.toHaveBeenCalled();
      expect(view.requestSave).not.toHaveBeenCalled();
    },
  );

  it("rejects a stale open-file object before reading or transforming the editor", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    const replacement = { ...file };
    const editor = { getValue: vi.fn(() => "# Heading\n") };
    const app = {
      workspace: { getLeavesOfType: vi.fn(() => [{ view: { file: replacement, editor, getMode: () => "source" } }]) },
      vault: { getFileByPath: vi.fn(() => replacement) },
    };
    const transform = vi.fn();
    await expect(new VaultWriteTransaction(app as never).run(
      file as never, transform, new AbortController().signal,
    )).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(editor.getValue).not.toHaveBeenCalled();
    expect(transform).not.toHaveBeenCalled();
  });

  it("runs DocWen on isolated files and commits one editor transaction", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    let value = "# Heading\n";
    const editor = {
      getValue: vi.fn(() => value),
      offsetToPos: vi.fn(() => ({ line: 1, ch: 0 })),
      transaction: vi.fn((transaction: { changes: Array<{ text: string }> }) => {
        value = transaction.changes[0].text;
      }),
    };
    const file = { path: "note.md", name: "note.md" };
    const view = { file, editor, getMode: () => "source", requestSave: vi.fn() };
    const leaf = { view };
    const app = {
      workspace: { getLeavesOfType: vi.fn(() => [leaf]) },
      vault: { read: vi.fn(), process: vi.fn(), getFileByPath: vi.fn(() => file) },
    };
    const owner = new VaultWriteTransaction(app as never);

    await owner.run(file as never, async (inputPath, outputPath, _hash, _signal) => {
      expect(inputPath).not.toContain("note.md");
      await writeFile(outputPath, "# 1. Heading\n", "utf8");
    }, new AbortController().signal);

    expect(editor.transaction).toHaveBeenCalledOnce();
    expect(view.requestSave).toHaveBeenCalledOnce();
    expect(value).toBe("# 1. Heading\n");
    expect(app.vault.process).not.toHaveBeenCalled();
  });

  it("refuses to overwrite an editor that changed while DocWen was running", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    let value = "# Heading\n";
    const editor = {
      getValue: vi.fn(() => value),
      offsetToPos: vi.fn(() => ({ line: 1, ch: 0 })),
      transaction: vi.fn(),
    };
    const file = { path: "note.md", name: "note.md" };
    const view = { file, editor, getMode: () => "source", requestSave: vi.fn() };
    const leaf = { view };
    const app = {
      workspace: { getLeavesOfType: vi.fn(() => [leaf]) },
      vault: { read: vi.fn(), process: vi.fn(), getFileByPath: vi.fn(() => file) },
    };

    const pending = new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => {
        await writeFile(outputPath, "# 1. Heading\n", "utf8");
        value = "# User edit\n";
      },
      new AbortController().signal,
    );

    await expect(pending).rejects.toMatchObject({ code: "vault_content_conflict" });
    expect(editor.transaction).not.toHaveBeenCalled();
    expect(view.requestSave).not.toHaveBeenCalled();
  });

  it("refuses to commit when the matched Markdown leaf identity changes", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    let value = "# Heading\n";
    const editor = {
      getValue: vi.fn(() => value),
      offsetToPos: vi.fn(() => ({ line: 1, ch: 0 })),
      transaction: vi.fn(),
    };
    const file = { path: "note.md", name: "note.md" };
    const view = { file, editor, getMode: () => "source", requestSave: vi.fn() };
    const originalLeaf = { id: "original" };
    let leaves = [{ ...originalLeaf, view }];
    const app = {
      workspace: {
        getLeavesOfType: vi.fn(() => leaves),
      },
      vault: { read: vi.fn(), process: vi.fn(), getFileByPath: vi.fn(() => file) },
    };

    const pending = new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => {
        await writeFile(outputPath, "# 1. Heading\n", "utf8");
        leaves = [{ id: "replacement", view }];
      },
      new AbortController().signal,
    );

    await expect(pending).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(editor.transaction).not.toHaveBeenCalled();
    expect(view.requestSave).not.toHaveBeenCalled();
  });

  it("uses Vault.process with a snapshot check for inactive files", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    const vault = {
      readBinary: vi.fn().mockResolvedValue(new TextEncoder().encode("# Heading\n").buffer),
      process: vi.fn(async (_file, update: (value: string) => string) => update("# Heading\n")),
      getFileByPath: vi.fn(() => file),
    };
    const app = {
      workspace: { getLeavesOfType: vi.fn(() => []) },
      vault,
    };

    await new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => writeFile(outputPath, "# 1. Heading\n", "utf8"),
      new AbortController().signal,
    );

    expect(vault.process).toHaveBeenCalledOnce();
  });

  it("fails closed when the source is open in multiple Markdown editors", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    const createLeaf = () => ({
      view: {
        file,
        editor: { getValue: vi.fn(() => "# Heading\n") },
        requestSave: vi.fn(),
      },
    });
    const vault = { read: vi.fn(), process: vi.fn(), getFileByPath: vi.fn(() => file) };
    const app = {
      workspace: { getLeavesOfType: vi.fn(() => [createLeaf(), createLeaf()]) },
      vault,
    };

    await expect(new VaultWriteTransaction(app as never).run(
      file as never,
      async () => undefined,
      new AbortController().signal,
    )).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(vault.read).not.toHaveBeenCalled();
    expect(vault.process).not.toHaveBeenCalled();
  });

  it("rejects a same-content TFile replacement before Vault.process", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    const replacement = { path: "note.md", name: "note.md" };
    let registeredFile = file;
    const vault = {
      readBinary: vi.fn().mockResolvedValue(new TextEncoder().encode("# Heading\n").buffer),
      process: vi.fn(),
      getFileByPath: vi.fn(() => registeredFile),
    };
    const app = { workspace: { getLeavesOfType: vi.fn(() => []) }, vault };

    const operation = new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => {
        await writeFile(outputPath, "# 1. Heading\n", "utf8");
        registeredFile = replacement;
      },
      new AbortController().signal,
    );

    await expect(operation).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(vault.process).not.toHaveBeenCalled();
  });

  it("rejects a TFile whose fixed original path changes", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    const vault = {
      readBinary: vi.fn().mockResolvedValue(new TextEncoder().encode("# Heading\n").buffer),
      process: vi.fn(),
      getFileByPath: vi.fn((candidate: string) => candidate === "note.md" ? file : null),
    };
    const app = { workspace: { getLeavesOfType: vi.fn(() => []) }, vault };

    const operation = new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => {
        await writeFile(outputPath, "# 1. Heading\n", "utf8");
        file.path = "renamed.md";
      },
      new AbortController().signal,
    );

    await expect(operation).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(vault.process).not.toHaveBeenCalled();
  });

  it("revalidates open-editor state inside the Vault.process callback", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    let leaves: unknown[] = [];
    const editor = { getValue: vi.fn(() => "# Heading\n") };
    const vault = {
      readBinary: vi.fn().mockResolvedValue(new TextEncoder().encode("# Heading\n").buffer),
      process: vi.fn(async (_file, update: (value: string) => string) => {
        leaves = [{ view: { file, editor, getMode: () => "source", requestSave: vi.fn() } }];
        return update("# Heading\n");
      }),
      getFileByPath: vi.fn(() => file),
    };
    const app = { workspace: { getLeavesOfType: vi.fn(() => leaves) }, vault };

    const operation = new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => writeFile(outputPath, "# 1. Heading\n", "utf8"),
      new AbortController().signal,
    );

    await expect(operation).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(vault.process).toHaveBeenCalledOnce();
  });

  it("reports a post-publication identity change as a warning without retrying", async () => {
    const { VaultWriteTransaction } = await import("../src/host/vault-write-transaction");
    const file = { path: "note.md", name: "note.md" };
    const replacement = { path: "note.md", name: "note.md" };
    let registeredFile = file;
    const vault = {
      readBinary: vi.fn().mockResolvedValue(new TextEncoder().encode("# Heading\n").buffer),
      process: vi.fn(async (_file, update: (value: string) => string) => {
        const published = update("# Heading\n");
        registeredFile = replacement;
        return published;
      }),
      getFileByPath: vi.fn(() => registeredFile),
    };
    const app = { workspace: { getLeavesOfType: vi.fn(() => []) }, vault };

    const operation = new VaultWriteTransaction(app as never).run(
      file as never,
      async (_inputPath, outputPath) => writeFile(outputPath, "# 1. Heading\n", "utf8"),
      new AbortController().signal,
    );

    await expect(operation).resolves.toEqual([
      { code: "post_publish_failed", phase: "post_publish", detailCode: "vault_target_changed" },
    ]);
    expect(vault.process).toHaveBeenCalledOnce();
  });
});
