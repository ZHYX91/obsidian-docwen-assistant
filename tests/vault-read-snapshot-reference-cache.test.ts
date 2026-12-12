import { describe, expect, it } from "vitest";
import { host } from "./markdown-host-fixture";

const marks = { full: "![a][ref]", collapsed: "![ref][]", shortcut: "![ref]" };

describe("resource authorization follows analysis", () => {
  it.each(["inline", "full", "collapsed", "shortcut"] as const)("uses only the explicit relative %s destination without cache", async syntax => {
    const token = syntax === "inline" ? "![x](assets/a%20b.png)" : marks[syntax];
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

  it("allows one matching definition to supply multiple occurrences and reads one image", async () => {
    const target = "assets/a.png";
    const line = "[ref]: " + target;
    const source = "![a][ref] ![ref][] ![ref]\n\n" + line;
    const test = await host([source]);
    await test.add("note0/" + target);
    const cache = test.caches.get(test.files[0])!;
    cache.referenceLinks = [{ id: "ref", link: target, position: {
      start: { offset: source.indexOf(line), line: 2, col: 0 }, end: { offset: source.length, line: 2, col: line.length },
    } }];
    for (const [syntax, token] of Object.entries(marks)) {
      test.request(0, token, target, "image", syntax, false, source.lastIndexOf(token));
    }
    const result = await test.run();
    expect(result.items).toHaveLength(3);
    expect(result.inputs).toHaveLength(1);
    expect(test.readBinary).toHaveBeenCalledTimes(1);
  });

  it.each(["removed", "changed", "replaced", "shifted", "overlap", "redirected"])(
    "rechecks a %s definition immediately before the second image read", async mode => {
      const line = "[ref]: b.png";
      const source = "![[a.png]] ![x][ref]\n\n" + line;
      const test = await host([source]);
      const first = await test.add("note0/a.png");
      await test.add("note0/b.png");
      const other = await test.add("other/b.png");
      test.request(0, "![[a.png]]", "a.png");
      test.request(0, "![x][ref]", "b.png", "image", "full");
      const cache = test.caches.get(test.files[0])!;
      const entry = { id: "ref", link: "b.png", position: {
        start: { offset: source.indexOf(line), line: 2, col: 0 }, end: { offset: source.length, line: 2, col: line.length },
      } };
      cache.referenceLinks = [entry];
      const read = test.readBinary.getMockImplementation()!;
      test.readBinary.mockImplementationOnce(async file => {
        if (mode === "removed") cache.referenceLinks = [];
        if (mode === "changed") entry.link = "old.png";
        if (mode === "replaced") cache.referenceLinks![0] = { ...entry, id: "other" };
        if (mode === "shifted") entry.position.start.offset++;
        if (mode === "overlap") cache.referenceLinks!.push({ ...entry, id: "old", link: "old.png" });
        if (mode === "redirected") test.resolve.mockImplementation(name => name === "b.png" ? other : first);
        return read(file);
      });
      await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { imageIssue: "metadata" } });
      expect(test.readBinary.mock.calls).toEqual([[first]]);
    },
  );

  it.each(["replace row", "replace array", "edit position", "duplicate id", "partial overlap"])(
    "stops before the next image after a previously unrelated definition changes (%s)", async mode => {
      const source = "![[a.png]] ![x][ref]\n\n[ref]: b.png\n[other]: c.png";
      const test = await host([source]);
      const first = await test.add("note0/a.png");
      await test.add("note0/b.png");
      test.request(0, "![[a.png]]", "a.png");
      test.request(0, "![x][ref]", "b.png", "image", "full");
      const cache = test.caches.get(test.files[0])!;
      const row = (id: string, link: string, line: number) => {
        const label = "[" + id + "]: " + link;
        const offset = source.indexOf(label);
        return { id, link, position: {
          start: { offset, line, col: 0 }, end: { offset: offset + label.length, line, col: label.length },
        } };
      };
      const current = row("ref", "b.png", 2);
      const unrelated = row("other", "c.png", 3);
      const records = [current, unrelated];
      cache.referenceLinks = records;
      const read = test.readBinary.getMockImplementation()!;
      test.readBinary.mockImplementationOnce(async file => {
        const conflict = { ...unrelated, position: structuredClone(current.position) };
        if (mode === "replace row") records[1] = conflict;
        if (mode === "replace array") cache.referenceLinks = [current, conflict];
        if (mode === "edit position") {
          unrelated.position.start.offset = current.position.start.offset;
          unrelated.position.end.offset = current.position.end.offset;
        }
        if (mode === "duplicate id") unrelated.id = "REF";
        if (mode === "partial overlap") unrelated.position.start.offset = current.position.end.offset - 1;
        return read(file);
      });
      await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { imageIssue: "metadata" } });
      expect(test.readBinary.mock.calls).toEqual([[first]]);
    },
  );

  it("rejects an unrelated embed moving over the next image between reads", async () => {
    const test = await host(["![[a.png]] ![[b.png]] ![[c.png]]"]);
    const first = await test.add("note0/a.png");
    await test.add("note0/b.png");
    await test.add("note0/c.png");
    test.request(0, "![[a.png]]", "a.png");
    const second = test.request(0, "![[b.png]]", "b.png");
    const third = test.request(0, "![[c.png]]", "c.png");
    const read = test.readBinary.getMockImplementation()!;
    test.readBinary.mockImplementationOnce(async file => {
      third.position = structuredClone(second.position);
      return read(file);
    });
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { imageIssue: "metadata" } });
    expect(test.readBinary.mock.calls).toEqual([[first]]);
  });

  it("reuses the same segment index between reads of distinct images", async () => {
    const names = Array.from({ length: 12 }, (_, i) => i + ".png");
    const tokens = names.map(name => "![[" + name + "]]");
    const extra = Array.from({ length: 40 }, () => tokens[1]);
    const source = [...tokens, ...extra].join(" ");
    const test = await host([source]);
    let firstRowLookups = 0;
    for (const [index, name] of names.entries()) {
      await test.add("note0/" + name);
      const row = test.request(0, tokens[index], name);
      if (index === 0) {
        const position = row.position;
        Object.defineProperty(row, "position", { get: () => { firstRowLookups++; return position; } });
      }
    }
    let offset = tokens.join(" ").length + 1;
    for (const token of extra) {
      test.request(0, token, names[1], "image", "wiki", true, offset);
      offset += token.length + 1;
    }
    const read = test.readBinary.getMockImplementation()!;
    const counts: number[] = [];
    const resolutions: number[] = [];
    test.readBinary.mockImplementation(file => {
      counts.push(firstRowLookups);
      resolutions.push(test.resolve.mock.calls.length);
      return read(file);
    });
    await test.run();
    expect(counts).toHaveLength(names.length);
    // Each read compares the mutable rows just once. Only this image’s
    // occurrences are re-resolved, including all 41 uses of the second image.
    expect(counts).toEqual(names.map((_, i) => counts[0] + i));
    expect(resolutions).toEqual(names.map((_, i) => resolutions[0] + i + (i ? extra.length : 0)));
  });

  it("never reads excluded code, math, YAML or HTML when Core requests nothing", async () => {
    const test = await host(["---\nimage: ![[a.png]]\n---\n```\n![[a.png]]\n```\n$$![[a.png]]$$\n<pre>![[a.png]]</pre>"]);
    test.caches.get(test.files[0])!.embeds.push({ original: "![[a.png]]" } as never);
    expect(await test.run()).toMatchObject({ items: [], inputs: [] });
    expect(test.resolve).not.toHaveBeenCalled();
    expect(test.readBinary).not.toHaveBeenCalled();
  });
});

describe.each(["full", "collapsed", "shortcut"] as const)("verified %s definition cache", syntax => {
  const token = marks[syntax];
  const target = "assets/a.png";
  const line = "[ref]: " + target;
  const failure = { code: "vault_input_invalid", details: { imageIssue: "metadata" } };
  const prepare = async (combined = false, embed = false) => {
    const source = (combined ? "😀 " : "") + token + "\n\n" + line;
    const test = await host(combined ? ["first 😀", source] : [source]);
    const index = Number(combined);
    const cache = test.caches.get(test.files[index])!;
    const start = source.indexOf(line);
    const entry = { id: "ref", link: target, position: {
      start: { offset: start, line: 2, col: 0 }, end: { offset: source.length, line: 2, col: line.length },
    } };
    cache.referenceLinks = [entry];
    test.request(index, token, target, "image", syntax, embed);
    await test.add("note" + index + "/" + target);
    return { test, cache, entry };
  };

  it.each(["stale", "stale with embed", "shifted", "wrong id", "overlap", "duplicate", "conflict"])(
    "rejects %s metadata before reading", async mode => {
      const { test, cache, entry } = await prepare(false, mode === "stale with embed");
      if (mode.startsWith("stale")) entry.link = "assets/old.png";
      if (mode === "shifted") {
        entry.position.start.offset = 0;
        entry.position.end.offset = 3;
      }
      if (mode === "wrong id") entry.id = "old";
      if (mode === "overlap" || mode === "duplicate" || mode === "conflict") {
        const other = structuredClone(entry);
        if (mode === "overlap") {
          other.id = "other";
          other.position.start.offset--;
        }
        if (mode === "conflict") other.link = "assets/old.png";
        cache.referenceLinks!.push(other);
      }
      await expect(test.run()).rejects.toMatchObject(failure);
      expect(test.resolve).not.toHaveBeenCalled();
      expect(test.readBinary).not.toHaveBeenCalled();
    },
  );

  it("uses segment-relative UTF-16 coordinates and rejects drift before rereading", async () => {
    const { test, cache, entry } = await prepare(true);
    entry.id = "REF";
    const result = await test.run();
    expect(result.inputs[0].logicalPath).toBe("note1/assets/a.png");
    expect(test.resolve).toHaveBeenCalledWith(target, "note1/source.md");
    entry.link = "assets/old.png";
    await expect(result.check(test.controller.signal)).rejects.toMatchObject(failure);
    cache.referenceLinks = [];
    expect(result.assertCurrent).toThrow(expect.objectContaining(failure));
    expect(test.readBinary).toHaveBeenCalledTimes(1);
  });
});
