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

  it("rejects a resolver turning an encoded slash into another directory", async () => {
    const fixture = await prepare("photo%2Ftag.png", "photo%2Ftag.png");
    fixture.resolve.mockReturnValue(await fixture.add("note0/photo/tag.png"));
    await expect(fixture.run()).rejects.toThrow();
    expect(fixture.readBinary).not.toHaveBeenCalled();
  });
});
