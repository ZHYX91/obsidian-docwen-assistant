import { VaultWriteError } from "./vault-write-transaction";

function invalid(): never {
  throw new VaultWriteError("vault_input_invalid", "The linked image is empty, malformed or uses a different format.");
}

/** Inspect the container before handing off bytes. The document renderer owns full decoding. */
export function checkImage(bytes: Buffer, media: string): void {
  const size = (width: number, height: number) => { if (!(width > 0 && height > 0)) invalid(); };
  const text = (start: number, count: number) => bytes.toString("latin1", start, start + count);
  if (media === "image/png" && bytes.length >= 33 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
    && bytes.readUInt32BE(8) === 13 && text(12, 4) === "IHDR") {
    return size(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  }
  if (media === "image/gif" && bytes.length >= 13 && ["GIF87a", "GIF89a"].includes(text(0, 6))) {
    return size(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
  }
  if (media === "image/bmp" && bytes.length >= 26 && text(0, 2) === "BM") {
    if (bytes.readUInt32LE(14) === 12) return size(bytes.readUInt16LE(18), bytes.readUInt16LE(20));
    if (bytes.readUInt32LE(14) >= 40) return size(bytes.readInt32LE(18), Math.abs(bytes.readInt32LE(22)));
  }
  if (media === "image/webp" && bytes.length >= 30 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const chunk = text(12, 4);
    if (chunk === "VP8X") return size(1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3));
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const bits = bytes.readUInt32LE(21);
      return size(1 + bits % 16384, 1 + Math.floor(bits / 16384) % 16384);
    }
    if (chunk === "VP8 " && bytes.readUIntBE(23, 3) === 0x9d012a) {
      return size(bytes.readUInt16LE(26) % 16384, bytes.readUInt16LE(28) % 16384);
    }
  }
  if (media === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
      while (bytes[offset] === 0xff) offset++;
      if (offset + 3 > bytes.length) invalid();
      const tag = bytes[offset++];
      const length = bytes.readUInt16BE(offset);
      if (tag === 0xda || tag === 0xd9 || length < 2 || offset + length > bytes.length) invalid();
      if (tag >= 0xc0 && tag <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(tag) && length >= 8) {
        return size(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3));
      }
      offset += length;
    }
  }
  invalid();
}
