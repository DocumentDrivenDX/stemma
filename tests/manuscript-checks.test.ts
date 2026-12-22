// The checks over a project's manuscript files (CONTRACT-002 C, "Reading the
import { describe, expect, test } from "bun:test";
import {
  CURRENCY_TOKENS,
  dependants,
  KEYED_FROM,
  planAnnotation,
  recordStates,
  renderReport,
  type Result,
  runChecks,
} from "@stemma/core";
import { canonical, type Corpus, loadCorpus, sha256 } from "@stemma/records";
import { dataIdentity } from "@stemma/graph";
import {
  AT,
  citation,
  content,
  OTHER,
  project,
  type Page,
  type Rec,
  standard,
  VOLUME,
} from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const bytes = (text: string) => new TextEncoder().encode(text);

interface Change {
  records?: Rec[];
  listed?: string[];
  files?: Record<string, string>;
  pages?: Page[];
}

function corpus(chapter: string | undefined, change: Change = {}): Corpus {
  const made = content(
    project({
      records: change.records ?? [],
      ...(change.pages === undefined ? {} : { pages: change.pages }),
    }),
  );
  made.settings = {
    path: "stemma.json",
    bytes: bytes(
      canonical({
        schema: "stemma.project/0",
        format: 0,
        project_id: "sourceviewtest",
        ...(change.listed ? { bibliography_include: change.listed } : {}),
      }),
    ),
  };
  const files = {
    ...(chapter === undefined ? {} : { [PATH]: chapter }),
    ...change.files,
  };
  made.manuscript = Object.entries(files).map(([path, text]) => ({
    path,
    bytes: bytes(text),
  }));
  return loadCorpus(made);
}

const run = (c: Corpus) => runChecks(c, {}).body;
const of = (results: Result[], check: string) =>
  results.filter((r) => r.check === check);
const verdicts = (results: Result[], check: string) =>
  of(results, check).map((r) => [r.outcome, r.reason_code]);
const open = (results: Result[]) =>
  results
    .filter(
      (r) =>
        r.open &&
        !r.check.startsWith("meta.") &&
        r.check !== "source.footnotes",
    )
    .map((r) => [r.check, r.reason_code]);
const value = (result: Result, name: string) =>
  result.evidence.find((e) => e.name === name)?.value;

describe("quotations in a chapter file", () => {
  test("a right quotation on the right page passes every citation check, none left unrun", () => {
    const body = run(
      corpus(
        `# A chapter\n\nOne survey says "nothing more is known".[@volume1850 page="2"]\n`,
      ),
    );
    for (const check of [
      "cite.key",
      "source.held",
      "quote.present",
      "quote.page",
      "locator.extent",
      "source.changed",
    ]) {
      expect([check, ...verdicts(body.results, check)]).toEqual([
        check,
        ["pass", undefined],
      ]);
    }
    expect(body.not_run).toEqual([]);
    expect(open(body.results)).toEqual([]);
  });

  test("a wrong quotation fails, naming the file and line, with both texts", () => {
    const body = run(
      corpus(
        `# A chapter\n\nOne survey says "nothing more was known".[@volume1850 page="2"]\n`,
      ),
    );
    expect(open(body.results)).toEqual([["quote.present", "near_match"]]);
    const found = body.results.find((r) => r.check === "quote.present")!;
    expect(found.subject).toBe(PATH);
    expect(value(found, "manuscript_position")).toBe(
      `${PATH}, line 3, column 17`,
    );
    expect(value(found, "cited_text")).toBe("nothing more was known");
    expect(value(found, "source_passage")).toBe("nothing more is known");
    expect(found.sentence?.text).toBe(
      'One survey says "nothing more was known".',
    );
    expect(body.label).toBe("open_findings");
    expect(renderReport(body)).toContain(`${PATH}, line 3, column 17`);
  });

  test("marked spans and block quotes are compared; a quotation on another page fails quote.page", () => {
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `It calls them [few]{.quote cite="2"} and the reef old.[@volume1850 page="1"; @volume1850 page="3"]`,
          "",
          "It ends:",
          "",
          '> The islets were few.[@volume1850 page="2"]',
          "",
        ].join("\n"),
      ),
    );
    expect(verdicts(results, "quote.present")).toEqual([
      ["pass", undefined],
      ["pass", undefined],
    ]);
    const pages = of(results, "quote.page").map((r) => [
      r.reason_code,
      value(r, "cited_text"),
    ]);
    expect(pages).toContainEqual([undefined, "few"]);
    expect(pages).toContainEqual(["wrong_page", "The islets were few."]);
  });

  test("a quotation that no single citation can be given is unverifiable, unless marked not-quote", () => {
    const { results } = run(
      corpus(
        `# A chapter\n\nThe word "lagoon" came late.\n\nThe word ["atoll"]{.not-quote} did not.\n`,
      ),
    );
    expect(verdicts(results, "quote.present")).toEqual([
      ["unverifiable", "unattributed_quotation"],
    ]);
    expect(of(results, "quote.present")[0]).toMatchObject({
      open: true,
      subject: PATH,
    });
  });

  test("a mark with no partner is reported, not skipped", () => {
    const { results } = run(
      corpus(`# A chapter\n\nIt says "nothing more.[@volume1850 page="2"]\n`),
    );
    expect(verdicts(results, "quote.present")).toEqual([
      ["unverifiable", "unpaired_quote_mark"],
    ]);
    expect(value(of(results, "quote.present")[0]!, "manuscript_position")).toBe(
      `${PATH}, line 3, column 9`,
    );
  });
});

describe("lists, tables, captions, alternatives and cross-references", () => {
  const FIGURE = `::: figure {#fig-reef sha256="${"a".repeat(64)}" media="image/png"}`;

  test("quotations and figures in a list item, a cell and a caption are checked against their own citation", () => {
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          '- It says "nothing more is known".[@volume1850 page="2"]',
          '- It says "nothing more was known".[@volume1850 page="2"]',
          "",
          "::: table {#tbl-reef}",
          "| What it says |",
          "|---|",
          '| "The islets were few."[@volume1850 page="2"] |',
          ":::",
          "",
          FIGURE,
          'It counts 731 islets.[@volume1850 page="2"]',
          ":::",
          "",
          "::: alternatives {#alt-reef}",
          'Another reading: "no such words here".[@volume1850 page="2"]',
          ":::",
          "",
        ].join("\n"),
      ),
    );
    expect(
      Object.fromEntries(
        of(results, "quote.present").map((r) => [
          value(r, "cited_text"),
          r.outcome,
        ]),
      ),
    ).toEqual({
      "nothing more is known": "pass",
      "nothing more was known": "fail",
      "The islets were few.": "pass",
      "no such words here": "fail",
    });
    expect(
      of(results, "quote.page").map((r) => value(r, "cited_text")),
    ).toContain("The islets were few.");
    expect(
      of(results, "number.present").map((r) => [
        value(r, "not_found"),
        r.outcome,
      ]),
    ).toEqual([["731", "fail"]]);
    expect(of(results, "cite.key")).toHaveLength(4 + 1);
  });

  test("a quotation in a cell is not given the citation in the caption", () => {
    const { results } = run(
      corpus(
        [
          "::: table {#tbl-reef}",
          "| What it says |",
          "|---|",
          '| "nothing more is known" |',
          "",
          'From one survey.[@volume1850 page="2"]',
          ":::",
          "",
        ].join("\n"),
      ),
    );
    expect(verdicts(results, "quote.present")).toEqual([
      ["unverifiable", "unattributed_quotation"],
    ]);
  });

  test("a cross-reference to no place, and an ID used twice, are findings that stop no other check", () => {
    const other = "manuscript/chp-bbbbbbbbbbbb.md";
    const { results } = run(
      corpus(
        '# One {#sec-one}\n\nSee [](#sec-two){.ref form="number"} and [](#tbl-lost){.ref form="page"}, then [](#tbl-lost){.ref form="number"}.[@volume1850 page="2"]\n',
        { files: { [other]: "# Two {#sec-two}\n\n## One again {#sec-one}\n" } },
      ),
    );
    const found = of(results, "record.valid").filter((r) => r.open);
    expect(
      found.map((r) => [r.reason_code, r.outcome, r.subject]).sort(),
    ).toEqual([
      ["anchor_repeated", "fail", other],
      ["cross_reference_unresolved", "fail", PATH],
    ]);
    const lost = found.find(
      (r) => r.reason_code === "cross_reference_unresolved",
    )!;
    expect(value(lost, "points_at")).toBe("tbl-lost");
    expect(
      lost.evidence.filter((e) => e.name === "manuscript_position"),
    ).toHaveLength(2);
    expect([lost.message, lost.why, lost.suggestions[0]].every(Boolean)).toBe(
      true,
    );
    expect(verdicts(results, "cite.key")).toEqual([["pass", undefined]]);
  });

  test("while a chapter file cannot be read, a target found in none is not called missing", () => {
    const { results } = run(
      corpus('See [](#sec-elsewhere){.ref form="number"}.\n', {
        files: { "manuscript/chp-bbbbbbbbbbbb.md": "<br>\n" },
      }),
    );
    expect(
      of(results, "record.valid")
        .filter((r) => r.open)
        .map((r) => [r.reason_code, r.outcome])
        .sort(),
    ).toEqual([
      ["cross_reference_unread", "unverifiable"],
      ["manuscript_unsupported", "unverifiable"],
    ]);
  });
});

describe("footnotes and endnotes", () => {
  const text = (labels: string[]) => {
    const [alone, right, wrong, loose] = labels;
    return [
      "# A chapter",
      "",
      `[One survey was made.[^${alone}]]{.claim ids="clm-fixture0claim001"} A second followed.[^${right}] A third did not.[^${wrong}] A word stayed.[^${loose}]`,
      "",
      `[^${alone}]: [@volume1850 page="94"]; [@nobody1850].`,
      `[^${right}]: It says "nothing more is known" of 47 islets.[@volume1850 page="2" id="cit-takenover0001"]`,
      `[^${wrong}]: It says "nothing more was known".[@volume1850 page="2"]`,
      `[^${loose}]: The word "lagoon" came late, and "atoll later.`,
      "",
    ].join("\n");
  };
  const footnotes = text(["aaa1", "aaa2", "aaa3", "aaa4"]);
  const endnotes = text(["en-1", "en-2", "en-3", "en-4"]);
  const mixed = text(["aaa1", "en-2", "aaa3", "en-4"]);
  const listed = { listed: [VOLUME, OTHER] };

  /** A finding on an unpaired mark is tied to its line as written, label included. */
  const comparable = (results: Result[]) =>
    results.map((r) =>
      r.reason_code === "unpaired_quote_mark"
        ? {
            ...r,
            locus: "",
            finding_key: "",
            fingerprint: "",
            [KEYED_FROM]: [],
          }
        : r,
    );

  test("every check gives an endnote the result it gives a footnote", () => {
    const foot = run(corpus(footnotes, listed));
    // The comparison would mean little if the notes were not read.
    const found = open(foot.results);
    for (const expected of [
      ["cite.key", "key_unknown"],
      ["locator.extent", "outside_page_map"],
      ["quote.present", "near_match"],
      ["quote.present", "unattributed_quotation"],
      ["quote.present", "unpaired_quote_mark"],
      ["number.present", "figure_absent"],
      ["record.valid", "reference_dangling"],
    ]) {
      expect(found).toContainEqual(expected);
    }
    for (const chapter of [endnotes, mixed]) {
      const body = run(corpus(chapter, listed));
      expect(comparable(body.results)).toEqual(comparable(foot.results));
      expect([body.not_run, body.unreviewed, body.summary, body.label]).toEqual(
        [foot.not_run, foot.unreviewed, foot.summary, foot.label],
      );
    }
  });
});

describe("citations in a chapter file", () => {
  test("unknown and unbound keys, a source with no text, and a page outside the source", () => {
    const record = {
      schema: "stemma.record/0",
      id: "cit-takenover0001",
      kind: "citation",
      created: { at: AT, by: { kind: "software", name: "takeover" } },
      intake: "raw",
      as_found: "(Nobody 1850)",
    };
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          "One.[@nobody1850]",
          "",
          `Two.[@? id="cit-takenover0001"]`,
          "",
          "Three.[@other1850]",
          "",
          `Four.[@volume1850 page="94"]`,
          "",
        ].join("\n"),
        { records: [record] },
      ),
    );
    expect(
      of(results, "cite.key")
        .filter((r) => r.open)
        .map((r) => r.reason_code)
        .sort(),
    ).toEqual(["key_unbound", "key_unknown"]);
    const unbound = results.find((r) => r.reason_code === "key_unbound")!;
    expect([unbound.subject, value(unbound, "as_found")]).toEqual([
      "cit-takenover0001",
      "(Nobody 1850)",
    ]);
    expect(
      of(results, "source.held")
        .filter((r) => r.open)
        .map((r) => [r.reason_code, r.source]),
    ).toEqual([["no_source_file", OTHER]]);
    const outside = of(results, "locator.extent").find((r) => r.open)!;
    expect([outside.reason_code, value(outside, "locator")]).toEqual([
      "outside_page_map",
      "page 94",
    ]);
  });

  test("figures are looked for in the cited source, outside quotations and block quotes", () => {
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `It counted 47 islets.[@volume1850 page="3"]`,
          "",
          `It is dated "in 12 months".[@volume1850 page="3"]`,
          "",
          "> There were 58 of them.[@volume1850]",
          "",
          'It lists 63 and 64.[@volume1850 page="1"; @volume1850 page="2"]',
          "",
          "Both give 81.[@volume1850; @other1850]",
          "",
        ].join("\n"),
      ),
    );
    expect(
      of(results, "number.present")
        .map((r) => [r.reason_code, value(r, "figures"), r.open])
        .sort(),
    ).toEqual([
      ["figure_absent", "47", true],
      ["figure_absent", "63, 64", true],
      ["several_citations", "81", false],
      ["several_citations", "81", false],
    ]);
  });

  test("a figure counts in the source unless a letter stands against it, save a whole currency code or abbreviation", () => {
    const held: Page[] = [
      {
        label: "1",
        blocks: [
          {
            role: "paragraph",
            content:
              "It ran 37km, cost $37m, weighed 37kg, spent US$37, paid USD37, owed Rs37, ran on its 37th day, lasted 37a turns, reached 37per cent, and 約37人 came.",
          },
        ],
      },
    ];
    const cited = run(
      corpus(
        [
          "# A chapter",
          "",
          `The survey counted 37 sites.[@volume1850 page="1"]`,
          "",
        ].join("\n"),
        { pages: held, records: [] },
      ),
    );
    expect(verdicts(cited.results, "number.present")).toEqual([
      ["pass", undefined],
    ]);
  });

  test("a figure written against a letter that is not a whole currency code is another token, and digit boundaries still hold", () => {
    const pages: Page[] = [
      {
        label: "1",
        blocks: [
          {
            role: "paragraph",
            content:
              "Lot A37 was stored, the scan read XUSD37, and the tally reached 137.",
          },
        ],
      },
    ];
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `The survey counted 37 sites.[@volume1850 page="1"]`,
          "",
        ].join("\n"),
        { pages, records: [] },
      ),
    );
    expect(
      of(results, "number.present").map((r) => [
        value(r, "not_found"),
        r.outcome,
        r.reason_code,
      ]),
    ).toEqual([["37", "fail", "figure_absent"]]);
  });

  test("the known currency codes are the whole ISO 4217 plus the withdrawn codes a source may still write, and Rs", () => {
    // Every current code of ISO 4217 (as /usr/share/iso-codes/json/iso_4217.json lists them), the
    // withdrawn codes kept on purpose (ANG, BGN, COV, HRK, ZWL), and Rs. A code that drops out fails
    // here; TZD was never a code and stays out.
    const expected = [
      "AED",
      "AFN",
      "ALL",
      "AMD",
      "ANG",
      "AOA",
      "ARS",
      "AUD",
      "AWG",
      "AZN",
      "BAM",
      "BBD",
      "BDT",
      "BGN",
      "BHD",
      "BIF",
      "BMD",
      "BND",
      "BOB",
      "BOV",
      "BRL",
      "BSD",
      "BTN",
      "BWP",
      "BYN",
      "BZD",
      "CAD",
      "CDF",
      "CHE",
      "CHF",
      "CHW",
      "CLF",
      "CLP",
      "CNY",
      "COP",
      "COU",
      "COV",
      "CRC",
      "CUP",
      "CVE",
      "CZK",
      "DJF",
      "DKK",
      "DOP",
      "DZD",
      "EGP",
      "ERN",
      "ETB",
      "EUR",
      "FJD",
      "FKP",
      "GBP",
      "GEL",
      "GHS",
      "GIP",
      "GMD",
      "GNF",
      "GTQ",
      "GYD",
      "HKD",
      "HNL",
      "HRK",
      "HTG",
      "HUF",
      "IDR",
      "ILS",
      "INR",
      "IQD",
      "IRR",
      "ISK",
      "JMD",
      "JOD",
      "JPY",
      "KES",
      "KGS",
      "KHR",
      "KMF",
      "KPW",
      "KRW",
      "KWD",
      "KYD",
      "KZT",
      "LAK",
      "LBP",
      "LKR",
      "LRD",
      "LSL",
      "LYD",
      "MAD",
      "MDL",
      "MGA",
      "MKD",
      "MMK",
      "MNT",
      "MOP",
      "MRU",
      "MUR",
      "MVR",
      "MWK",
      "MXN",
      "MXV",
      "MYR",
      "MZN",
      "NAD",
      "NGN",
      "NIO",
      "NOK",
      "NPR",
      "NZD",
      "OMR",
      "PAB",
      "PEN",
      "PGK",
      "PHP",
      "PKR",
      "PLN",
      "PYG",
      "QAR",
      "RON",
      "RSD",
      "RUB",
      "RWF",
      "Rs",
      "SAR",
      "SBD",
      "SCR",
      "SDG",
      "SEK",
      "SGD",
      "SHP",
      "SLE",
      "SOS",
      "SRD",
      "SSP",
      "STN",
      "SVC",
      "SYP",
      "SZL",
      "THB",
      "TJS",
      "TMT",
      "TND",
      "TOP",
      "TRY",
      "TTD",
      "TWD",
      "TZS",
      "UAH",
      "UGX",
      "USD",
      "USN",
      "UYI",
      "UYU",
      "UYW",
      "UZS",
      "VED",
      "VES",
      "VND",
      "VUV",
      "WST",
      "XAD",
      "XAF",
      "XAG",
      "XAU",
      "XBA",
      "XBB",
      "XBC",
      "XBD",
      "XCD",
      "XCG",
      "XDR",
      "XOF",
      "XPD",
      "XPF",
      "XPT",
      "XSU",
      "XTS",
      "XUA",
      "XXX",
      "YER",
      "ZAR",
      "ZMW",
      "ZWG",
      "ZWL",
    ];
    expect([...CURRENCY_TOKENS].sort()).toEqual(expected.sort());
    expect(CURRENCY_TOKENS.has("TZD")).toBe(false);
  });

  test("an accented letter split into its base letter and combining mark still stands against a figure", () => {
    // this is one token and not the figure 37, as the precomposed é would be.
    const pages: Page[] = [
      {
        label: "1",
        blocks: [
          {
            role: "paragraph",
            content: "The shelf read caf\u0065\u030137 and nothing else.",
          },
        ],
      },
    ];
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `The survey counted 37 sites.[@volume1850 page="1"]`,
          "",
        ].join("\n"),
        { pages },
      ),
    );
    expect(
      of(results, "number.present").map((r) => [
        value(r, "not_found"),
        r.outcome,
        r.reason_code,
      ]),
    ).toEqual([["37", "fail", "figure_absent"]]);
  });

  test("page placement reads only occurrences that count as the figure, not tokens written against it", () => {
    // citation fails the cited page. Without the filter over placed hits, A37 would place the figure.
    const pages: Page[] = [
      {
        label: "1",
        blocks: [{ role: "paragraph", content: "The reef was old." }],
      },
      {
        label: "2",
        blocks: [
          { role: "paragraph", content: "The survey recorded 37 sites." },
        ],
      },
      {
        label: "3",
        blocks: [
          { role: "paragraph", content: "Lot A37 was stored in the hold." },
        ],
      },
    ];
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `The survey counted 37 sites.[@volume1850 page="3"]`,
          "",
        ].join("\n"),
        { pages },
      ),
    );
    expect(
      of(results, "number.present").map((r) => [
        value(r, "figures"),
        r.outcome,
        r.reason_code,
      ]),
    ).toEqual([["37", "fail", "figure_on_wrong_page"]]);
    const wrong = of(results, "number.present").find(
      (r) => r.reason_code === "figure_on_wrong_page",
    )!;
    expect(value(wrong, "found_on")).toBe("printed page 2 (index 1)");
  });

  test("a figure cited at the page that holds it passes; one held only on another page fails the cited page", () => {
    const pages: Page[] = [
      {
        label: "1",
        blocks: [{ role: "paragraph", content: "The reef was old." }],
      },
      {
        label: "2",
        blocks: [
          { role: "paragraph", content: "The islets were few." },
          {
            role: "footnote",
            label: "1",
            content: "1 The survey recorded 70 sites.",
          },
        ],
      },
      {
        label: "3",
        blocks: [
          {
            role: "paragraph",
            content: "80 machines were listed in the appendix.",
          },
        ],
      },
    ];
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `The retry took 80 ms.[@volume1850 page="3"]`,
          "",
          `The retry took 80 ms.[@volume1850 page="2"]`,
          "",
          `The retry took 80 ms.[@volume1850 page="9"]`,
          "",
          `The retry took 80 ms.[@volume1850 page="2"] and [@volume1850 page="3"]`,
          "",
          `The retry took 80 ms.[@volume1850 page="3"] and [@volume1850 page="2"]`,
          "",
          `The survey recorded 70 sites.[@volume1850 page="2"]`,
          "",
        ].join("\n"),
        { pages },
      ),
    );
    expect(
      of(results, "number.present")
        .map((r) => [value(r, "figures"), r.outcome, r.reason_code])
        .sort(),
    ).toEqual([
      ["70", "pass", undefined],
      ["80", "fail", "figure_on_wrong_page"],
      ["80", "pass", undefined],
      ["80", "pass", undefined],
      ["80", "pass", undefined],
      ["80", "pass", undefined],
    ]);
    // The failure names the figure and the page it was found on; a page no part carries degrades to presence alone.
    const wrong = of(results, "number.present").find(
      (r) => r.reason_code === "figure_on_wrong_page",
    )!;
    expect(value(wrong, "wrong_page")).toBe("80");
    expect(value(wrong, "found_on")).toBe("printed page 3 (index 2)");
  });

  test("a figure whose cited pages cannot all be placed falls back to presence, even beside an unlabelled page", () => {
    // Page 99 is in no part, so it may hold the figure; page 3 and the unlabelled page both do not settle it.
    const pages: Page[] = [
      {
        label: "1",
        blocks: [{ role: "paragraph", content: "The reef was old." }],
      },
      {
        label: "2",
        blocks: [{ role: "paragraph", content: "The islets were few." }],
      },
      {
        label: "3",
        blocks: [
          {
            role: "paragraph",
            content: "80 machines were listed in the appendix.",
          },
        ],
      },
      {
        blocks: [
          {
            role: "paragraph",
            content: "80 more machines appeared in the plates.",
          },
        ],
      },
    ];
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          `The retry took 80 ms.[@volume1850 page="2"] and [@volume1850 page="99"]`,
          "",
          `The retry took 80 ms.[@volume1850 page="99"]`,
          "",
        ].join("\n"),
        { pages },
      ),
    );
    expect(
      of(results, "number.present").map((r) => [
        value(r, "figures"),
        r.outcome,
        r.reason_code,
      ]),
    ).toEqual([
      ["80", "pass", undefined],
      ["80", "pass", undefined],
    ]);
  });

  test("a cited element that cannot be listed into pages keeps its uncertainty beside a placed one", () => {
    // "1\u2013150" runs to a hundred and fifty pages and "I\u2013xiv" mixes two numbering styles. Either may hold the figure.
    const pages: Page[] = [
      {
        label: "1",
        blocks: [{ role: "paragraph", content: "The reef was old." }],
      },
      {
        label: "2",
        blocks: [{ role: "paragraph", content: "The islets were few." }],
      },
      {
        label: "3",
        blocks: [
          {
            role: "paragraph",
            content: "80 machines were listed in the appendix.",
          },
        ],
      },
    ];
    const cases: [string, string[]][] = [
      ["alpha", ["2", "1\u2013150"]],
      ["bravo", ["1\u2013150", "2"]],
      ["charlie", ["2", "I\u2013xiv"]],
      ["delta", ["3", "2"]],
      ["echo", ["2"]],
    ];
    const { results } = run(
      corpus(
        [
          "# A chapter",
          "",
          ...cases.flatMap(([name, values]) => [
            `The ${name} took 80 ms.[${values.map((v) => `@volume1850 page="${v}"`).join("; ")}]`,
            "",
          ]),
        ].join("\n"),
        { pages },
      ),
    );
    const seen = Object.fromEntries(
      of(results, "number.present").map((r) => [
        r.sentence?.text.split(" ")[1],
        [value(r, "figures"), r.outcome, r.reason_code],
      ]),
    );
    expect(seen).toEqual({
      alpha: ["80", "pass", undefined],
      bravo: ["80", "pass", undefined],
      charlie: ["80", "pass", undefined],
      delta: ["80", "pass", undefined],
      echo: ["80", "fail", "figure_on_wrong_page"],
    });
  });

  test("a source cited only in the manuscript is not uncited; one cited nowhere is", () => {
    const { results } = run(
      corpus(`# A chapter\n\nOne.[@volume1850]\n`, { listed: [VOLUME, OTHER] }),
    );
    expect(
      of(results, "bib.uncited")
        .map((r) => [r.source, r.outcome, r.reason_code])
        .sort(),
    ).toEqual(
      [
        [OTHER, "fail", "not_cited"],
        [VOLUME, "pass", undefined],
      ].sort(),
    );
  });

  test("a citation record is history: its old key, quotation and locator are not checked", () => {
    const { one } = standard();
    const old = citation("cit-onepage00001", one, {
      key: "gone1850",
      quotation: "words since rewritten",
      locator: { label: "page", value: "94" },
    });
    delete old.passage;
    const written = `# A chapter\n\nIt says "nothing more is known".[@volume1850 page="2" id="cit-onepage00001"]\n`;
    expect(open(run(corpus(written, { records: [old] })).results)).toEqual([]);
    const without = run(corpus(undefined, { records: [old] })).results;
    expect(of(without, "cite.key").map((r) => r.reason_code)).toEqual([
      "key_unknown",
    ]);
  });

  test("a project whose manuscript/ holds no .md file is checked from its records", () => {
    const { one } = standard();
    const records = [one, citation("cit-onepage00001", one)];
    const bare = run(corpus(undefined, { records }));
    const beside = run(
      corpus(undefined, {
        records,
        files: { "manuscript/notes.txt": `"never said".[@nobody]` },
      }),
    );
    const rest = (results: Result[]) =>
      results.filter(
        (r) =>
          r.check !== "coordinate.stray" &&
          r.reason_code !== "manuscript_text_unread",
      );
    expect(rest(beside.results)).toEqual(rest(bare.results));
    expect(
      beside.results
        .filter((r) => r.reason_code === "manuscript_text_unread")
        .map((r) => r.subject),
    ).toEqual(["manuscript/notes.txt"]);
    expect(beside.inputs.profiles).not.toContain("sentence-split/0");
  });
});

describe("finding identity", () => {
  const sentence = `It says "nothing more was known".[@volume1850 page="2"]`;
  const keys = (text: string) =>
    of(run(corpus(text)).results, "quote.present").map((r) => r.finding_key);

  test("edits elsewhere keep a finding's key, and a repeated sentence has its own", () => {
    const before = keys(`# A chapter\n\n${sentence}\n`);
    expect(keys(`# A longer title\n\nA new opening.\n\n${sentence}\n`)).toEqual(
      before,
    );
    const twice = keys(`# A chapter\n\n${sentence}\n\n${sentence}\n`);
    expect(new Set(twice).size).toBe(2);
    expect(twice).toContain(before[0]!);
    expect(
      keys(`# A chapter\n\n${sentence.replace("was", "had been")}\n`),
    ).not.toEqual(before);
  });

  test("a person's dismissal binds the sentence and source, and ends when the sentence changes", () => {
    const text = `# A chapter\n\n${sentence}\n`;
    const found = of(run(corpus(text)).results, "quote.present")[0]!;
    const note = planAnnotation(corpus(text), run(corpus(text)).results, {
      finding: found.finding_key,
      effect: "dismiss",
      reason: "an invented reason",
      actor: { kind: "person", name: "Author" },
      now: new Date(AT),
      token: () => "annotation0001",
    });
    const records = [JSON.parse(note.text) as Rec];
    const kept = of(
      run(corpus(text, { records })).results,
      "quote.present",
    )[0]!;
    expect([kept.open, kept.annotations.length]).toEqual([false, 1]);
    const edited = of(
      run(corpus(text.replace("It says", "It once said"), { records })).results,
      "quote.present",
    )[0]!;
    expect([edited.open, edited.annotations.length]).toEqual([true, 0]);
  });
});

describe("what a citation rests on", () => {
  const retired = {
    retired: {
      reason: "replaced by a better copy",
      stamp: {
        at: "2026-02-01T00:00:00Z",
        by: { kind: "person", name: "Author" },
      },
    },
  };
  const replaced = (chapter: string, records: Rec[] = []) => {
    const made = content(project({ records, manifest: retired }));
    made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
    return loadCorpus(made);
  };

  test("a citation with a record made before a source file was retired is listed", () => {
    const record = {
      schema: "stemma.record/0",
      id: "cit-takenover0001",
      kind: "citation",
      created: { at: AT, by: { kind: "software", name: "takeover" } },
      intake: "raw",
      key: "volume1850",
    };
    const c = replaced(
      `# A chapter\n\nOne.[@volume1850 id="cit-takenover0001"]\n`,
      [record],
    );
    expect(verdicts(run(c).results, "source.changed")).toEqual([
      ["fail", "depends_on_retired"],
    ]);
    expect(dependants(c).map((d) => [d.subject, d.path, d.source])).toEqual([
      ["cit-takenover0001", PATH, VOLUME],
    ]);
    expect(recordStates(c).records.get("cit-takenover0001")).toContain(
      "open_finding",
    );
  });

  test("a citation with no record says what it could not follow, and is not open for it", () => {
    const found = of(
      run(replaced(`# A chapter\n\nOne.[@volume1850]\n`)).results,
      "source.changed",
    )[0]!;
    expect([
      found.outcome,
      found.reason_code,
      found.open,
      found.coverage_only,
    ]).toEqual(["unverifiable", "retired_text_not_followed", false, true]);
  });

  test("claim spans and citations in the manuscript reach unreviewed records", () => {
    const claim = {
      schema: "stemma.record/0",
      id: "clm-aaaaaaaaaaaa",
      kind: "claim",
      created: { at: AT, by: { kind: "model", name: "m" } },
      text: "An invented claim.",
    };
    const body = run(
      corpus(
        `# A chapter\n\n[A statement.[@volume1850]]{.claim ids="clm-aaaaaaaaaaaa"}\n`,
        { records: [claim] },
      ),
    );
    expect(body.unreviewed.map((u) => u.record)).toContain("clm-aaaaaaaaaaaa");
    expect(body.unreviewed.map((u) => u.record)).toContain(VOLUME);
  });
});

describe("chapter files and identity", () => {
  test("a Markdown file that cannot be read does not take citation records out of the checks, and the report says what was not read", () => {
    const { one } = standard();
    const wrong = citation("cit-wrongwords001", one, {
      quotation: "\u201cnothing more was known\u201d",
    });
    const body = run(
      corpus(undefined, {
        records: [one, wrong],
        files: {
          "manuscript/chapter-one.md": "# Chapter one\n\nSecret words.\n",
        },
      }),
    );
    expect(verdicts(body.results, "cite.key")).toEqual([["pass", undefined]]);
    expect(
      of(body.results, "quote.present")
        .filter((r) => r.open)
        .map((r) => r.subject),
    ).toEqual(["cit-wrongwords001"]);
    const shown = renderReport(body);
    expect(shown).toContain("MANUSCRIPT FILES NOT READ: 1.");
    expect(shown).toContain(
      "manuscript/chapter-one.md: a chapter file is named",
    );
    expect(shown).toContain(
      "1 citation record(s) that no chapter file read here names are checked as recorded",
    );
    expect(shown).not.toContain("Secret");
  });

  test("while a file is unread, records of a chapter that was read stay history, and none shows a source as cited", () => {
    const { one } = standard();
    const orphan = citation("cit-orphanrecord1", one, {
      key: "oldkey1850",
      document_position: `${CHAPTER}:9:1`,
    });
    const only = citation("cit-onlyrecord001", one, {
      key: "other1850",
      document_position: `${CHAPTER}:10:1`,
    });
    const elsewhere = citation("cit-elsewhere0001", one, {
      key: "other1850",
      document_position: "chapter-two:1:1",
    });
    const read = "# A chapter\n\nOne.[@volume1850]\n";
    const files = { "manuscript/chapter-two.md": "# Two\n" };
    const body = run(
      corpus(read, { records: [one, orphan, only], files, listed: [OTHER] }),
    );
    expect(of(body.results, "cite.key").map((r) => r.outcome)).toEqual([
      "pass",
    ]);
    expect(verdicts(body.results, "bib.uncited")).toEqual([
      ["unverifiable", "manuscript_unreadable"],
    ]);
    // A record of another file is checked, and still does not show its source as cited.
    const stood = run(
      corpus(read, { records: [one, elsewhere], files, listed: [OTHER] }),
    );
    expect(of(stood.results, "cite.key")).toHaveLength(2);
    expect(verdicts(stood.results, "bib.uncited")).toEqual([
      ["unverifiable", "manuscript_unreadable"],
    ]);
  });

  test("an unread text or word processor file keeps the project from being checked clean; a picture does not", () => {
    for (const [name, open] of [
      ["notes.txt", true],
      ["chapter.docx", true],
      ["chapter.markdown", true],
      ["reef.png", false],
    ] as const) {
      for (const chapter of [undefined, "# A chapter\n\nOne.[@volume1850]\n"]) {
        const body = run(
          corpus(chapter, { files: { [`manuscript/${name}`]: "invented" } }),
        );
        const found = body.results.find(
          (r) =>
            r.check === "record.valid" && r.subject === `manuscript/${name}`,
        )!;
        expect([name, found.open]).toEqual([name, open]);
        if (open) expect(body.label).toBe("open_findings");
        expect(renderReport(body)).toContain(`manuscript/${name}`);
      }
    }
  });

  test("with every chapter file read, a record no chapter names stays history", () => {
    const { one } = standard();
    const old = citation("cit-historyonly01", one, { key: "nobody1850" });
    const body = run(
      corpus("# A chapter\n\nOne.[@volume1850]\n", { records: [one, old] }),
    );
    expect(of(body.results, "cite.key").map((r) => r.outcome)).toEqual([
      "pass",
    ]);
    expect(renderReport(body)).not.toContain("MANUSCRIPT FILES NOT READ");
  });

  test("a refused chapter is reported with its place and no manuscript text; the others are checked", () => {
    const other = "chp-bbbbbbbbbbbb";
    const { results } = run(
      corpus(`# A chapter\n\nSecret words <br>.\n`, {
        listed: [VOLUME],
        files: {
          [`manuscript/${other}.md`]: "# Another\n\nOne.[@nobody1850]\n",
          "manuscript/draft.txt": "loose",
        },
      }),
    );
    const refused = results.find(
      (r) => r.reason_code === "manuscript_unsupported",
    )!;
    expect([refused.check, refused.outcome, refused.open]).toEqual([
      "record.valid",
      "unverifiable",
      true,
    ]);
    expect(JSON.stringify(refused)).not.toContain("Secret");
    expect(
      results.find((r) => r.reason_code === "manuscript_text_unread"),
    ).toMatchObject({ subject: "manuscript/draft.txt", open: true });
    expect(verdicts(results, "cite.key")).toEqual([["fail", "key_unknown"]]);
    expect(verdicts(results, "bib.uncited")).toEqual([
      ["unverifiable", "manuscript_unreadable"],
    ]);
  });

  test("a citation or claim ID that names no record is a dangling reference", () => {
    const { results } = run(
      corpus(
        `# A chapter\n\n[One.[@volume1850 id="cit-missing000001"]]{.claim ids="clm-missing000001"}\n`,
      ),
    );
    expect(
      results
        .filter((r) => r.reason_code === "reference_dangling")
        .map((r) => value(r, "points_at"))
        .sort(),
    ).toEqual(["cit-missing000001", "clm-missing000001"]);
  });

  test("a finding on a citation with no record in effect is a state of its chapter's record", () => {
    const chapter: Rec = {
      schema: "stemma.record/0",
      id: CHAPTER,
      kind: "chapter",
      created: { at: AT, by: { kind: "person", name: "Author" } },
      title: "A chapter",
      order: 1,
      matter: "body",
      manuscript_path: PATH,
    };
    // One citation names no record, and one names a record that is not there. Both have unknown keys.
    for (const text of [
      "One.[@nobody1850]",
      `One.[@nobody1850 id="cit-missing000001"]`,
    ]) {
      const written = `# A chapter\n\n${text}\n`;
      const made = corpus(written, { records: [chapter] });
      expect(
        of(run(made).results, "cite.key").map((r) => r.reason_code),
      ).toEqual(["key_unknown"]);
      expect(recordStates(made).records.get(CHAPTER)).toEqual(["open_finding"]);
      // With no chapter record there is nothing to give the state to.
      expect(recordStates(corpus(written)).records.has(CHAPTER)).toBe(false);
    }
    expect(
      recordStates(
        corpus(`# A chapter\n\nNothing is cited.\n`, { records: [chapter] }),
      ).records.has(CHAPTER),
    ).toBe(false);
  });

  test("chapter files are inputs of the report and of the data identity", () => {
    const one = corpus("# A chapter\n\nOne.\n");
    const two = corpus("# A chapter\n\nTwo.\n");
    expect(run(one).inputs.manuscript).toEqual([
      { path: PATH, sha256: sha256("# A chapter\n\nOne.\n") },
    ]);
    expect(run(one).inputs.profiles).toContain("sentence-split/0");
    expect(run(two).inputs.manuscript).not.toEqual(run(one).inputs.manuscript);
    expect(dataIdentity(two).data_identity).not.toBe(
      dataIdentity(one).data_identity,
    );
    expect(dataIdentity(two).corpus_digest).toBe(
      dataIdentity(one).corpus_digest,
    );
  });
});
