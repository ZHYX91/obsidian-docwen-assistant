import { expect, it } from "vitest";
import { digest } from "../src/docwen/bound-export";
import { verifyText, sourceSegments } from "@zhyx91/docwen-machine-client";
import cases from "./fixtures/leading-note-properties.json";

it.each(cases)("keeps leading note properties for Core analysis in $id", async ({ properties, body }) => {
  const raw = Buffer.from(properties + body);
  const source = await verifyText({ input_id: "input.source.1", size_bytes: raw.length, sha256: digest(raw) },
    raw, { sha256: digest, maxBytes: raw.length });
  expect(source.text).toBe(properties + body);
  expect(sourceSegments(source)).toEqual([{ id: "s1", range: { start: 0, end: [...source.text].length }, sha256: digest(raw) }]);
});
