import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { renderReleaseWorkflow } from "../scripts/vendor/obsidian-release-core.mjs";
import { releaseConfig } from "../scripts/release.mjs";

type Step = { uses?: string; run?: string; if?: string; with?: Record<string, unknown> };
type Job = { steps: Step[]; permissions: { contents: string }; "runs-on": string; needs?: string | string[]; if?: string };
type Workflow = {
  on: { push: { tags: string[] }; workflow_dispatch: { inputs: Record<string, unknown> } };
  jobs: Record<"verify" | "publish" | "post_verify", Job>;
};

const source = readFileSync(".github/workflows/release.yml", "utf8");
const { on: events, jobs } = load(source) as Workflow;
const { verify, publish, post_verify: postVerify } = jobs;
const steps = Object.values(jobs).flatMap(job => job.steps);

function releaseCommands(job: Job): string[] {
  return job.steps.flatMap(step => [...(step.run ?? "").matchAll(/^\s*node scripts\/release\.mjs ([\w-]+)/gmu)]
    .map(match => match[1]));
}

describe("generated release workflow boundary", () => {
  it("is byte-identical to release-core generation", () => {
    expect(source).toBe(renderReleaseWorkflow(releaseConfig).toString("utf8"));
  });

  it("supports tag publication and a minimal manual input surface", () => {
    expect(Object.keys(events).sort()).toEqual(["push", "workflow_dispatch"]);
    expect(events.push).toEqual({ tags: ["*.*.*"] });
    expect(Object.keys(events.workflow_dispatch.inputs).sort()).toEqual(["candidate_artifact_id", "mode"]);
    expect(events.workflow_dispatch.inputs.mode).toMatchObject({ default: "verify", options: ["verify", "publish"] });
  });

  it("builds once for verification and verifies each downloaded bundle", () => {
    const builds = steps.filter(step => step.run?.trim() === "npm run release:check");
    expect(builds).toHaveLength(1);
    expect(verify.steps).toContain(builds[0]);
    expect(builds[0].if).toBe("env.REUSE_CANDIDATE != 'true'");
    expect(releaseCommands(verify)).toEqual(expect.arrayContaining(["bundle", "verify-source", "verify-transport"]));
    for (const job of Object.values(jobs)) {
      const downloads = job.steps.filter(step => step.uses?.startsWith("actions/download-artifact@"));
      expect(downloads).toHaveLength(1);
      expect(downloads[0].with?.["digest-mismatch"]).toBe("error");
    }
  });

  it("limits writes to publication and independently verifies hosted bytes", () => {
    expect(verify.permissions.contents).toBe("read");
    expect(postVerify.permissions.contents).toBe("read");
    expect(publish.permissions.contents).toBe("write");
    for (const step of steps) {
      expect(step.run ?? "").not.toMatch(/^\s*(?:git (?:tag|push)|gh release create)\b/mu);
    }
    expect(publish.needs).toBe("verify");
    expect(publish.if).toBe("github.event_name == 'push' || (github.event_name == 'workflow_dispatch' && github.event.inputs.mode == 'publish')");
    expect(releaseCommands(publish)).toEqual([
      "verify-transport", "event-publication-boundary", "event-publication-preflight", "stage-public-assets", "publish-github-event",
    ]);
    expect(publish.steps.some(step => step.uses?.startsWith("actions/attest@"))).toBe(true);
    expect(postVerify.needs).toEqual(expect.arrayContaining(["verify", "publish"]));
    expect(releaseCommands(postVerify)).toEqual(["verify-transport", "post-verify", "reconcile-github-event"]);
  });

  it("pins the runner, action revisions and Node toolchain in every job", () => {
    const { packageManager } = JSON.parse(readFileSync("package.json", "utf8")) as { packageManager: string };
    expect(verify.steps.map(step => step.run)).toContain(`npm install --global ${packageManager} --no-audit --no-fund`);
    for (const job of Object.values(jobs)) {
      expect(job["runs-on"]).toBe("ubuntu-24.04");
      expect(job.steps.filter(step => step.uses?.startsWith("actions/setup-node@")).map(step => step.with?.["node-version-file"]))
        .toEqual([".node-version"]);
      expect(job.steps.filter(step => step.uses?.startsWith("actions/checkout@")).map(step => step.with?.["persist-credentials"]))
        .toEqual([false]);
      for (const step of job.steps) if (step.uses) expect(step.uses).toMatch(/^[^@]+@[0-9a-f]{40}$/u);
    }
  });
});
