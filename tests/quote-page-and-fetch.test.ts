import { afterEach, describe, expect, mock, test } from "bun:test";
import * as dns from "node:dns/promises";
import { canonical, type Corpus, loadCorpus } from "@stemma/records";
import { SourceTexts, runChecks } from "@stemma/core";
import { FETCH_LIMITS, FETCH_RETRY, fetchBytes, FetchRefused } from "@stemma/workspace";
import { occurrences } from "../packages/core/src/checks/quotes.ts";
import { content, project, type Page, VOLUME } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const bytes = (text: string) => new TextEncoder().encode(text);

function corpus(chapter: string, pages: Page[]): Corpus {
  const made = content(project({ records: [], pages }));
  made.settings = { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", format: 0, project_id: "sourceviewtest" })) };
  made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

describe("quote.page judges every occurrence (CONTRACT-002 D)", () => {
  test("a quotation whose first fifty occurrences stand elsewhere still passes on the cited page", async () => {
    const sentence = "The reef grows slowly.";
    const pages: Page[] = [
      { label: "1", blocks: [{ role: "paragraph", content: Array.from({ length: 50 }, () => sentence).join(" ") }] },
      { label: "2", blocks: [{ role: "paragraph", content: sentence }] },
    ];
    const c = corpus(`# A chapter\n\nOne survey holds "${sentence}"[@volume1850 page="2"]\n`, pages);
    const body = runChecks(c, {}).body;
    const page = body.results.find((r) => r.check === "quote.page")!;
    expect(page.outcome).toBe("pass");
    expect(page.reason_code).toBeUndefined();
  });

  test("judging many occurrences stays linear in the text, not quadratic in the hits", () => {
    const sentence = "The reef grows slowly.";
    const repeat = 4000;
    const pages: Page[] = [{ label: "1", blocks: [{ role: "paragraph", content: Array.from({ length: repeat }, () => sentence).join(" ") }] }];
    const c = corpus("", pages);
    const views = new SourceTexts(c).of(VOLUME).views;
    for (const view of views) for (const stream of ["main", "notes"] as const) view.folded(stream);
    const real = String.prototype.indexOf;
    let scans = 0;
    String.prototype.indexOf = function (this: string, ...args: Parameters<String["indexOf"]>) {
      scans++;
      return real.apply(this, args);
    };
    let found;
    try {
      found = occurrences(views, sentence);
    } finally {
      String.prototype.indexOf = real;
    }
    expect(found).toHaveLength(repeat);
    expect(scans).toBeLessThan(repeat * 3 + 50);
  });
});

describe("quote.page reads a kept hyphen only where the words are not found as printed", () => {
  test("a printed match stops the search, so a hyphen-stripped hit on another page is not counted", () => {
    const pages: Page[] = [
      { label: "5", blocks: [{ role: "paragraph", content: "the well-known fact that reefs grow" }] },
      { label: "12", blocks: [{ role: "paragraph", content: "the wellknown fact that reefs grow" }] },
    ];
    const c = corpus("", pages);
    const views = new SourceTexts(c).of(VOLUME).views;
    const found = occurrences(views, "the well-known fact that reefs grow", ["well-|known"]);
    const labels = found.flatMap((o) => o.view.partsOf(o.stream, o.start, o.end).map((i) => o.view.part(i)?.label));
    expect(labels).toEqual(["5"]);
  });

  test("a quotation nowhere as printed is still read without the hyphen the PDF kept", () => {
    const pages: Page[] = [{ label: "12", blocks: [{ role: "paragraph", content: "the wellknown fact that reefs grow" }] }];
    const c = corpus("", pages);
    const views = new SourceTexts(c).of(VOLUME).views;
    const found = occurrences(views, "the well-known fact that reefs grow", ["well-|known"]);
    expect(found).toHaveLength(1);
  });
});

describe("a kept HTTP status keeps only the start of its body (SEC-013)", () => {
  const realFetch = globalThis.fetch;
  test("a 404 with an endless body answers with 4096 bytes and reads no more of it", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (++pulled > 8) controller.error(new Error("the body was read past the kept start"));
        else controller.enqueue(new Uint8Array(1024).fill(pulled));
      },
    });
    globalThis.fetch = (async () => new Response(body, { status: 404 })) as unknown as typeof fetch;
    try {
      const got = await fetchBytes("https://203.0.113.7/reef.html", "stemma/test");
      expect(got.status).toBe(404);
      expect([...got.bytes]).toHaveLength(4096);
      expect(got.bytes[0]).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a 404 with a small body keeps what it has", async () => {
    globalThis.fetch = (async () => new Response("gone", { status: 404 })) as unknown as typeof fetch;
    try {
      const got = await fetchBytes("https://203.0.113.7/reef.html", "stemma/test");
      expect(got.status).toBe(404);
      expect(new TextDecoder().decode(got.bytes)).toBe("gone");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
describe("a fetch connects to an address that was checked (SEC-013)", () => {
  const realFetch = globalThis.fetch;
  const realDns = { ...dns };
  afterEach(() => {
    globalThis.fetch = realFetch;
    mock.module("node:dns/promises", () => realDns);
  });

  function answerLookups(answer: (host: string, call: number) => string[]): string[] {
    const looked: string[] = [];
    const lookup = async (host: string) => {
      looked.push(host);
      return answer(host, looked.length).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    };
    mock.module("node:dns/promises", () => ({ ...realDns, lookup, default: { ...realDns, lookup } }));
    return looked;
  }

  function answerRequests(answer: (url: string) => Response) {
    const asked: { url: string; host: string | null; serverName: string | undefined }[] = [];
    globalThis.fetch = (async (input: string | URL, init: BunFetchRequestInit) => {
      const tls = init.tls as { serverName?: string } | undefined;
      asked.push({ url: String(input), host: new Headers(init.headers as HeadersInit).get("host"), serverName: tls?.serverName });
      return answer(String(input));
    }) as unknown as typeof fetch;
    return asked;
  }

  test("a name is looked up once, and its checked address is asked under that name", async () => {
    const looked = answerLookups((_, call) => [call === 1 ? "203.0.113.7" : "127.0.0.1"]);
    const asked = answerRequests(() => new Response("reef"));
    const got = await fetchBytes("https://reef.example/a?b=1", "stemma/test");
    expect(looked).toEqual(["reef.example"]);
    expect(asked).toEqual([{ url: "https://203.0.113.7/a?b=1", host: "reef.example", serverName: "reef.example" }]);
    expect(got.url).toBe("https://reef.example/a?b=1");
  });

  test("a redirect to a name with a private address is refused before any request to it", async () => {
    answerLookups((host) => [host === "reef.example" ? "203.0.113.7" : "10.0.0.8"]);
    const asked = answerRequests(() => new Response(null, { status: 302, headers: { location: "https://atoll.example/b" } }));
    await expect(fetchBytes("https://reef.example/a", "stemma/test")).rejects.toThrow(new FetchRefused("atoll.example is a local or private address, which is not fetched."));
    expect(asked.map((request) => request.url)).toEqual(["https://203.0.113.7/a"]);
  });

  test("when one address cannot be reached, the next checked one is asked", async () => {
    answerLookups(() => ["2001:db8::7", "203.0.113.8"]);
    const asked = answerRequests((url) => {
      if (url.includes("[")) throw new Error("connection refused");
      return new Response("reef");
    });
    const got = await fetchBytes("https://reef.example:8443/a", "stemma/test");
    expect(asked).toEqual([
      { url: "https://[2001:db8::7]:8443/a", host: "reef.example:8443", serverName: "reef.example" },
      { url: "https://203.0.113.8:8443/a", host: "reef.example:8443", serverName: "reef.example" },
    ]);
    expect(new TextDecoder().decode(got.bytes)).toBe("reef");
  });
});

describe("a fetch keeps within its limits (SD-002 hostile input limits, SEC-013)", () => {
  const realFetch = globalThis.fetch;
  const realTimeout = AbortSignal.timeout;
  const realWait = FETCH_RETRY.wait;
  afterEach(() => {
    FETCH_RETRY.wait = realWait;
    globalThis.fetch = realFetch;
    AbortSignal.timeout = realTimeout;
  });

  function answerRequests(answer: (url: string, init: RequestInit) => Response): { url: string; signal: AbortSignal | null | undefined }[] {
    const asked: { url: string; signal: AbortSignal | null | undefined }[] = [];
    globalThis.fetch = (async (input: string | URL, init: RequestInit) => {
      asked.push({ url: String(input), signal: init.signal });
      return answer(String(input), init);
    }) as unknown as typeof fetch;
    return asked;
  }
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  const hop = (url: string) => Number(new URL(url).pathname.slice(1));

  test("the limits are the ones SD-002 sets: 200 MiB, 300 seconds and 5 redirects", () => {
    expect(FETCH_LIMITS).toEqual({ bytes: 200 * 1024 * 1024, milliseconds: 300_000, redirects: 5 });
  });

  test(`${FETCH_LIMITS.redirects} redirects are followed, and one more is refused`, async () => {
    const asked = answerRequests((url) => hop(url) < FETCH_LIMITS.redirects ? redirect(`/${hop(url) + 1}`) : new Response("reef"));
    const got = await fetchBytes("https://203.0.113.7/0", "stemma/test");
    expect([got.url, asked.length]).toEqual([`https://203.0.113.7/${FETCH_LIMITS.redirects}`, FETCH_LIMITS.redirects + 1]);

    const looping = answerRequests((url) => redirect(`/${hop(url) + 1}`));
    await expect(fetchBytes("https://203.0.113.7/0", "stemma/test")).rejects.toThrow(new FetchRefused("Too many redirects."));
    expect(looping).toHaveLength(FETCH_LIMITS.redirects + 1);
  });

  function waits(): number[] {
    const seconds: number[] = [];
    FETCH_RETRY.wait = async (s) => {
      seconds.push(s);
    };
    return seconds;
  }
  const outcomes = (...answers: (Response | Error)[]) => answerRequests(() => {
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });

  test("a 503 then a 200 succeeds with exactly two requests, after the fixed delay", async () => {
    const seconds = waits();
    const asked = outcomes(new Response("busy", { status: 503 }), new Response("reef"));
    expect(new TextDecoder().decode((await fetchBytes("https://203.0.113.7/reef", "stemma/test")).bytes)).toBe("reef");
    expect(asked.map((a) => a.url)).toEqual(["https://203.0.113.7/reef", "https://203.0.113.7/reef"]);
    expect(seconds).toEqual([FETCH_RETRY.delay_seconds]);
  });

  test("each of 429, 502, 503 and 504 is asked again, and a 503 twice fails after exactly two requests", async () => {
    waits();
    for (const status of [429, 502, 503, 504]) {
      const asked = answerRequests(() => new Response("busy", { status }));
      await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused(`203.0.113.7 answered ${status}, so nothing was fetched.`));
      expect(asked).toHaveLength(2);
    }
  });

  test("a network error then a 200 succeeds, and two network errors fail after two requests", async () => {
    waits();
    const asked = outcomes(new Error("connection reset"), new Response("reef"));
    expect((await fetchBytes("https://203.0.113.7/reef", "stemma/test")).status).toBe(200);
    expect(asked).toHaveLength(2);
    const failing = outcomes(new Error("connection reset"), new Error("connection reset"), new Error("a third request"));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused("The request to 203.0.113.7 failed: connection reset."));
    expect(failing).toHaveLength(2);
  });

  test("a 404, another status and a refusal by Stemma's own checks are asked once, and no other address is tried", async () => {
    const seconds = waits();
    const asked = answerRequests(() => new Response("gone", { status: 404 }));
    expect((await fetchBytes("https://203.0.113.7/reef", "stemma/test")).status).toBe(404);
    const refused = answerRequests(() => new Response("no", { status: 403 }));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow("answered 403");
    const guarded = answerRequests(() => new Response("never"));
    await expect(fetchBytes("http://203.0.113.7/reef", "stemma/test")).rejects.toThrow(FetchRefused);
    await expect(fetchBytes("https://127.0.0.1/reef", "stemma/test")).rejects.toThrow(FetchRefused);
    expect([asked.length, refused.length, guarded.length, seconds]).toEqual([1, 1, 0, []]);
    expect(new Set([...asked, ...refused].map((a) => a.url))).toEqual(new Set(["https://203.0.113.7/reef"]));
  });

  test("only one retry is made for a whole fetch, redirects included", async () => {
    waits();
    const asked = outcomes(new Response("busy", { status: 503 }), redirect("/next"), new Response("busy", { status: 503 }), new Response("never"));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow("answered 503");
    expect(asked).toHaveLength(3);
  });

  test("Retry-After is honoured in seconds or as a date, and no wait passes 60 seconds", async () => {
    const seconds = waits();
    const busy = (after: string) => new Response("busy", { status: 503, headers: { "retry-after": after } });
    outcomes(busy("7"), new Response("reef"));
    await fetchBytes("https://203.0.113.7/reef", "stemma/test");
    outcomes(busy("3600"), new Response("reef"));
    await fetchBytes("https://203.0.113.7/reef", "stemma/test");
    outcomes(busy(new Date(Date.now() + 20_000).toUTCString()), new Response("reef"));
    await fetchBytes("https://203.0.113.7/reef", "stemma/test");
    outcomes(busy(new Date(Date.now() + 86_400_000).toUTCString()), new Response("reef"));
    await fetchBytes("https://203.0.113.7/reef", "stemma/test");
    expect(seconds[0]).toBe(7);
    expect(seconds[1]).toBe(60);
    expect(seconds[2]).toBeGreaterThanOrEqual(19);
    expect(seconds[2]).toBeLessThanOrEqual(20);
    expect(seconds[3]).toBe(60);
  });

  test("the one time limit also bounds the wait and both attempts, and names the limit", async () => {
    const controller = new AbortController();
    AbortSignal.timeout = () => controller.signal;
    FETCH_RETRY.wait = async () => {
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
      throw controller.signal.reason;
    };
    const asked = outcomes(new Response("busy", { status: 503 }), new Response("never"));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused("The request to 203.0.113.7 ran past the limit of 300 seconds."));
    expect(asked).toHaveLength(1);

    const second = new AbortController();
    AbortSignal.timeout = () => second.signal;
    waits();
    const both = answerRequests((_url, init) => {
      second.abort(new DOMException("The operation timed out.", "TimeoutError"));
      throw init.signal!.reason;
    });
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused("The request to 203.0.113.7 ran past the limit of 300 seconds."));
    expect(both).toHaveLength(1);
  });

  test("a redirect to a plain http address is refused, and that address is not asked", async () => {
    const asked = answerRequests(() => redirect("http://203.0.113.8/reef"));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused("Only https addresses are fetched, not http://."));
    expect(asked.map((a) => a.url)).toEqual(["https://203.0.113.7/reef"]);
  });

  test("a body past the size limit is refused, and no more of it is read", async () => {
    let pulled = 0;
    answerRequests(() => new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (++pulled > 4) controller.error(new Error("the body was read past the limit"));
        else controller.enqueue(new Uint8Array(512 * 1024));
      },
    })));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test", 1024 * 1024)).rejects.toThrow(new FetchRefused("The response passed the limit of 1 MiB."));
    expect(pulled).toBeLessThanOrEqual(4);

    answerRequests(() => new Response(new Uint8Array(1024 * 1024)));
    expect((await fetchBytes("https://203.0.113.7/reef", "stemma/test", 1024 * 1024)).bytes).toHaveLength(1024 * 1024);
  });

  test("without a limit of its own, a fetch stops past 200 MiB", async () => {
    const piece = new Uint8Array(16 * 1024 * 1024);
    let sent = 0;
    answerRequests(() => new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (++sent > 14) controller.error(new Error("the body was read past the limit"));
        else controller.enqueue(piece);
      },
    })));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused("The response passed the limit of 200 MiB."));
  });

  test("one time limit covers the whole fetch, redirects included, and ends it with a refusal", async () => {
    const limits: number[] = [];
    const controller = new AbortController();
    AbortSignal.timeout = (ms: number) => {
      limits.push(ms);
      return controller.signal;
    };
    const asked = answerRequests((url, init) => {
      if (hop(url) === 0) return redirect("/1");
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
      throw init.signal!.reason;
    });
    await expect(fetchBytes("https://203.0.113.7/0", "stemma/test")).rejects.toThrow(new FetchRefused("The request to 203.0.113.7 ran past the limit of 300 seconds."));
    expect(limits).toEqual([FETCH_LIMITS.milliseconds]);
    expect(asked.map((a) => a.signal)).toEqual([controller.signal, controller.signal]);
  });

  test("the time limit also ends a body that is still arriving, and names the limit", async () => {
    const controller = new AbortController();
    AbortSignal.timeout = () => controller.signal;
    answerRequests(() => new Response(new ReadableStream<Uint8Array>({
      pull(stream) {
        controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
        stream.error(controller.signal.reason);
      },
    })));
    await expect(fetchBytes("https://203.0.113.7/reef", "stemma/test")).rejects.toThrow(new FetchRefused("The request to 203.0.113.7 ran past the limit of 300 seconds."));
  });
});
