import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OperationWarning } from "../src/docwen/operation-outcome";

const state = vi.hoisted(() => ({
  notices: [] as string[],
  updateResults: vi.fn(),
  afterSnapshot: vi.fn<() => OperationWarning[]>(),
}));

vi.mock("obsidian", () => ({ TFile: class TFile {}, Modal: class {} }));
vi.mock("../src/i18n", () => ({
  t: (key: string, values?: { count?: string }) =>
    values?.count ? `${key}:${values.count}` : key,
}));
vi.mock("../src/host/notices", () => ({
  showNotice: (message: string) => state.notices.push(message),
}));
vi.mock("../src/host/vault-read-snapshot", () => ({
  VaultReadSnapshot: class VaultReadSnapshot {
    async run<T>(
      _file: unknown,
      _signal: AbortSignal,
      work: (snapshot: {
        inputs: Array<{ path: string }>;
        contentSha256: string;
        proofreadSourceDigest: () => string;
        publish: <U>(commit: () => Promise<U>) => Promise<U>;
      }) => Promise<T>,
    ): Promise<{ value: T; warnings: OperationWarning[] }> {
      return { value: await work({ inputs: [{ path: "D:\\Temp\\source.md" }], contentSha256: "a".repeat(64), proofreadSourceDigest: () => "a".repeat(64), publish: async (commit) => commit() }), warnings: state.afterSnapshot() };
    }
  },
}));
vi.mock("../src/assistant-view", () => ({
  AssistantView: class AssistantView {},
  ASSISTANT_VIEW_TYPE: "docwen-proofread-view",
}));

describe("ProofreadActions", () => {
  beforeEach(() => {
    state.notices.length = 0;
    state.updateResults.mockReset();
    state.afterSnapshot.mockReset().mockReturnValue([]);
  });

  it("runs the captured file in the activated view through the shared entry", async () => {
    const { ProofreadActions } = await import("../src/actions/proofread-actions");
    const file = { path: "Selected.md" };
    const view = { getCurrentFile: () => file };
    const open = vi.fn().mockResolvedValue(view);
    const actions = new ProofreadActions({} as never, {} as never, {} as never,
      () => ({} as never), {} as never, open);
    const run = vi.spyOn(actions, "run").mockResolvedValue();
    await actions.activateAndRun(file as never);
    expect(open).toHaveBeenCalledWith(file);
    expect(run).toHaveBeenCalledWith(file, view);
  });

  it("explains when no proofreading rule is enabled without replacing the current report", async () => {
    const { ProofreadActions } = await import("../src/actions/proofread-actions");
    const file = { name: "Source.md", path: "Notes/Source.md" };
    const runner = { run: vi.fn(), presentCompletion: vi.fn() };
    const actions = new ProofreadActions({ workspace: { getActiveFile: () => file } } as never,
      {} as never, {} as never, () => ({
        proofreadTypo: false, proofreadSymbol: false, proofreadPunct: false, proofreadSensitive: false,
      } as never), runner as never, vi.fn());
    await actions.run(file as never, { captureLifetime: () => () => true, updateResults: state.updateResults } as never);
    expect(state.notices).toEqual(["proofreadChecksDisabled"]);
    expect(runner.run).not.toHaveBeenCalled();
    expect(state.updateResults).not.toHaveBeenCalled();
  });

  it.each(["open", "during snapshot cleanup", "during Core cleanup"])(
    "keeps report identity and cleanup warnings (sidebar: %s)", async (viewState) => {
    const { ProofreadActions } = await import("../src/actions/proofread-actions");
    const signal = new AbortController().signal;
    const runner = {
      presentCompletion: (summary: string) => state.notices.push(summary),
      presentWarnings: vi.fn(),
      run: async (
        _operation: unknown,
        _failureKey: string,
        action: (context: { signal: AbortSignal; isCurrent: () => boolean }) => Promise<unknown>,
      ) => action({ signal, isCurrent: () => true }),
    };
    const app = {
      workspace: {
        getLeavesOfType: vi.fn().mockReturnValue([{ view: { updateResults: state.updateResults } }]),
      },
    };
    const capabilities = { requireAction: vi.fn().mockResolvedValue({ admittedFormat: { binding: "original" } }) };
    const issues = [{ rule_key: "spacing" }];
    let current = true;
    const warning = {
      code: viewState === "during Core cleanup" ? "task_cleanup_failed" : "input_cleanup_failed",
      phase: "cleanup",
    } as const;
    const docwen = {
      validate: vi.fn(async () => {
        if (viewState === "during Core cleanup") current = false;
        return {
          file: "source.md",
          producerVersion: "0.24.1",
          issues,
          warnings: viewState === "during Core cleanup" ? [warning] : [],
        };
      }),
    };
    const actions = new ProofreadActions(
      app as never,
      docwen as never,
      capabilities as never,
      () => ({
        proofreadTypo: true,
        proofreadSymbol: true,
        proofreadPunct: true,
        proofreadSensitive: true,
      } as never),
      runner as never,
      vi.fn(),
    );
    const file = { name: "Proofread example.md", path: "Examples/Proofread example.md" };

    if (viewState === "during snapshot cleanup") {
      state.afterSnapshot.mockImplementationOnce(() => {
        current = false;
        return [warning];
      });
    }
    const ownOperation = vi.fn(() => () => current);
    const environment = { key: "rules-and-target", coreVersion: null, coreVersionRevision: 0 };
    await actions.run(file as never, { captureLifetime: () => () => true, ownOperation, getReportEnvironment: () => environment, updateResults: state.updateResults } as never);
    expect(ownOperation).toHaveBeenCalledWith(expect.objectContaining({ signal }), file);

    expect(capabilities.requireAction).toHaveBeenCalledWith(
      expect.objectContaining({ path: "D:\\Temp\\source.md" }),
      "validate",
      signal,
    );
    expect(docwen.validate).toHaveBeenCalledWith(
      expect.objectContaining({ path: "D:\\Temp\\source.md" }),
      ["all"],
      signal,
    );
    if (viewState === "during Core cleanup") {
      expect(state.updateResults).not.toHaveBeenCalled();
    } else {
      expect(state.updateResults).toHaveBeenCalledWith(issues, file, "a".repeat(64), "0.24.1", environment);
    }
    if (viewState !== "open") {
      expect(state.notices).toEqual([]);
      expect(runner.presentWarnings).toHaveBeenCalledExactlyOnceWith([warning], "", "cancelled");
    } else {
      expect(state.notices).toEqual(["noticeProofreadSuccess:1"]);
    }
  });
});
