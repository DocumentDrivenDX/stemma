// A web page's own content and the rest of its site (CONTRACT-007 I; FR-103).
// Every page here is invented.
import { describe, expect, test } from "bun:test";
import { findPassages, partTexts, SourceTexts } from "@stemma/core";
import { type Converted, convertHtml } from "@stemma/extract";
import { digest, streamsOf, textDigest } from "@stemma/records";

const blocksOf = (made: Converted) => made.parts.flatMap((p) => p.blocks);
const shown = (made: Converted) => blocksOf(made).map((b) => [b.role, b.content]);
const furnitureOf = (made: Converted) => blocksOf(made).filter((b) => b.basis === "site-furniture").map((b) => b.content);
const mainOf = (made: Converted) => made.parts.map((p) => streamsOf(p.blocks).main).filter(Boolean).join("\n");

/** One invented article inside a site that can change around it. */
const site = (menu: string, banner: string, related: string) => `<html><body>${banner}<nav><ul><li><a href="/">${menu}</a></li></ul></nav>
<div class="wrap"><main><header><p>By A. N. Author</p></header><h1>Invented Locks</h1><p>A lock is held until the end.</p>
<aside><h2>Related posts</h2><p>${related}</p></aside><h2>Waiting</h2><p>A waiter sleeps.</p></main></div>
<footer><p>${menu} 2026</p></footer></body></html>`;
const BEFORE = site("Home", "", "Another post");
const AFTER = site("Home | Pricing | Blog", '<div role="banner"><h2>Sale ends soon</h2></div>', "Three other posts<br>and a fourth");

const viewOf = (made: Converted) => {
  const parts = made.parts.map((p) => ({ index: p.index, path: `s${p.index}`, front: { label_status: p.label.status, ...(p.section ? { section: p.section } : {}) }, blocks: p.blocks }));
  const corpus = { texts: new Map([["txt-1", { usable: true, directory: "sources/page", parts, manifest: { data: { id: "txt-1", source: "src-1", paged: false, conversion: {} } } }]]) } as never;
  return { corpus, view: new SourceTexts(corpus).view("txt-1")! };
};

describe("site furniture (FR-103)", () => {
  test("two renderings that differ only in the rest of the site give the same content, places and passage digests", () => {
    const [a, b] = [convertHtml(BEFORE), convertHtml(AFTER)];
    expect(mainOf(a)).toBe("By A. N. Author\nInvented Locks\nA lock is held until the end.\nWaiting\nA waiter sleeps.");
    expect(mainOf(b)).toBe(mainOf(a));
    const places = (made: Converted) => viewOf(made).view.parts.map((p) => [p.index, p.section, p.firstParagraph, p.paragraphs, p.digest]);
    expect(places(b)).toEqual(places(a));
    expect(a.parts.map((p) => p.section)).toEqual([undefined, "Invented Locks", "Waiting"]);
    expect(a.parts.every((p) => p.undetermined.length === 0)).toBe(true);
    // Nothing is dropped: what differs is all there, marked.
    expect(furnitureOf(b).join("\n")).toBe("Sale ends soon\nHome | Pricing | Blog\nRelated posts\nThree other posts\nand a fourth\nHome | Pricing | Blog 2026");
    expect(blocksOf(b).filter((x) => x.basis === "site-furniture").every((x) => x.role === "boilerplate")).toBe(true);
    for (const words of ["Related posts", "Sale ends soon", "Pricing", "Three other posts"]) {
      expect(findPassages(viewOf(b).corpus, "src-1", words)).toEqual([]);
    }
    expect(findPassages(viewOf(b).corpus, "src-1", "A waiter sleeps")).toHaveLength(1);
    expect(a.notes.join(" ")).toContain("Everything outside the page's one `main` element");
    // Every part is a valid part file.
    expect(partTexts(b)).toHaveLength(3);
  });

  test("under version 2 all of it stays ordinary source text", () => {
    const made = convertHtml(BEFORE, "2");
    expect(furnitureOf(made)).toEqual([]);
    expect(mainOf(made)).toContain("Related posts");
    expect(made.parts.every((p) => p.undetermined.length === 0)).toBe(true);
  });

  test("one article stands for the content where there is no main, and keeps its own header and footer", () => {
    const made = convertHtml("<html><body><div>Menu words</div><article><header><h1>Title</h1></header><p>Body.</p>"
      + "<article><p>A comment.</p></article><footer><p>Filed under locks.</p></footer></article><p>Trailing words</p></body></html>");
    expect(furnitureOf(made)).toEqual(["Menu words", "Trailing words"]);
    expect(mainOf(made)).toBe("Title\nBody.\nA comment.\nFiled under locks.");
    expect(made.notes.join(" ")).toContain("one `article` element");
  });

  test("a lone teaser or reader's comment in an article does not make the page's own text furniture", () => {
    const real = "<h1>Real title</h1><p>The real article says at some length how the lock is taken, held and given back.</p>";
    for (const [body, other] of [
      [`<div id="content">${real}</div><div class="related"><article>A teaser.</article></div>`, "A teaser."],
      [`<div class="essay">${real}</div><section id="comments"><article><p>A reader agrees.</p></article></section>`, "A reader agrees."],
      // The teaser comes first, and does not hold most of the text.
      [`<article><h2>A teaser</h2></article><div>${real}</div>`, "A teaser"],
      // A comment longer than the essay still follows the essay's heading and paragraph.
      [`<div><h1>Real title</h1><p>Short.</p></div><article><p>${"A very long comment. ".repeat(9)}</p></article>`, "A very long comment."],
      // It holds most of what precedes nothing, but a paragraph stands before it.
      [`<div><p>Real title</p></div><article>${"Long words. ".repeat(9)}</article>`, "Long words."],
      // Nothing stands before it, and it holds half of the text or less.
      ["<article>Same size</article><div>Same size</div>", "Same size"],
    ] as const) {
      const made = convertHtml(`<html><body><nav>Menu</nav>${body}<footer>End</footer></body></html>`);
      expect(furnitureOf(made)).toEqual(["Menu", "End"]);
      expect(mainOf(made)).toContain(other);
      if (body.includes("Real title")) expect(mainOf(made)).toContain("Real title");
      expect(made.parts.every((p) => p.undetermined.includes("site-furniture"))).toBe(true);
      expect(made.notes.join(" ")).toContain("does not say with one");
    }
  });

  test("a lone main is the content however little of the page's text it holds", () => {
    const made = convertHtml(`<html><body><div><h2>Related</h2><p>${"Another post. ".repeat(9)}</p></div><main><p>Short.</p></main></body></html>`);
    expect([mainOf(made), made.parts.flatMap((p) => p.undetermined)]).toEqual(["Short.", []]);
  });

  test("with no single main or article, only what the markup marks is furniture and the rest is undetermined", () => {
    for (const body of [
      "<article><p>One.</p></article><article><p>Two.</p></article>",
      "<main><p>One.</p></main><main><p>Two.</p></main>",
      '<div id="content" class="main article"><p>One.</p></div><div class="nav sidebar footer menu"><p>Two.</p></div>',
      // An empty main says nothing about where the content is.
      "<main></main><div><p>One.</p><p>Two.</p></div>",
    ]) {
      const made = convertHtml(`<html><body><header>Top</header>${body}<div role="contentinfo">End</div><div role="complementary">Side</div></body></html>`);
      expect(mainOf(made)).toBe("One.\nTwo.");
      expect(furnitureOf(made)).toEqual(["Top", "End", "Side"]);
      expect(made.parts.map((p) => p.undetermined)).toEqual([["site-furniture"]]);
      expect(made.notes.join(" ")).toContain("does not say with one");
      expect(partTexts(made)[0]!.text).toContain('"site-furniture"');
    }
  });

  test("a page of which every word would be furniture stays source text", () => {
    const made = convertHtml("<html><body><header><h1>Only</h1><p>All of it.</p></header></body></html>");
    expect([furnitureOf(made), mainOf(made), made.parts[0]!.undetermined]).toEqual([[], "Only\nAll of it.", ["site-furniture"]]);
  });

  test("furniture inside a list item, a table cell, a paragraph or a heading is taken out and kept after it", () => {
    const made = convertHtml("<html><body><main><ul><li>Item <nav>jump</nav>text</li></ul><p>Para<aside>side</aside> goes on.</p>"
      + "<table><tr><td>cell<nav>sort</nav></td></tr></table><h2>Head<nav>top</nav></h2><p>End.</p></main></body></html>");
    expect(shown(made)).toEqual([
      ["list-item", "Item text"], ["boilerplate", "jump"], ["paragraph", "Para goes on."], ["boilerplate", "side"],
      ["table", "| cell |"], ["boilerplate", "sort"], ["heading", "Head"], ["boilerplate", "top"], ["paragraph", "End."],
    ]);
    expect(made.parts.at(-1)!.section).toBe("Head");
  });

  test("an element around the content only holds it, a layout table included", () => {
    const made = convertHtml("<html><body><table><tr><td>Menu</td><td>lead <main><p>Content.</p></main> tail</td></tr></table></body></html>");
    expect(shown(made)).toEqual([["boilerplate", "Menu"], ["boilerplate", "lead"], ["paragraph", "Content."], ["boilerplate", "tail"]]);
  });

  test("a note the content's markers link to is a note wherever it stands; another is furniture", () => {
    const ref = (id: string, n: number) => `<a role="doc-noteref" href="#${id}">${n}</a>`;
    const made = convertHtml(`<html><body><main><p>One${ref("a", 1)} two${ref("b", 2)}</p></main>`
      + '<div><div role="doc-footnote" id="a">1 Outside the content.</div></div>'
      + '<footer><p>Foot words</p><ol><li role="doc-endnote" id="b">2 In the footer.</li><li role="doc-endnote" id="c">3 Nobody points here.</li></ol></footer></body></html>');
    expect(blocksOf(made).filter((b) => b.role === "footnote").map((b) => [b.label, b.content])).toEqual([["1", "1 Outside the content."], ["2", "2 In the footer."]]);
    expect(furnitureOf(made).join("\n")).toBe("Foot words\n3 Nobody points here.");
    expect(streamsOf(blocksOf(made)).notes).not.toContain("Nobody");
  });

  test("a page marker in the rest of the site makes no page, and furniture before the first marker makes none", () => {
    const pager = '<nav><span class="pagenum">99</span><p>Pager</p></nav>';
    const unpaged = convertHtml(`<html><body>${pager}<main><p>Text.</p></main></body></html>`);
    expect([unpaged.paged, unpaged.parts.length]).toEqual([false, 1]);
    const paged = (before: string) => convertHtml(`<html><body>${before}<main><span class="pagenum">5</span><p>Five.</p><span class="pagenum">6</span><p>Six.</p></main></body></html>`);
    const labels = (made: Converted) => made.parts.map((p) => [p.index, p.label.label, textDigest(p.blocks)]);
    expect(labels(paged(pager))).toEqual(labels(paged("")));
    expect(paged(pager).parts.map((p) => p.label.label)).toEqual(["5", "6"]);
  });

  test("the words of site furniture are left out of a part's text digest, and a library's boilerplate is not", () => {
    const main = { role: "paragraph", content: "a" };
    const library = { role: "boilerplate", content: "licence", basis: "boundary-mark" };
    expect(textDigest([main, library])).toBe(digest({ furniture: "licence", main: "a", notes: "" }));
    expect(textDigest([{ role: "boilerplate", content: "menu", basis: "site-furniture" }, main, library])).toBe(textDigest([main, library]));
  });
});
