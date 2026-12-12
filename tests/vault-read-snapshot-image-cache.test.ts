import { describe, expect, it } from "vitest";
import { host, png } from "./markdown-host-fixture";

describe("occurrence-based Markdown images", () => {
  it("uses exact positions after astral text, deduplicates the registered file and ignores the decoy", async () => {
    const first = "![[actual.png]]";
    const second = "![[actual.png|200]]";
    const test = await host(["😀 " + first + "\r\n" + second]);
    const actual = await test.add("assets/actual.png");
    await test.add("note0/actual.png");
    test.resolve.mockReturnValue(actual);
    test.request(0, first, "actual.png");
    test.request(0, second, "actual.png");
    const result = await test.run();
    expect(result.inputs.map(input => input.logicalPath)).toEqual(["assets/actual.png"]);
    expect(result.items).toEqual([{ id: "r1", input_id: "input.linked_resource.2" }, { id: "r2", input_id: "input.linked_resource.2" }]);
    expect(test.readBinary).toHaveBeenCalledExactlyOnceWith(actual);
    actual.stat.mtime++;
    expect(() => result.assertCurrent()).toThrow();
  });

  it.each(["missing", "stale", "wrong-target", "duplicate", "moved"])("rejects %s Wiki metadata before any image read", async mode => {
    const test = await host(["![[a.png]] ![[b.png]]"]);
    await test.add("note0/a.png");
    const target = await test.add("note0/b.png");
    test.request(0, "![[a.png]]", "a.png");
    const record = test.request(0, "![[b.png]]", "b.png", "image", "wiki", mode !== "missing");
    if (mode === "stale") record.position.start.offset--;
    if (mode === "wrong-target") record.link = "other.png";
    if (mode === "duplicate") test.caches.get(test.files[0])!.embeds.push({ ...record, link: "other.png" });
    if (mode === "moved") target.path = "note0/new.png";
    await expect(test.run()).rejects.toThrow();
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it.each(["note.md", "note.markdown"])("leaves a registered non-image embed literal (%s)", async target => {
    const test = await host(["![[note]]"]);
    test.resolve.mockReturnValue(await test.add(target, Buffer.from("private")));
    test.request(0, "![[note]]", "note", "wiki_embed");
    expect((await test.run()).items).toEqual([{ id: "r1", status: "literal" }]);
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it.each(["header", "dimensions", "extension"])("rejects an image with invalid %s", async mode => {
    const bytes = Buffer.from(png);
    if (mode === "header") bytes[0] = 0;
    if (mode === "dimensions") bytes.writeUInt32BE(0, 16);
    const name = mode === "extension" ? "bad.gif" : "bad.png";
    const token = "![[" + name + "]]";
    const test = await host([token]);
    await test.add("note0/" + name, bytes);
    test.request(0, token, name);
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
  });
});

it.each(["100%.png", "100%25.png", "100%20name.png", "100%2Fname.png", "100%GG.png"])(
  "uses the exact registered Wiki image %s", async name => {
    const token = "![[" + name + "]]";
    const test = await host([token]);
    const actual = await test.add("note0/" + name);
    test.request(0, token, name);
    expect((await test.run()).inputs[0].logicalPath).toBe(actual.path);
    expect(test.resolve).toHaveBeenCalledWith(name, "note0/source.md");
    expect(test.readBinary).toHaveBeenCalledExactlyOnceWith(actual);
  },
);

it.each([
  ["100%.png", "100%25.png"], ["a%2Fb.png", "a%2fb.png"], ["a%20b.png", "a b.png"],
])("rejects a rewritten Wiki cache for %s", async (name, altered) => {
  const token = "![[" + name + "]]";
  const test = await host([token]);
  test.request(0, token, name).link = altered;
  await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
  expect(test.resolve).not.toHaveBeenCalled();
  expect(test.readBinary).not.toHaveBeenCalled();
});

it.each([["a%2Fb.png", "a/b.png"], ["a%20b.png", "a b.png"], ["a%25.png", "a%.png"]])(
  "rejects a resolver that decodes %s into another file", async (name, decoy) => {
    const token = "![[" + name + "]]";
    const test = await host([token]);
    test.resolve.mockReturnValue(await test.add("note0/" + decoy));
    test.request(0, token, name);
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
    expect(test.readBinary).not.toHaveBeenCalled();
  },
);
