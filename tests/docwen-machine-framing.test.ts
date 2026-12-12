import { describe, expect, it } from "vitest";

import { decode, encodeMachineFrame } from "./machine-fixtures";

describe("DocWen Machine v2 framing", () => {

  it("rejects high-bit header aliases instead of masking them to ASCII", async () => {
    const frame = Buffer.from("Content-Length: 2\r\n\r\n{}", "ascii");
    frame[0] = 0xc3; // ASCII decoding used to turn this byte into C.
    await expect(decode([frame])).rejects.toThrow("invalid_frame_header");
  });

  it.each([
    Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("{}")]),
  ])("rejects malformed UTF-8 and a leading BOM", async (body) => {
    const frame = Buffer.concat([Buffer.from("Content-Length: " + body.length + "\r\n\r\n", "ascii"), body]);
    await expect(decode([frame])).rejects.toThrow(body[0] === 0xef ? "invalid_frame_payload" : "invalid_unicode");
  });

  it("preserves multibyte characters split at every byte boundary", async () => {
    const message = { text: "中文🙂" };
    const frame = encodeMachineFrame(message);
    expect(await decode([...frame].map((byte) => Buffer.from([byte])))).toEqual([message]);
  });

  it("round-trips UTF-8 messages across arbitrary chunks", async () => {
    const message = { jsonrpc: "2.0", id: 1, method: "health/check", params: { label: "文档" } };
    const frame = encodeMachineFrame(message);
    expect(await decode([frame.subarray(0, 7), frame.subarray(7, 23), frame.subarray(23)])).toEqual([message]);
  });

  it.each([
    Buffer.from("Content-Length: 0\r\n\r\n", "ascii"),
    Buffer.from("content-length: 2\r\n\r\n{}", "ascii"),
    Buffer.from("Content-Length: 2\n\n{}", "ascii"),
  ])("rejects non-canonical headers", async (frame) => {
    await expect(decode([frame])).rejects.toThrow("invalid_frame_header");
  });

  it("resumes a fragmented body and the following partial header in one chunk", async () => {
    const value = { text: "文档".repeat(40_000) };
    const first = encodeMachineFrame(value);
    const next = encodeMachineFrame({ id: 2 });
    const chunks: Buffer[] = [];
    for (let offset = 0; offset < first.length - 1; offset += 4096) {
      chunks.push(first.subarray(offset, Math.min(offset + 4096, first.length - 1)));
    }
    chunks.push(Buffer.concat([first.subarray(-1), next.subarray(0, 5)]), next.subarray(5));
    expect(await decode(chunks)).toEqual([value, { id: 2 }]);
  });

  it("rejects truncated frames at EOF", async () => {
    await expect(decode([Buffer.from("Content-Length: 10\r\n\r\n{}", "ascii")])).rejects.toThrow("frame_length_mismatch");
  });
});
