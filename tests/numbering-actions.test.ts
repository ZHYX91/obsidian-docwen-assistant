import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  notices: [] as string[],
  writerRun: vi.fn(),
  pick: vi.fn(),
}));

vi.mock("obsidian", () => ({ TFile: class TFile {}, Modal: class {} }));
vi.mock("../src/host/notices", () => ({ showNotice: (message: string) => state.notices.push(message) }));
vi.mock("../src/i18n", () => ({
  t: (key: string, values?: { filename?: string }) => values?.filename ? `${key}:${values.filename}` : key,
}));
vi.mock("../src/utils/suggest-modal", () => ({ pickItem: state.pick }));
vi.mock("../src/host/vault-write-transaction", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/host/vault-write-transaction")>(),
  VaultWriteTransaction: class VaultWriteTransaction {
    run = state.writerRun;
  },
}));

describe("NumberingActions", () => {
  beforeEach(() => {
    state.notices.length = 0;
    state.writerRun.mockReset();
    state.pick.mockReset();
  });

  it("rejects a numbering choice queued just before cancellation", async () => {
    const { NumberingActions } = await import("../src/actions/numbering-actions");
    const controller = new AbortController();
    const runner = {
      run: async (_request: unknown, _message: string, work: (lease: unknown) => Promise<void>) =>
        work({ signal: controller.signal, isCurrent: () => !controller.signal.aborted }),
    };
    const docwen = { numberingSchemes: vi.fn().mockResolvedValue([{ id: "scheme.one", name: "One" }]) };
    state.pick.mockImplementation(async () => {
      controller.abort();
      return { id: "scheme.one" };
    });
    await new NumberingActions({} as never, docwen as never, {} as never, runner as never)
      .add({ path: "note.md", name: "note.md" } as never);
    expect(state.pick).toHaveBeenCalledOnce();
    expect(state.writerRun).not.toHaveBeenCalled();
  });

  it.each(["renamed", "replaced"])("does not write a note %s while choosing a numbering scheme", async (change) => {
    const { NumberingActions } = await import("../src/actions/numbering-actions");
    const file = { path: "original.md", name: "original.md" };
    let entry = file;
    const app = { vault: { getFileByPath: () => entry } };
    const runner = {
      run: async (_request: unknown, _message: string, work: (lease: unknown) => Promise<void>) =>
        work({ signal: new AbortController().signal, isCurrent: () => true }),
    };
    const docwen = { numberingSchemes: vi.fn().mockResolvedValue([{ id: "scheme.one", name: "One" }]) };
    state.pick.mockImplementation(async () => {
      if (change === "renamed") file.path = "renamed.md";
      else entry = { ...file };
      return { id: "scheme.one" };
    });
    const actions = new NumberingActions(app as never, docwen as never, {} as never, runner as never);

    await expect(actions.add(file as never)).rejects.toMatchObject({ code: "vault_target_changed" });
    expect(state.writerRun).not.toHaveBeenCalled();
  });

  it("treats a successful empty scheme list as empty without a fallback", async () => {
    const { NumberingActions } = await import("../src/actions/numbering-actions");
    const runner = {
      presentCompletion: (summary: string) => state.notices.push(summary),
      presentWarnings: vi.fn(),
      run: async (_key: string, _message: string, action: (context: unknown) => Promise<void>) =>
        action({ signal: new AbortController().signal, isCurrent: () => true }),
    };
    const docwen = { numberingSchemes: vi.fn().mockResolvedValue([]) };
    const actions = new NumberingActions({} as never, docwen as never, {} as never, runner as never);

    await actions.add({ path: "note.md", name: "note.md" } as never);

    expect(state.notices).toEqual(["settingsNumberingSchemeError"]);
    expect(state.writerRun).not.toHaveBeenCalled();
  });

  it("uses isolated input/output paths and never asks Core for an in-place Vault write", async () => {
    const { NumberingActions } = await import("../src/actions/numbering-actions");
    const signal = new AbortController().signal;
    const runner = {
      presentCompletion: (summary: string) => state.notices.push(summary),
      presentWarnings: vi.fn(),
      run: async (_key: string, _message: string, action: (context: unknown) => Promise<void>) =>
        action({ signal, isCurrent: () => true }),
    };
    const docwen = { numberMarkdown: vi.fn().mockResolvedValue({ warnings: [] }) };
    const capabilities = {
      requireAction: vi.fn().mockResolvedValue({ inspection: { contentSha256: "snapshot-sha" }, admittedFormat: { binding: "original" } }),
    };
    state.writerRun.mockImplementation(async (
      _file: unknown,
      transform: (
        input: string,
        output: string,
        sha: string,
        transformSignal: AbortSignal,
      ) => Promise<void>,
      writerSignal: AbortSignal,
    ) => transform("isolated/input.md", "isolated/output.md", "snapshot-sha", writerSignal));
    const actions = new NumberingActions(
      {} as never,
      docwen as never,
      capabilities as never,
      runner as never,
    );

    await actions.remove({ path: "folder/note.md", name: "note.md" } as never);

    expect(capabilities.requireAction).toHaveBeenCalledWith(
      { path: "isolated/input.md", kind: "document", role: "source", logicalPath: "folder/note.md", mediaType: "text/markdown" },
      "number markdown",
      signal,
    );
    expect(docwen.numberMarkdown).toHaveBeenCalledWith(
      "isolated/input.md",
      "isolated/output.md",
      "remove",
      undefined,
      signal,
      "folder/note.md",
    );
    expect(state.notices).toEqual(["noticeNumberingSuccess:note.md"]);
  });
});
