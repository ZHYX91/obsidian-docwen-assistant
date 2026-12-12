import { describe, expect, it } from "vitest";
import { host, png } from "./markdown-host-fixture";

describe("external image budget", () => {
  it.each([6_000_000, 6_000_001])("enforces the unique-byte limit at %s bytes", async size => {
    const test = await host(["![[a.png]] ![[b.png]]"]);
    const data = Buffer.alloc(size - png.length);
    png.copy(data);
    await test.add("note0/a.png", data);
    await test.add("note0/b.png");
    test.request(0, "![[a.png]]", "a.png");
    test.request(0, "![[b.png]]", "b.png");
    if (size === 6_000_000) expect((await test.run()).inputs).toHaveLength(2);
    else {
      await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { exportLimit: "images" } });
      expect(test.readBinary).not.toHaveBeenCalled();
    }
  });

  it("reports the actual image byte limit when a Vault read exceeds the remaining budget", async () => {
    const test = await host(["![[a.png]]"]);
    await test.add("note0/a.png");
    test.request(0, "![[a.png]]", "a.png");
    const bytes = new ArrayBuffer(1);
    Object.defineProperty(bytes, "byteLength", { value: 6_000_001 });
    test.readBinary.mockResolvedValueOnce(bytes);
    await expect(test.run()).rejects.toMatchObject({ code: "vault_input_invalid", details: { exportLimit: "images" } });
  });

  it("counts the source and refuses 256 additional files before reading", async () => {
    const tokens = Array.from({ length: 256 }, (_, index) => "![[" + index + ".png]]");
    const test = await host([tokens.join(" ")]);
    const file = await test.add("note0/0.png");
    for (const [i, token] of tokens.entries()) {
      const path = "note0/" + i + ".png";
      test.registry.set(path, Object.assign(Object.create(Object.getPrototypeOf(file)) as typeof file, file, { path }));
      test.request(0, token, i + ".png");
    }
    await expect(test.run()).rejects.toMatchObject({ code: "cli_input_invalid", details: { actual: 257, limit: 256 } });
    expect(test.readBinary).not.toHaveBeenCalled();
  });

  it.each(["stat", "read", "cancel", "replace", "same-size-change"])("revalidates resource %s", async mode => {
    const test = await host(["![[a.png]]"]);
    const file = await test.add("note0/a.png");
    test.request(0, "![[a.png]]", "a.png");
    if (mode === "stat") file.stat.size = 1;
    if (mode === "read") test.readBinary.mockResolvedValueOnce(new ArrayBuffer(png.length + 1));
    if (mode === "cancel") test.readBinary.mockImplementationOnce(async () => {
      test.controller.abort();
      return new ArrayBuffer(0);
    });
    if (mode === "replace") test.readBinary.mockImplementationOnce(async () => {
      test.registry.delete(file.path);
      return Uint8Array.from(png).buffer;
    });
    if (mode === "same-size-change") {
      const result = await test.run();
      const bytes = Uint8Array.from(png);
      bytes[bytes.length - 1] ^= 1;
      test.readBinary.mockResolvedValueOnce(bytes.buffer);
      await expect(result.check(test.controller.signal)).rejects.toMatchObject({ code: "vault_content_conflict" });
    } else await expect(test.run()).rejects.toThrow();
  });
});
