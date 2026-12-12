import { describe, expect, it } from "vitest";
import { host } from "./markdown-host-fixture";

describe("verified Wiki navigation", () => {
  it.each(["", "#Section", "#^block-id"])("preserves selector %s and never reads a navigation target", async fragment => {
    const token = "[[Other" + fragment + "|Alias]]";
    const test = await host(["\\!" + token]);
    const target = await test.add("Other.md", Buffer.from("private"));
    test.resolve.mockReturnValue(target);
    test.request(0, token, "Other" + fragment, "wiki_navigation");
    expect((await test.run()).items).toEqual([{ id: "r1", href: "obsidian://open?vault=Test%20Vault&file=" + encodeURIComponent(target.path + fragment) }]);
    expect(test.resolve).toHaveBeenCalledWith("Other", "note0/source.md");
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it.each(["missing", "unresolved", "stale"])("stops on %s navigation", async mode => {
    const test = await host(["[[Other]]"]);
    if (mode !== "unresolved") await test.add("Other");
    const entry = test.request(0, "[[Other]]", "Other", "wiki_navigation", "wiki", mode !== "missing");
    if (mode === "stale") entry.link = "Other#stale";
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
    expect(test.readBinary).not.toHaveBeenCalled();
  });
});
