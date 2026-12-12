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

it.each(["Progress 100%", "翻译稿 60%", "100%25", "Section%2Fpart", "Topic%23part", "Topic%20part"])(
  "preserves the literal Wiki name %s before encoding the navigation URI", async title => {
    const fragment = title.endsWith("%") ? "" : "#Done 50%";
    const target = title + fragment;
    const token = "[[" + target + "]]";
    const test = await host([token]);
    const note = await test.add("notes/" + title + ".md", Buffer.from("private"));
    test.resolve.mockReturnValue(note);
    test.request(0, token, target, "wiki_navigation");
    const result = await test.run();
    expect(test.resolve).toHaveBeenCalledWith(title, "note0/source.md");
    expect(result.items).toEqual([{
      id: "r1", href: "obsidian://open?vault=Test%20Vault&file=" + encodeURIComponent(note.path + fragment),
    }]);
    expect(test.readBinary).not.toHaveBeenCalled();
  },
);

it.each(["missing", "metadata"])("reports Wiki navigation %s without blaming an image", async issue => {
  const test = await host(["[[Note]]"]);
  test.request(0, "[[Note]]", "Note", "wiki_navigation", "wiki", issue === "missing");
  await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { linkIssue: issue } });
  expect(test.readBinary).not.toHaveBeenCalled();
});

it.each(["wiki_navigation", "image"])("rejects a changed %s resolution even when both files stay registered", async kind => {
  const navigation = kind === "wiki_navigation";
  const token = navigation ? "[[Note]]" : "![[a.png]]";
  const name = navigation ? "Note.md" : "a.png";
  const test = await host([token]);
  const first = await test.add("first/" + name);
  const second = await test.add("second/" + name);
  test.request(0, token, navigation ? "Note" : name, kind);
  test.resolve.mockReturnValue(first);
  const snapshot = await test.run();
  test.resolve.mockReturnValue(second);
  const details = navigation ? { linkIssue: "metadata" } : { imageIssue: "metadata" };
  await expect(snapshot.check(test.controller.signal)).rejects.toMatchObject({ code: "vault_input_invalid", details });
  expect(() => snapshot.assertCurrent()).toThrow();
});

describe("Core-requested frontmatter Wiki navigation", () => {
  const token = "[[Go]]";
  const header = "---\nfield: '[[Go]]'\n---\n";
  const entry = { key: "field", original: token, link: "Go" };
  const position = (end: number) => ({
    start: { line: 0, col: 0, offset: 0 }, end: { line: 2, col: 3, offset: end },
  });
  const failure = { code: "vault_input_invalid", details: { linkIssue: "metadata" } };

  it("uses only a unique property link and revalidates before publication", async () => {
    const test = await host([header]);
    const cache = test.caches.get(test.files[0])!;
    cache.frontmatterLinks = [{ ...entry }];
    cache.frontmatterPosition = position(header.length - 1);
    test.request(0, token, "Go", "wiki_navigation", "wiki", false);
    test.resolve.mockReturnValue(await test.add("Go.md"));
    const result = await test.run();
    expect(result.items).toEqual([{ id: "r1", href: "obsidian://open?vault=Test%20Vault&file=Go.md" }]);
    cache.frontmatterLinks[0].key = "moved";
    await expect(result.check(test.controller.signal)).rejects.toMatchObject(failure);
    cache.frontmatterLinks = [];
    expect(result.assertCurrent).toThrow(expect.objectContaining(failure));
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it("separates equal property and body tokens in UTF-16 across combined notes", async () => {
    const block = "\uFEFF---\r\nfield: '😀 [[Go]]'\r\n---\r\n";
    const test = await host([block + token, header + token]);
    const cache = test.caches.get(test.files[0])!;
    cache.frontmatterLinks = [entry];
    cache.frontmatterPosition = position(block.length);
    test.request(0, token, "Go", "wiki_navigation", "wiki", false);
    test.request(0, token, "Go", "wiki_navigation", "wiki", true, block.length);
    test.request(1, token, "Go", "wiki_navigation", "wiki", true, header.length);
    const first = await test.add("note0/Go.md");
    const second = await test.add("note1/Go.md");
    test.resolve.mockImplementation((_, from) => from === test.files[0].path ? first : second);
    const result = await test.run();
    expect(result.items).toEqual([first, first, second].map((file, i) => ({
      id: "r" + (i + 1), href: "obsidian://open?vault=Test%20Vault&file=" + encodeURIComponent(file.path),
    })));
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it.each(["no position", "shifted", "duplicate", "stale", "original", "overlap", "later", "body"])(
    "blocks %s metadata before resolving a property", async mode => {
      const index = Number(mode === "later");
      const test = await host(index ? ["first", header] : [header + token]);
      const cache = test.caches.get(test.files[index])!;
      cache.frontmatterLinks = [{ ...entry }];
      if (mode !== "no position") cache.frontmatterPosition = position(header.length - (mode === "shifted" ? 2 : 1));
      if (mode === "duplicate") cache.frontmatterLinks.push(entry);
      if (mode === "stale") cache.frontmatterLinks[0].link = "Old";
      if (mode === "original") cache.frontmatterLinks[0].original = "[[Go|Old]]";
      test.request(index, token, "Go", "wiki_navigation", "wiki", mode === "overlap",
        mode === "body" ? header.length : header.indexOf(token));
      test.resolve.mockReturnValue(await test.add("Go.md"));
      await expect(test.run()).rejects.toMatchObject(failure);
      expect(test.resolve).not.toHaveBeenCalled();
      expect(test.readBinary).not.toHaveBeenCalled();
    },
  );
});
