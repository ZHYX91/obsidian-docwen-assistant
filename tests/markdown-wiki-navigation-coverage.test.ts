import { parseAuthoredMarkdown } from "../src/host/markdown-source-ownership";
import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

vi.mock("obsidian", () => ({
  TFile: class TFile {},
  parseLinktext: (link: string) => ({ path: link }),
}));

import { TFile } from "obsidian";
import { buildDeclaredMarkdownInputs } from "../src/host/declared-markdown-snapshot";

import {
  findUncoveredWikiNavigations,
  scanAuthoredWikiNavigations,
} from "../src/host/markdown-wiki-navigation-coverage";

describe("Markdown WikiLink navigation cache coverage", () => {
  it.each([String.raw`\![[Note]]`, String.raw`\\\![[Note]]`])(
    "requires current navigation metadata after an escaped exclamation mark: %j",
    async (source) => {
      const token = "[[Note]]";
      const start = source.indexOf(token);
      const links: { original: string; link: string; position: { start: { offset: number }; end: { offset: number } } }[] = [];
      const target = Object.assign(new TFile(), { path: "notes/Note.md" });
      const resolve = vi.fn(() => target);
      const readBinary = vi.fn();
      const app = {
        metadataCache: { getFileCache: () => ({ links }), getFirstLinkpathDest: resolve },
        vault: { getName: () => "Fixture", readBinary },
      };
      const sourceInput = {
        path: "source.md", logicalPath: "source.md", role: "source", kind: "document", mediaType: "text/markdown",
      } as const;
      const build = () => buildDeclaredMarkdownInputs(app as never, { path: "source.md" } as never,
        source, "unused-workspace", new AbortController().signal, sourceInput,
        createHash("sha256").update(source).digest("hex"));

      await expect(build()).rejects.toMatchObject({ code: "vault_input_invalid" });
      expect(resolve).not.toHaveBeenCalled();
      links.push({ original: token, link: "Note", position: { start: { offset: start }, end: { offset: start + token.length } } });
      const snapshot = await build();
      expect(snapshot.inputs).toEqual([sourceInput]);
      expect(snapshot.resourceBindings?.wiki_links).toEqual([
        { authored_token: token, href: "obsidian://open?vault=Fixture&file=notes%2FNote.md" },
      ]);
      expect(readBinary).not.toHaveBeenCalled();
    },
  );

  it("ignores WikiLink-looking text in Markdown destinations and titles", () => {
    const source = '[label](https://example.test/[[Destination]] "[[Title]]") '
      + '![photo](media/[[ImagePath]].png) [[Real]]';
    expect(scanAuthoredWikiNavigations(parseAuthoredMarkdown(source)).map((item) => item.link)).toEqual(["Real"]);
  });

  it("finds active local ordinary WikiLinks and ignores embeds/fragment-only/remote links", () => {
    const source = [
      "# Note",
      "",
      "[[Other Note]]",
      "[[Folder/Target#Section|Label]]",
      "![[Embedded Note]]",
      "[[#Local heading]]",
      "[[https://example.test/page]]",
      "",
    ].join("\n");

    const scanned = scanAuthoredWikiNavigations(parseAuthoredMarkdown(source));

    expect(scanned.map((item) => item.token)).toEqual([
      "[[Other Note]]",
      "[[Folder/Target#Section|Label]]",
    ]);
    for (const item of scanned) expect(source.slice(item.start, item.end)).toBe(item.token);
  });

  it("ignores navigation-looking syntax in protected Markdown regions", () => {
    const tick = String.fromCharCode(96);
    const fence = tick.repeat(3);
    const source = [
      "---",
      "target: [[Frontmatter]]",
      "---",
      "\\[[Escaped]]",
      tick + "[[Inline]]" + tick,
      "<!-- [[HtmlComment]] -->",
      "%% [[ObsidianComment]] %%",
      "<span data-link=\"[[Attribute]]\">literal</span>",
      fence + "md",
      "[[Fenced]]",
      fence,
      "    [[Indented]]",
      "[[Real]]",
    ].join("\n");

    expect(scanAuthoredWikiNavigations(parseAuthoredMarkdown(source)).map((item) => item.link)).toEqual(["Real"]);
  });

  it("reports only source WikiLinks not exactly covered by cached metadata", () => {
    const source = "😀 [[Old]]\n[[New#Section|Alias]]\n";
    const oldToken = "[[Old]]";
    const oldStart = source.indexOf(oldToken);

    const missing = findUncoveredWikiNavigations(parseAuthoredMarkdown(source), [{
      link: "Old",
      original: oldToken,
      position: {
        start: { offset: oldStart },
        end: { offset: oldStart + oldToken.length },
      },
    }]);

    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ token: "[[New#Section|Alias]]", link: "New#Section" });
  });
});
