// The rest of CONTRACT-006 E in the reader: the structure and inline events a
// renderer reads, and how quotations, citations and claims fall in each kind of
// block. All manuscript content here is invented.
import { describe, expect, test } from "bun:test";
import { type Block, type Chapter, type InlineEvent, type Node, readManuscript } from "@stemma/manuscript";

const PATH = "manuscript/chp-fixture0chapter1.md";
const read = (text: string) => readManuscript([{ path: PATH, bytes: new TextEncoder().encode(text) }]);

function chapter(text: string): Chapter {
  const out = read(text);
  expect(out.problems).toEqual([]);
  return out.chapters[0]!;
}

const DIGEST = "0123456789abcdef".repeat(4);
const FIGURE = `::: figure {#fig-mole sha256="${DIGEST}" media="image/svg+xml" alt="A plan of the mole" width="80%"}`;
const claim = (n: number) => `clm-fixture0claim00${n}`;

/** The tree with each block shown by its kind and text, and positions left out. */
function outline(read: Chapter, nodes: Node[] = read.body): unknown[] {
  const text = (n: number) => `${read.blocks[n]!.kind}: ${read.blocks[n]!.text}`;
  return nodes.map((node) => {
    switch (node.type) {
      case "block": return text(node.block);
      case "quote": return { quote: outline(read, node.children), ...(node.language ?? {}) };
      case "list": return {
        list: node.items.map((item) => outline(read, item)), ordered: node.ordered, delimiter: node.delimiter, tight: node.tight,
        ...(node.start === undefined ? {} : { start: node.start }),
      };
      case "figure": return { figure: node.id, ...(node.caption === undefined ? {} : { caption: text(node.caption) }) };
      case "table": return {
        table: node.id, columns: node.columns, head: node.head.map(text), rows: node.rows.map((row) => row.map(text)),
        ...(node.caption === undefined ? {} : { caption: text(node.caption) }),
      };
      case "alternatives": return { alternatives: node.id, children: outline(read, node.children) };
    }
  });
}

/** A block's text with its events written into it, as a renderer walks them. */
function rendered(read: Chapter, block: Block): string {
  const word = (event: InlineEvent): string => {
    switch (event.type) {
      case "open": case "close": {
        const { type, ...rest } = event.format;
        const name = type === "span" ? `span ${Object.values(rest).join(" ")}`.trim() : type;
        return event.type === "open" ? `<${name}>` : `</${type}>`;
      }
      case "citations": return `{cite ${event.citations.map((n) => read.citations[n]!.key).join(",")}}`;
      case "note": return `{${event.noteKind} ${event.note}}`;
      case "reference": return `{ref ${event.id} ${event.form}}`;
      case "index": return `{index ${[event.term, event.sub].filter(Boolean).join("/")}}`;
      case "break": return "{break}";
    }
  };
  let out = "";
  let done = 0;
  for (const event of block.inline) {
    out += block.text.slice(done, event.offset) + word(event);
    done = event.offset;
  }
  return out + block.text.slice(done);
}

const quotations = (read: Chapter) => read.quotations.map((q) => [q.form, q.text, q.citation?.key ?? null]);
const claims = (read: Chapter) => read.claims.map((span) => [span.ids[0], span.citations.map((c) => c.key)]);

describe("inline content, as a renderer reads it", () => {
  test("emphasis, spans, citations, notes, references, index entries and breaks keep their order", () => {
    const text = [
      'A ***very*** old [*dyke*]{lang="nl" dir="ltr"}[^1] stood.[@a1; @b2] []{.index term="dykes" sub="old" sort="dyke" index="subjects"}\\',
      'See [](#sec-a){.ref form="page"}.  ',
      "A * lone mark",
      "and more.",
      "",
      "[^1]: A note.",
      "",
    ].join("\n");
    const out = chapter(text);
    expect(rendered(out, out.blocks[0]!)).toBe(
      "A <emphasis><strong>very</strong></emphasis> old <span nl ltr><emphasis>dyke</emphasis></span>{footnote 1} stood.{cite a1,b2} {index dykes/old}{break}\n"
      + "See {ref sec-a page}.  {break}\nA * lone mark\nand more.");
    expect(out.indexEntries).toMatchObject([{ term: "dykes", sub: "old", sort: "dyke", index: "subjects", block: 0 }]);
    expect(out.references).toMatchObject([{ id: "sec-a", form: "page", block: 0, line: 2, column: 5 }]);
  });

  test("what is left of a run of delimiters stays outside what the rest encloses", () => {
    const out = chapter("**a* then\n\n*b** then\n\n**a* and *b** c\n");
    expect(out.blocks.map((block) => rendered(out, block))).toEqual([
      "*<emphasis>a</emphasis> then", "<emphasis>b</emphasis>* then", "<emphasis><emphasis>a</emphasis> and <emphasis>b</emphasis></emphasis> c",
    ]);
  });

  test("an index entry changes no sentence or quotation", () => {
    const plain = chapter('It was "a patched wall" then.[@a1]\n');
    const indexed = chapter('It was "a []{.index term="walls"}patched wall" then.[]{.index term="x"}[@a1]\n');
    expect(indexed.sentences.map((s) => s.sha256)).toEqual(plain.sentences.map((s) => s.sha256));
    expect(quotations(indexed)).toEqual(quotations(plain));
    expect(indexed.indexEntries.map((e) => e.sentence)).toEqual([0, 0]);
  });

  test("a sentence that begins with a cross-reference is not joined to the one before", () => {
    const out = chapter('The toll "rose sharply" then. [](#tbl-tolls){.ref form="number"} shows this.[@a1]\n');
    expect(out.sentences.map((s) => s.citations.map((c) => c.key))).toEqual([[], ["a1"]]);
    expect(quotations(out)).toEqual([["double", "rose sharply", null]]);
    expect(out.references[0]!.sentence).toBe(1);
  });
});

describe("lists and block quotes", () => {
  test("lists keep their items, nesting, start and tightness", () => {
    const out = chapter("3. One\n4. Two\n\n   - inner\n   - other\n5. Three\n\n- a\n\n- b\n\n+ c\n");
    expect(outline(out)).toEqual([
      { ordered: true, delimiter: ".", tight: false, start: 3, list: [
        ["paragraph: One"],
        ["paragraph: Two", { ordered: false, delimiter: "-", tight: true, list: [["paragraph: inner"], ["paragraph: other"]] }],
        ["paragraph: Three"],
      ] },
      { ordered: false, delimiter: "-", tight: false, list: [["paragraph: a"], ["paragraph: b"]] },
      { ordered: false, delimiter: "+", tight: true, list: [["paragraph: c"]] },
    ]);
    expect(out.blocks.map((b) => b.list)).toEqual([true, true, true, true, true, true, true, true]);
  });

  test("a claim and a quotation in one item take that item's citation only", () => {
    const out = chapter(`- [It says "very old".[@a1]]{.claim ids="${claim(1)}"}\n- It says "very new". [@b2]\n`);
    expect(quotations(out)).toEqual([["double", "very old", "a1"], ["double", "very new", "b2"]]);
    expect(claims(out)).toEqual([[claim(1), ["a1"]]]);
  });

  test("a claim span does not reach from one item into the next", () => {
    expect(read(`- [One\n- two]{.claim ids="${claim(1)}"}\n`).problems.map((p) => p.code)).toEqual(["manuscript_syntax"]);
  });

  test("the attribute line may stand under the last quoted line or over the first", () => {
    for (const text of [
      'Both say: [@a1; @b2]\n\n> Patched.\n{.quote cite="2" lang="fr" dir="ltr"}\n',
      'Both say: [@a1; @b2]\n\n{.quote cite="2" lang="fr" dir="ltr"}\n> Patched.\n',
    ]) {
      const out = chapter(text);
      expect(quotations(out)).toEqual([["block", "Patched.", "b2"]]);
      expect(outline(out)[1]).toEqual({ quote: ["paragraph: Patched."], lang: "fr", dir: "ltr" });
    }
    expect(chapter("> Patched.\n{.not-quote}\n\nMore.\n").notQuotes.map((n) => n.text)).toEqual(["Patched."]);
  });

  test("an attribute line that could belong to two quotes, and a second one, are refused", () => {
    for (const text of ["> a\n{.quote}\n> b\n", '{lang="fr"}\n> a\n{.quote}\n']) {
      expect(read(text).problems.map((p) => p.code)).toEqual(["manuscript_syntax"]);
    }
  });

  test("a list and a nested quote inside a block quote are all quoted words", () => {
    const out = chapter("It lists: [@a1]\n\n> - sand\n> - lime\n>\n> > and stone\n");
    expect(quotations(out)).toEqual([["block", "sand lime and stone", "a1"]]);
    expect(outline(out)[1]).toEqual({ quote: [
      { ordered: false, delimiter: "-", tight: true, list: [["paragraph: sand"], ["paragraph: lime"]] },
      { quote: ["paragraph: and stone"] },
    ] });
  });
});

describe("tables", () => {
  const text = [
    "::: table {#tbl-tolls}",
    "| Year | What the roll says | Toll |",
    "|:-----|:------------------:|-----:|",
    `| 1801 | "very light"[@a1 page="3"] | [12 \\| 14[@b2 page="4"]]{.claim ids="${claim(1)}"} |`,
    '| 1802 | "heavy" |  ',
    "",
    "Tolls, with [one survey's]{.needs-source} wording.[^1]",
    ":::",
    "",
    '[^1]: It calls them "dear".[@c3]',
    "",
  ].join("\n");

  test("cells and the caption are blocks of their own, in order", () => {
    const out = chapter(text.replace('| 1802 | "heavy" |  ', '| 1802 | "heavy" | |'));
    expect(outline(out)).toEqual([{
      table: "tbl-tolls", columns: ["left", "center", "right"],
      head: ["cell: Year", "cell: What the roll says", "cell: Toll"],
      rows: [["cell: 1801", 'cell: "very light"', "cell: 12 | 14"], ["cell: 1802", 'cell: "heavy"', "cell: "]],
      caption: "caption: Tolls, with one survey's wording.",
    }]);
    expect(out.anchors).toMatchObject([{ id: "tbl-tolls", type: "table" }]);
  });

  test("a quotation in a cell takes only a citation of that cell, and a claim holds its cell's citation", () => {
    const out = chapter(text.replace('| 1802 | "heavy" |  ', '| 1802 | "heavy" | |'));
    expect(quotations(out)).toEqual([["double", "very light", "a1"], ["double", "heavy", null], ["double", "dear", "c3"]]);
    expect(claims(out)).toEqual([[claim(1), ["b2"]]]);
    expect(out.needsSource.map((n) => n.sourced)).toEqual([false]);
    expect(out.citations.map((c) => c.key)).toEqual(["a1", "b2", "c3"]);
    expect(out.citations[0]).toMatchObject({ line: 4, column: 22 });
  });

  test("a row short of a cell may end without a bar, and a wrong count is refused with its line", () => {
    expect(chapter("::: table {#tbl-a}\n| a | b\n|---|---\n| c | d\n:::\n").blocks.map((b) => b.text)).toEqual(["a", "b", "c", "d"]);
    const [problem] = read(text).problems;
    expect(problem).toMatchObject({ code: "manuscript_syntax", line: 5 });
  });

  for (const [what, body, code] of [
    ["no delimiter row", "| a |\n| b |\n", "manuscript_syntax"],
    ["a row without its first bar", "| a |\n|---|\nb |\n", "manuscript_syntax"],
    ["a second table", "| a |\n|---|\n\n| b |\n|---|\n", "manuscript_unsupported"],
    ["a caption of two paragraphs", "| a |\n|---|\n\nOne.\n\nTwo.\n", "manuscript_unsupported"],
    ["a list for a caption", "| a |\n|---|\n\n- One.\n", "manuscript_unsupported"],
    ["raw HTML in a cell", "| <b>a</b> |\n|---|\n", "manuscript_unsupported"],
    ["a claim across two cells", `| [a | b]{.claim ids="${claim(1)}"} |\n|---|---|\n`, "manuscript_syntax"],
  ] as const) {
    test(`${what} is refused`, () => {
      expect(read(`::: table {#tbl-a}\n${body}:::\n`).problems.map((p) => p.code)).toEqual([code]);
    });
  }
});

describe("figures, alternatives and unconverted blocks", () => {
  test("a figure keeps its image attributes, and its caption is checked as text", () => {
    const out = chapter(`${FIGURE}\nThe mole, which one survey calls "a patched\nwall".[@a1 page="3"]\n:::\n`);
    expect(out.body[0]).toMatchObject({ type: "figure", id: "fig-mole", sha256: DIGEST, media: "image/svg+xml", alt: "A plan of the mole", width: "80%", caption: 0 });
    expect(out.blocks[0]!.kind).toBe("caption");
    expect(quotations(out)).toEqual([["double", "a patched wall", "a1"]]);
    expect(chapter(`${FIGURE}\n:::\n`).body[0]).not.toHaveProperty("caption");
  });

  test("an alternatives block holds ordinary blocks, fenced ones among them, and the notes defined there", () => {
    const out = chapter([
      "## The case {#sec-case}", "",
      "::: alternatives {#alt-silt}",
      `[Silt may explain it.[^1]]{.claim ids="${claim(1)}"}`, "",
      "::: unconverted {id=\"itm-fixture0item0001\"}", "::: kept as text", ":::", "",
      "::: table {#tbl-silt}", "| a |", "|---|", ":::", "",
      "[^1]: So one pilot said.[@a1]",
      ":::", "",
      "After.", "",
    ].join("\n"));
    expect(outline(out)).toEqual([
      "heading: The case",
      { alternatives: "alt-silt", children: [
        "paragraph: Silt may explain it.", "unconverted: ::: kept as text", { table: "tbl-silt", columns: ["default"], head: ["cell: a"], rows: [] },
      ] },
      "paragraph: After.",
    ]);
    expect(claims(out)).toEqual([[claim(1), ["a1"]]]);
    expect(out.notes.map((n) => [n.note, n.noteKind, outline(out, n.children)])).toEqual([["1", "footnote", ["paragraph: So one pilot said."]]]);
    expect(out.anchors.map((a) => [a.id, a.type])).toEqual([["sec-case", "section"], ["alt-silt", "alternatives"], ["tbl-silt", "table"]]);
  });

  test("a paragraph does not introduce a quote across the edge of a fenced block", () => {
    for (const text of ["::: alternatives {#alt-a}\nOne says: [@a1]\n:::\n\n> Patched.\n", `One says: [@a1]\n\n${FIGURE}\n:::\n\n> Patched.\n`]) {
      expect(quotations(chapter(text))).toEqual([["block", "Patched.", null]]);
    }
    expect(quotations(chapter("::: alternatives {#alt-a}\nOne says: [@a1]\n\n> Patched.\n:::\n"))).toEqual([["block", "Patched.", "a1"]]);
  });

  for (const [what, text, code] of [
    ["a figure without a digest", '::: figure {#fig-a media="image/png"}\n:::\n', "manuscript_syntax"],
    ["a short digest", '::: figure {#fig-a sha256="abc" media="image/png"}\n:::\n', "manuscript_syntax"],
    ["a width that is no percentage", `::: figure {#fig-a sha256="${DIGEST}" media="image/png" width="3in"}\n:::\n`, "manuscript_syntax"],
    ["an unknown figure attribute", `::: figure {#fig-a sha256="${DIGEST}" media="image/png" src="a.png"}\n:::\n`, "manuscript_unsupported"],
    ["a table ID of the wrong kind", "::: table {#fig-a}\n| a |\n|---|\n:::\n", "manuscript_syntax"],
    ["alternatives without an ID", '::: alternatives {lang="fr"}\n:::\n', "manuscript_unsupported"],
    ["an unclosed alternatives block", "::: alternatives {#alt-a}\n::: unconverted {id=\"itm-fixture0item0001\"}\n:::\n", "manuscript_syntax"],
    ["alternatives inside alternatives", "::: alternatives {#alt-a}\n::: alternatives {#alt-b}\n:::\n:::\n", "manuscript_unsupported"],
    ["a figure inside a list", "- ::: alternatives {#alt-a}\n  :::\n", "manuscript_unsupported"],
    ["a table inside a quote", "> ::: table {#tbl-a}\n> | a |\n> |---|\n> :::\n", "manuscript_unsupported"],
    ["a stray closing fence", ":::\n", "manuscript_unsupported"],
    ["a cross-reference with another form", '[](#sec-a){.ref form="title"}\n', "manuscript_syntax"],
    ["an index entry without a term", '[]{.index sub="x"}\n', "manuscript_syntax"],
    ["an index entry with an unknown attribute", '[]{.index term="x" page="2"}\n', "manuscript_unsupported"],
  ] as const) {
    test(`${what} is refused`, () => {
      expect(read(text).problems.map((p) => p.code)).toEqual([code]);
    });
  }
});
