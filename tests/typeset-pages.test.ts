// Typeset pages without the typesetter or a browser (CONTRACT-006 H;
// CONTRACT-005 J and M, "Typeset pages"; FR-65): which words a linked rendering
// links, what of a build's folder is read, what the server answers and refuses,
// and what an export says of each sentence. All text is invented.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { join } from "node:path";
import { LINKED_PDF, manuscriptOf, type SentencePages, SENTENCES_FILE, sentencePagesOf, sentenceLoci, unavailablePages } from "@stemma/core";
import { dataIdentity, exportGraph, FILES, servedData } from "@stemma/graph";
import { buildBook, SENTENCE_LINK } from "@stemma/publish";
import { canonical, sha256 } from "@stemma/records";
import { answersOf, createSession, listen, type Listening, type Verdict } from "@stemma/server";
import { builtPages, builtPdf } from "../packages/cli/src/built-pages.ts";
import { comparePages } from "../packages/cli/src/linked-pages.ts";
import { snapshotReading } from "../packages/cli/src/snapshot-reading.ts";
import { newNonce, raw, request, requestMac } from "./browse-http.ts";
import { temporary } from "./helpers.ts";
import { AGE, BARE, FIRST, GONE, LONG, typesetCorpus } from "./typeset-fixture.ts";

const corpus = typesetCorpus();
const chapter = manuscriptOf(corpus).chapters[0]!;
const loci = sentenceLoci(chapter);
const identity = dataIdentity(corpus).data_identity;

describe("the linked rendering", () => {
  const linked = buildBook(corpus, "draft", [], new Map(), { linked: true });
  const plain = buildBook(corpus, "draft");
  /** The words linked under each sentence's number, joined. */
  const wordsOf = (typ: string, number: number) => [...typ.matchAll(new RegExp(`#link\\("${SENTENCE_LINK}${number}"\\)\\[#("(?:[^"\\\\]|\\\\.)*");\\];`, "g"))]
    .map((m) => JSON.parse(m[1]!) as string).join("");

  test("links each sentence's own words under one number, and links nothing in a build for print", () => {
    expect(plain.typ).not.toContain(SENTENCE_LINK);
    expect(plain.sentences).toEqual([]);
    for (const [n, sentence] of chapter.sentences.entries()) {
      const number = linked.sentences.findIndex((s) => s.chapter === FIRST && s.sentence === n);
      expect(wordsOf(linked.typ, number).replace(/\s+/g, " "), sentence.text).toBe(chapter.blocks[sentence.block]!.text.slice(sentence.start, sentence.end));
    }
    expect(linked.typ).toContain(`[#${JSON.stringify(LONG)};];`);
  });

  test("sets no hanging punctuation in either rendering, so that a link moves no text", () => {
    for (const typ of [linked.typ, plain.typ]) expect(typ).toContain("#set text(overhang: false)");
  });

  test("lines that differ are named by page, a missing page among them", () => {
    expect(comparePages([["a"], ["b"]], [["a"], ["b"]])).toEqual({ state: "same_lines", pages_differing: [] });
    expect(comparePages([["a"], ["c"], ["d"]], [["a"], ["b"]])).toEqual({ state: "differs", pages_differing: [2, 3] });
  });
});

const PDF = new TextEncoder().encode("%PDF-1.7 invented");
const map = (more: Partial<SentencePages> = {}): SentencePages => ({
  schema: "stemma.sentences/0", mode: "draft", data_identity: identity, stemma: "9.9.9-test", typst: "0.15.1",
  linked_pdf: { file: LINKED_PDF, sha256: sha256(PDF) }, pages: [{ width: 432, height: 648 }], comparison: { state: "same_lines", pages_differing: [] },
  loci: [{ locus: loci[1]!, chapter: FIRST, sentence: chapter.sentences[1]!.sha256, claims: [AGE], citations: [], regions: [{ page: 1, left: 0.1, top: 0.2, width: 0.5, height: 0.02 }] }],
  ...more,
});

describe("what of a build's folder is shown", () => {
  const built = (made: unknown = map(), pdf: Uint8Array = PDF) => {
    const root = temporary();
    mkdirSync(join(root, "build/draft"), { recursive: true });
    writeFileSync(join(root, "build/draft", SENTENCES_FILE), typeof made === "string" ? made : canonical(made as never));
    writeFileSync(join(root, "build/draft", LINKED_PDF), pdf);
    return root;
  };
  const said = (root: string, of = identity) => {
    const answer = builtPages(root, "draft", of, "9.9.9-test");
    return answer.state === "unavailable" ? answer.reason : answer.state;
  };

  test("a build of the data being served, whose PDF is the one its map names", () => {
    const root = built();
    expect(builtPages(root, "draft", identity, "9.9.9-test")).toMatchObject({ state: "ready", pdf_sha256: sha256(PDF), regions: { [loci[1]!]: [{ page: 1 }] } });
    expect(builtPdf(root, "draft", sha256(PDF), identity)).toEqual(Buffer.from(PDF));
    expect(builtPdf(root, "draft", sha256(PDF), "e".repeat(64))).toBeUndefined();
    expect(builtPdf(root, "draft", "0".repeat(64), identity)).toBeUndefined();
    expect(builtPdf(root, "camera-ready", sha256(PDF), identity)).toBeUndefined();
  });

  test("the answer says where sentences lie and nothing of what they state", () => {
    expect(JSON.stringify(builtPages(built(), "draft", identity, "9.9.9-test"))).not.toContain(AGE);
  });

  test("anything else gives no pages, and says why", () => {
    expect(said(temporary())).toBe("no_build");
    expect(said(built(), "e".repeat(64))).toBe("stale");
    expect(said(built(map({ stemma: "0.0.1" })))).toBe("other_version");
    expect(said(built(map({ mode: "camera-ready" })))).toBe("damaged");
    expect(said(built(map(), new TextEncoder().encode("another file")))).toBe("damaged");
    expect(said(built("not JSON"))).toBe("damaged");
  });

  test.skipIf(platform() === "win32")("no link is followed, in a folder's place or a file's", () => {
    const elsewhere = built();
    const root = temporary();
    symlinkSync(join(elsewhere, "build"), join(root, "build"));
    expect(said(root)).toBe("no_build");
    const other = built();
    rmSync(join(other, "build/draft", LINKED_PDF));
    symlinkSync(join(elsewhere, "build/draft", LINKED_PDF), join(other, "build/draft", LINKED_PDF));
    expect(said(other)).toBe("damaged");
    expect(builtPdf(other, "draft", sha256(PDF), identity)).toBeUndefined();
  });

  test("a map is taken only whole, with every region on one of its pages", () => {
    expect(sentencePagesOf(map())).toBeDefined();
    const region = (more: object) => map({ loci: [{ ...map().loci[0]!, regions: [{ ...map().loci[0]!.regions[0]!, ...more }] }] });
    for (const bad of [
      region({ page: 2 }), region({ page: 0 }), region({ left: -0.1 }), region({ width: 40 }), region({ top: "0.1" }),
      map({ schema: "stemma.sentences/1" as never }), map({ data_identity: "x" }), map({ linked_pdf: { file: "../book.pdf" as never, sha256: sha256(PDF) } }),
      map({ pages: [{ width: 0, height: 1 }] }), { ...map(), loci: [{}] }, [], null,
    ]) expect(sentencePagesOf(bad), JSON.stringify(bad)).toBeUndefined();
  });
});

describe("what a snapshot answers", () => {
  const ask = async (reading = snapshotReading(() => corpus, identity)) =>
    answersOf({ ...servedData(corpus, { version: "9.9.9-test" }), reading });
  const result = async (answer: Awaited<ReturnType<typeof ask>>, route: string, body: unknown) => {
    const made = await answer(route, body);
    return { status: made.status, ...(JSON.parse(made.body) as { result?: any; error?: { code: string } }) };
  };

  test("each sentence with the claims its marks give it, and none for a sentence with none", async () => {
    const { result: made } = await result(await ask(), "sentences", {});
    expect(made.sentences.map((s: any) => [s.text.slice(0, 12), s.claims])).toEqual([
      ["The Reef", []], [LONG.slice(0, 12), [AGE]], ["Nothing at a", []], ["The water ov", [BARE, GONE]], ["Another says", []],
    ]);
    expect(made.sentences.map((s: any) => s.locus)).toEqual(loci);
  });

  test("the trace is `record trace`'s, from a sentence and back from a claim", async () => {
    const answer = await ask();
    const forward = (await result(answer, "trace", { from: loci[1] })).result.trace;
    expect(forward.claims).toMatchObject([{ id: AGE, evidence: [{ stance: "supports" }] }]);
    const back = (await result(answer, "trace", { from: AGE })).result.trace;
    expect(back.sentences.map((s: any) => s.locus)).toEqual([loci[1]]);
    expect((await result(answer, "trace", { from: loci[3] })).result.trace.gaps.map((g: any) => g.status).sort()).toEqual(["broken", "missing"]);
    expect((await result(answer, "trace", { from: "clm-nowhere000001" })).result).toEqual({ trace: null });
  });

  test("a body that is not the call's is refused, and files that are no longer the snapshot's answer nothing", async () => {
    const answer = await ask();
    for (const body of [{ from: 3 }, { from: "x".repeat(201) }, {}, { from: AGE, path: "records" }]) expect((await result(answer, "trace", body)).status).toBe(400);
    expect((await result(answer, "sentences", { from: AGE })).status).toBe(400);
    const changed = await ask(snapshotReading(() => typesetCorpus("# Another\n"), identity));
    for (const [route, body] of [["sentences", {}], ["trace", { from: AGE }]] as const) {
      expect(await result(changed, route, body)).toMatchObject({ status: 503, error: { code: "index_stale" } });
    }
  });
});

describe("the server's two calls for pages", () => {
  let server: Listening | undefined;
  afterAll(async () => server?.close());
  const reached: string[] = [];
  const verdict: Verdict = {
    state: "current", data_identity: identity,
    process: { build: async () => ({ data_identity: "", entries: 0, warnings: [] }), identity: async () => "", stop: () => {}, ended: new Promise<void>(() => {}), ask: async () => ({ status: 500, body: "{}" }) },
  };

  test("a request chooses a kind and nothing else; a PDF comes only with its digest, never as a document", async () => {
    const session = createSession();
    server = await listen({
      assets: { html: "", js: "", css: "" }, session, check: async () => verdict,
      typeset: {
        pages: (kind) => (reached.push(`pages ${kind}`), unavailablePages(kind, "no_build", "None.")),
        pdf: (kind, wanted) => (reached.push(`pdf ${kind}`), wanted === sha256(PDF) ? PDF : undefined),
      },
    });
    const nonce = newNonce();
    const redeemed = session.redeem({ method: "POST", path: "/api/session", body: Buffer.from("{}"), nonce, mac: requestMac(session.code, "/api/session", "{}", nonce) });
    const secret = (redeemed as { secret: string }).secret;
    const call = async (path: string, body: string) => {
      const at = newNonce();
      return raw(server!.port, [request("POST", path, [
        ["Host", `127.0.0.1:${server!.port}`], ["Origin", `http://127.0.0.1:${server!.port}`], ["Content-Type", "application/json"], ["X-Stemma-Request", "1"],
        ["X-Stemma-Nonce", at], ["X-Stemma-Mac", requestMac(secret, path, body, at)],
      ], body)]);
    };
    for (const [path, body] of [
      ["/api/pages", '{"kind":"../../records"}'], ["/api/pages", '{"kind":"reviewer"}'], ["/api/pages", '{"kind":"draft","path":"build"}'], ["/api/pages", "{}"],
      ["/api/pages", `{"kind":"draft","sha256":"${sha256(PDF)}"}`], ["/api/pages-pdf", '{"kind":"draft"}'], ["/api/pages-pdf", '{"kind":"draft","sha256":"../book.pdf"}'],
    ] as const) expect((await call(path, body)).status, `${path} ${body}`).toBe(400);
    expect(reached).toEqual([]);

    const pages = await call("/api/pages", '{"kind":"draft"}');
    expect(JSON.parse(pages.body)).toEqual({ data_identity: identity, result: { state: "unavailable", kind: "draft", reason: "no_build", why: "None." } });
    const bytes = await call("/api/pages-pdf", `{"kind":"draft","sha256":"${sha256(PDF)}"}`);
    expect([bytes.status, bytes.body, bytes.headers["content-type"], bytes.headers["content-disposition"], bytes.headers["content-security-policy"]])
      .toEqual([200, new TextDecoder().decode(PDF), "application/octet-stream", 'attachment; filename="original"', "default-src 'none'; sandbox; frame-ancestors 'none'"]);
    expect((await call("/api/pages-pdf", `{"kind":"draft","sha256":"${"0".repeat(64)}"}`)).status).toBe(404);
  });
});

describe("an export's sentence map", () => {
  test("names each sentence by its digest with its claims and citations, no words, and no record left out", () => {
    const text = exportGraph(corpus, { version: "9.9.9-test" }).files.find((f) => f.name === FILES.sentences)!.text;
    const made = JSON.parse(text);
    expect(made.schema).toBe("stemma.export-sentences/0");
    // A build's file of this name has another shape, so neither is read as the other.
    expect(sentencePagesOf(made)).toBeUndefined();
    expect(made.loci.map((l: any) => [l.locus, l.claims])).toEqual([[loci[0], []], [loci[1], [AGE]], [loci[2], []], [loci[3], [BARE]], [loci[4], []]]);
    expect(made.loci[4].citations).toEqual([{ key: "volume1850", locator: { label: "page", value: "2" }, record: "cit-onepage00001" }]);
    expect(text).not.toContain(GONE);
    expect(text).not.toContain("nobody living");
  });
});
