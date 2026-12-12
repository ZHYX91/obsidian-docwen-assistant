import { describe, expect, it } from "vitest";
import { host } from "./markdown-host-fixture";

describe.each(["inline", "full"])("canonical image targets for %s requests", syntax => {
  const prepare = async (target: string, cache: string) => {
    const token = syntax === "inline" ? "![a](" + target + ")" : "![a][ref]";
    const fixture = await host([token + "\n\n[ref]: " + target]);
    fixture.request(0, token, target, "image", syntax).link = cache;
    return fixture;
  };

  it.each([
    ["photo%23tag.png", "photo#tag.png"],
    ["photo%3Ftag.png", "photo?tag.png"],
    ["my%2520photo.png", "my%20photo.png"],
    ["my%2520photo.png", "my photo.png"],
    ["photo%2523tag.png", "photo%23tag.png"],
    ["photo%2Ftag.png", "photo/tag.png"],
    ["malformed%GG.png", "malformed%GG.png"],
    ["100%.png", "100%.png"],
  ])("rejects delimiter loss or invalid encoding in %s", async (target, cache) => {
    const fixture = await prepare(target, cache);
    await expect(fixture.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
    expect(fixture.resolve).not.toHaveBeenCalled();
    expect(fixture.readBinary).not.toHaveBeenCalled();
  });

  it.each([
    ["photo%3ftag.png", "photo%3Ftag.png", "photo%3Ftag.png"],
    ["my%20photo.png", "my photo.png", "my photo.png"],
    ["photo%23tag.png", "photo%23tag.png", "photo%23tag.png"],
  ])("allows equivalent safe cache encoding for %s", async (target, cache, file) => {
    const fixture = await prepare(target, cache);
    await fixture.add("note0/" + file);
    expect((await fixture.run()).inputs[0].logicalPath).toBe("note0/" + file);
  });

  describe.each(["./", "../note0/"])("explicit relative path %s", prefix => {
    it.each([
      ["photo%23tag.png", "photo%23tag.png"],
      ["photo%2Ftag.png", "photo%2Ftag.png"],
      ["photo%3ftag.png", "photo%3Ftag.png"],
      ["photo%2520tag.png", "photo%2520tag.png"],
      ["photo%20tag.png", "photo tag.png"],
    ])("checks the resolved spelling of %s in the source directory", async (target, name) => {
      const cached = prefix + name;
      const fixture = await prepare(prefix + target, cached);
      const file = await fixture.add("note0/" + name);
      expect((await fixture.run()).inputs[0].logicalPath).toBe(file.path);
      expect(fixture.resolve).toHaveBeenCalledWith(cached, "note0/source.md");
      expect(fixture.readBinary).toHaveBeenCalledExactlyOnceWith(file);
    });

    it.each([
      ["photo%23tag.png", "wrong/photo%23tag.png"],
      ["photo%23tag.png", "note0/photo#tag.png"],
      ["photo%2Ftag.png", "wrong/photo%2Ftag.png"],
      ["photo%2Ftag.png", "note0/photo/tag.png"],
    ])("blocks a resolver mapping %s to %s", async (target, wrong) => {
      const fixture = await prepare(prefix + target, prefix + target);
      fixture.resolve.mockReturnValue(await fixture.add(wrong));
      await expect(fixture.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
      expect(fixture.readBinary).not.toHaveBeenCalled();
    });
  });

  it("blocks traversal hidden by treating an encoded slash as an extra directory", async () => {
    const target = "dir%2Fname/../../../photo.png";
    const fixture = await prepare(target, target);
    await expect(fixture.run()).rejects.toMatchObject({ code: "vault_input_invalid" });
    expect(fixture.resolve).not.toHaveBeenCalled();
    expect(fixture.readBinary).not.toHaveBeenCalled();
  });

  it("rejects a resolver turning an encoded slash into another directory", async () => {
    const fixture = await prepare("photo%2Ftag.png", "photo%2Ftag.png");
    fixture.resolve.mockReturnValue(await fixture.add("note0/photo/tag.png"));
    await expect(fixture.run()).rejects.toThrow();
    expect(fixture.readBinary).not.toHaveBeenCalled();
  });
});
