// Fetching web pages again and comparing (FR-99; CONTRACT-002 B2, "Fetching web
// pages again"), and the versions and dates a page or its address states
// (CONTRACT-001 G, "Versions" and "Page dates"). Every page is invented. Nothing
// uses the network: `fetch` is replaced, and addresses are written as numbers
// so that no name is looked up.
import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pageDates } from "@stemma/extract";
import { canonical, untraceableVersion, versionInAddress } from "@stemma/records";
import { ingest } from "../packages/cli/src/ingest.ts";
import { sourceRefetch } from "../packages/cli/src/refetch.ts";
import { type Options, underWriteLock } from "../packages/cli/src/context.ts";
import { Book, bundleCli } from "./sources-book.ts";

bundleCli();

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers each address with a body or a status; an address not named fails like a dead one. */
function fakeFetch(answers: Record<string, string | number>): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const address = String(input);
    asked.push(address);
    const answer = answers[address];
    if (answer === undefined) throw new Error("connection refused");
    return typeof answer === "number" ? new Response("gone", { status: answer }) : new Response(answer);
  }) as unknown as typeof fetch;
  return asked;
}

/** Runs a command in this process, so that the replaced fetch is the one it uses. */
async function inProcess(book: Book, work: (options: Options) => Promise<number>, more: Partial<Options> = {}) {
  const options: Options = { project: book.project, format: "text", actor: "person:author", ...more };
  const write = process.stdout.write;
  let out = "";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    return { code: await underWriteLock(options, () => work(options)), out };
  } finally {
    process.stdout.write = write;
  }
}

const DOCS = "https://203.0.113.1/engine/docs/install.html";
const NEWS = "https://203.0.113.1/engine/news.html";
const OLD = "https://203.0.113.1/engine/old.html";

const page = (head: string, body: string) =>
  `<!doctype html><html><head><title>Invented Engine</title>${head}</head><body><nav><a href="/">Home</a></nav><main>${body}</main></body></html>\n`;

const DOCS_HEAD = `<meta name="ms.date" content="03/04/2026"><meta property="article:published_time" content="2025-11-02T08:00:00Z">`;
const DOCS_BEFORE = page(DOCS_HEAD, `<h1>Installing the engine</h1>
<h2 id="versions">Supported versions</h2><p>The engine runs on releases 16, 17 and 18.</p>
<h2 id="storage">Storage</h2><p>Rows are stored in pages of eight kilobytes.</p>
<h2 id="limits">Limits</h2><p>Each table holds at most one hundred columns.</p>`);
const DOCS_AFTER = page(`<meta name="ms.date" content="03/25/2026"><meta property="article:published_time" content="2025-11-02T08:00:00Z">`, `<h1>Installing the engine</h1>
<h2 id="versions">Supported versions</h2><p>The engine runs on releases 16, 17, 18 and 19.</p>
<h2 id="storage">Storage</h2><p>Rows are stored in pages of eight kilobytes.</p>
<h2 id="tables">Tables</h2><p>A new note comes first.</p><p>Each table holds at most one hundred columns.</p>`);
const NEWS_PAGE = page(`<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","datePublished":"2026-01-20","dateModified":"2026-02-01T10:00:00+01:00"}]}</script>`,
  `<h1>News</h1><p>The engine has a new release.</p>`);
const OLD_PAGE = page("", `<h1>Old notes</h1><p>Nothing here is current.</p>`);

const upstreams = (book: Book): any[] => readdirSync(join(book.project, "records/upstreams")).sort().map((f) => JSON.parse(book.read(`records/upstreams/${f}`)));
const passageIds = (book: Book): string[] => readdirSync(join(book.project, "records/passages")).map((f) => f.replace(/\.json$/, "")).sort();

function capture(book: Book, source: string, words: string): string {
  const found = book.json("passage", "find", "--source", source, words).json.found;
  expect(found.length).toBeGreaterThan(0);
  const made = book.json("passage", "capture", "--address", found[0].address, "--actor", "person:author");
  expect(made.code).toBe(0);
  return made.json.passage;
}

describe("the dates a page states about itself", () => {
  test("each place is read by its rule, with what the page wrote", () => {
    expect(pageDates(DOCS_BEFORE)).toEqual([
      { says: "modified", date: "2026-03-04", written: "03/04/2026", from: "meta_ms_date" },
      { says: "published", date: "2025-11-02", written: "2025-11-02T08:00:00Z", from: "meta_article_published_time" },
    ]);
    expect(pageDates(NEWS_PAGE)).toEqual([
      { says: "published", date: "2026-01-20", written: "2026-01-20", from: "json_ld_date_published" },
      { says: "modified", date: "2026-02-01", written: "2026-02-01T10:00:00+01:00", from: "json_ld_date_modified" },
    ]);
    expect(pageDates(page(`<meta property="article:modified_time" content="2026-04-01"><script type='application/ld+json'>[{"dateModified":"2026-03-01"},{"dateModified":"2026-05-01"}]</script>`, "")))
      .toEqual([
        { says: "modified", date: "2026-04-01", written: "2026-04-01", from: "meta_article_modified_time" },
        { says: "modified", date: "2026-03-01", written: "2026-03-01", from: "json_ld_date_modified" },
      ]);
  });

  test("what is not a day that exists, or not read by a rule, is left out", () => {
    for (const head of [
      `<meta name="ms.date" content="2026-02-30">`, `<meta name="ms.date" content="last Tuesday">`, `<meta property="article:published_time" content="03/04/2026">`,
      `<meta name="date" content="2026-01-01">`, `<script type="application/ld+json">{"datePublished": </script>`,
      `<script type="application/json">{"datePublished":"2026-01-01"}</script>`, `<meta name="ms.date" content="13/01/2026">`,
    ]) expect(pageDates(page(head, "<p>Text.</p>"))).toEqual([]);
    // A date in the text is not metadata.
    expect(pageDates(page("", "<p>Published 2026-01-01.</p>"))).toEqual([]);
  });
});

describe("the tag of a release page is its version", () => {
  test.each([
    ["https://github.com/invented/engine/releases/tag/v1.66.0", "v1.66.0"],
    ["https://github.com/invented/engine/releases/tag/v1.66.0/", "v1.66.0"],
    ["https://www.github.com/invented/engine/releases/tag/engine-2.0", "engine-2.0"],
    ["https://git.example.org/group/sub/engine/-/releases/v3.1.0", "v3.1.0"],
    ["https://github.com/invented/engine/releases/tag/v1.0%2Bbuild", "v1.0+build"],
  ])("%s gives %s", (address, version) => {
    expect(versionInAddress(address)).toEqual({ version, version_basis: "release_tag_address" });
    expect(untraceableVersion(version, "release_tag_address", address)).toBe(false);
  });

  test.each([
    "https://github.com/invented/engine/releases",
    "https://github.com/invented/engine/releases/latest",
    "https://github.com/invented/engine/releases/tag/",
    "https://github.com/invented/engine/releases/tag/v1/notes",
    "https://github.com/invented/engine/releases/tag/release%2F1.0",
    "https://github.com/invented/engine/tree/v1.66.0",
    "https://docs.example.org/engine/releases/tag/v1.0.0",
  ])("%s gives nothing", (address) => {
    expect(versionInAddress(address)).toBeUndefined();
  });
});

describe("source refetch", () => {
  test("a changed page is captured beside the old one, and each page and passage is reported", async () => {
    const book = new Book();
    const docs = book.source("enginedocs", { title: { value: "Installing the engine" }, issued: { edtf: "2025-11" } });
    const news = book.source("enginenews", { title: { value: "News" } });
    const old = book.source("engineold", { title: { value: "Old notes" } });
    fakeFetch({ [DOCS]: DOCS_BEFORE, [NEWS]: NEWS_PAGE, [OLD]: OLD_PAGE });
    const plan = book.file("plan.json", JSON.stringify({ captures: [{ source: docs, url: DOCS }, { source: news, url: NEWS }, { source: old, url: OLD }] }));
    const ingested = await inProcess(book, (o) => ingest(o, () => 0), { plan, fetch: true, full: true });
    expect(ingested.code).toBe(0);
    expect(ingested.out).toContain('enginedocs: page date modified 2026-03-04 (read by script from the page\'s ms.date meta element, written "03/04/2026")');
    const first = upstreams(book);
    expect(first.find((u) => u.source === news).page_dates.map((d: any) => d.from)).toEqual(["json_ld_date_published", "json_ld_date_modified"]);
    expect(first.find((u) => u.source === old).page_dates).toBeUndefined();

    const kept = capture(book, docs, "Rows are stored in pages of eight kilobytes.");
    const moved = capture(book, docs, "Each table holds at most one hundred columns.");
    const changed = capture(book, docs, "The engine runs on releases 16, 17 and 18.");
    const before = book.check();

    // An older capture recorded no dates: the same bytes give them now.
    const newsRecord = first.find((u) => u.source === news);
    const { page_dates: _dropped, ...undated } = newsRecord;
    writeFileSync(join(book.project, `records/upstreams/${newsRecord.id}.json`), canonical(undated));

    fakeFetch({ [DOCS]: DOCS_AFTER, [NEWS]: NEWS_PAGE, [OLD]: 404 });
    const done = await inProcess(book, (o) => sourceRefetch(o, []), { format: "json" });
    expect(done.code).toBe(0);
    const report = JSON.parse(done.out);
    expect(report.schema).toBe("stemma.refetch/0");
    const byKey = Object.fromEntries(report.pages.map((p: any) => [p.key, p]));
    expect(byKey.enginedocs.status).toBe("changed");
    expect(byKey.enginenews.status).toBe("unchanged");
    expect(byKey.enginenews.dates_added).toBe(true);
    expect(byKey.engineold.status).toBe("gone");
    expect(byKey.enginedocs.issued).toBe("2025-11");
    expect(byKey.enginedocs.previous.page_dates[0].date).toBe("2026-03-04");
    expect(byKey.enginedocs.current.page_dates[0].date).toBe("2026-03-25");
    const passages = Object.fromEntries(byKey.enginedocs.passages.map((p: any) => [p.passage, p]));
    expect(passages[kept].status).toBe("same_place");
    expect(passages[moved].status).toBe("elsewhere");
    expect(passages[moved].found).toEqual([passages[moved].found[0]]);
    expect(passages[moved].found[0]).not.toBe(passages[moved].locator);
    expect(passages[changed].status).toBe("not_found");

    // The new capture is beside the old one; the old records are as they were.
    const after = upstreams(book);
    expect(after).toHaveLength(4);
    const fresh = after.find((u) => u.id === byKey.enginedocs.current.upstream);
    expect(fresh).toMatchObject({ source: docs, url: DOCS, page_dates: byKey.enginedocs.current.page_dates });
    expect(after.find((u) => u.id === first.find((f) => f.source === docs).id)).toEqual(first.find((u) => u.source === docs));
    expect(after.find((u) => u.id === newsRecord.id).page_dates).toEqual(newsRecord.page_dates);
    expect(after.find((u) => u.id === newsRecord.id).changed.by).toEqual({ kind: "person", name: "author" });
    expect(passageIds(book)).toEqual([kept, moved, changed].sort());

    // The old passages keep checking as they did.
    const outcomes = (r: typeof before) => r.body.results.filter((x) => [kept, moved, changed].some((p) => x.subject.includes(p) || x.finding_key.includes(p)))
      .map((x) => `${x.check} ${x.subject} ${x.outcome}`).sort();
    expect(outcomes(book.check())).toEqual(outcomes(before));

    // The text report says the same in words.
    fakeFetch({ [DOCS]: DOCS_AFTER, [NEWS]: NEWS_PAGE, [OLD]: 410 });
    const again = await inProcess(book, (o) => sourceRefetch(o, ["enginedocs", "engineold"]));
    expect(again.out).toContain("unchanged: the address gives the bytes of the latest capture");
    expect(again.out).toContain(`latest capture: ${byKey.enginedocs.current.upstream}`);
    expect(again.out).toContain("gone. The address answered 410.");
    expect(again.out).not.toContain("enginenews");
    expect(again.out).toContain("This is a report, not a check");
  });

  test("the words of a changed page and its passages, in the text report", async () => {
    const book = new Book();
    const docs = book.source("enginedocs");
    fakeFetch({ [DOCS]: DOCS_BEFORE });
    await inProcess(book, (o) => ingest(o, () => 0), { plan: book.file("plan.json", JSON.stringify({ captures: [{ source: docs, url: DOCS }] })), fetch: true });
    const changed = capture(book, docs, "The engine runs on releases 16, 17 and 18.");
    fakeFetch({ [DOCS]: DOCS_AFTER });
    const done = await inProcess(book, (o) => sourceRefetch(o, [docs]));
    expect(done.out).toContain("changed: the address gives other bytes");
    expect(done.out).toContain("beside the latest; it replaces nothing");
    expect(done.out).toContain(`passage ${changed} (section “Supported versions”, para. 1): not found in the text the page gives now`);
    expect(done.out).toContain('"The engine runs on releases 16, 17 and 18."');
    expect(done.out).toContain("page dates now: modified 2026-03-25");

    // A refused request is reported and nothing is written.
    const count = upstreams(book).length;
    fakeFetch({});
    const refused = await inProcess(book, (o) => sourceRefetch(o, [docs]));
    expect(refused.out).toContain("not fetched. The request to 203.0.113.1 failed");
    expect(upstreams(book)).toHaveLength(count);
    expect(readFileSync(join(book.project, "stemma.json"), "utf8")).toContain("stemma");
  });
});
