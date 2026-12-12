import { describe, expect, it } from "vitest";
import { host } from "./markdown-host-fixture";

describe("resource authorization follows analysis", () => {
  it.each(["inline", "full", "collapsed", "shortcut"])("uses only the explicit relative %s destination without cache", async syntax => {
    const token = syntax === "inline" ? "![x](assets/a%20b.png)" : "![x][ref]";
    const test = await host([token + "\n\n[ref]: assets/a%20b.png"]);
    await test.add("note0/assets/a b.png");
    test.request(0, token, "assets/a%20b.png", "image", syntax, false);
    expect((await test.run()).inputs[0].logicalPath).toBe("note0/assets/a b.png");
    expect(test.resolve).not.toHaveBeenCalled();
  });

  it.each(["../../", "/root/", "C:/", "//server/", "assets%2F", "assets/%2F", "assets/%25", "assets/%3F", "assets/%23", "assets/%00", "assets/%5C", "https://example.org/", ""])("rejects an unsafe or ambiguous uncached path %s", async prefix => {
    const target = prefix + "a.png";
    const token = "![a](" + target + ")";
    const test = await host([token]);
    await test.add("note0/a.png");
    test.request(0, token, target, "image", "inline", false);
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
    expect(test.readBinary).not.toHaveBeenCalled();
    expect(test.resolve).not.toHaveBeenCalled();
  });

  it.each([[1, 10], [0, 8], [0, 11], [2, 6]])("rejects an exact match accompanied by an overlapping [%i,%i) record", async (start, end) => {
    const test = await host(["![a][ref]\n\n[ref]: assets/a.png"]);
    await test.add("note0/assets/a.png");
    const record = test.request(0, "![a][ref]", "assets/a.png", "image", "full");
    const stale = structuredClone(record);
    stale.position.start.offset = start;
    stale.position.end.offset = end;
    stale.link = "old.png";
    test.caches.get(test.files[0])!.embeds.push(stale);
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
    expect(test.resolve).not.toHaveBeenCalled();
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it.each(["changed", "displaced", "conflict"])("rejects %s definition metadata", async mode => {
    const test = await host(["![a][ref]\n\n[ref]: assets/a.png"]);
    await test.add("note0/assets/a.png");
    const record = test.request(0, "![a][ref]", "assets/a.png", "image", "full");
    if (mode === "changed") record.link = "old.png";
    if (mode === "displaced") record.position.start.offset++;
    if (mode === "conflict") test.caches.get(test.files[0])!.embeds.push({ ...record, link: "old.png" });
    await expect(test.run()).rejects.toThrow();
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it("never reads excluded code, math, YAML or HTML when Core requests nothing", async () => {
    const test = await host(["---\nimage: ![[a.png]]\n---\n```\n![[a.png]]\n```\n$$![[a.png]]$$\n<pre>![[a.png]]</pre>"]);
    test.caches.get(test.files[0])!.embeds.push({ original: "![[a.png]]" } as never);
    expect(await test.run()).toMatchObject({ items: [], inputs: [] });
    expect(test.resolve).not.toHaveBeenCalled();
    expect(test.readBinary).not.toHaveBeenCalled();
  });
});
