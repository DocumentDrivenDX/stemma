import {
  type Description,
  firstFamilies,
  plain,
  titleSpans,
  tokens,
  wordKey,
  type Work,
} from "./works.ts";

export const BINDING_PROFILE = "note-binding/1";

export type BindingRule = "full_reference" | "short_form" | "ibid";

const PAGES = String.raw`(?:\d+(?:\s*[-‐‑–]\s*\d+)?(?:ff?(?!\p{L})\.?)?|[ivxlc]+(?:\s*[-‐‑–]\s*[ivxlc]+)?(?![\p{L}\p{N}]))`;

/** A note's parts, split at semicolons that stand outside brackets and quotation marks. */
export function segments(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && depth > 0) depth--;
    else if (c === "“") quoted = true;
    else if (c === "”") quoted = false;
    else if (c === '"') quoted = !quoted;
    else if (c === ";" && depth === 0 && !quoted) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter((s) => s !== "");
}

const LEAD_IN = /^(see also|see|cf\.)\s+/i;

/** A part without its lead-in, which is kept as typed. */
export function leadIn(segment: string): { prefix?: string; body: string } {
  const found = LEAD_IN.exec(segment);
  return found
    ? { prefix: found[1]!, body: segment.slice(found[0].length) }
    : { body: segment };
}

/** `ibid.` or `Ibid.`, alone or with a page, and nothing else. */
export function ibid(body: string): { locator?: string } | undefined {
  const found = new RegExp(
    String.raw`^[Ii]bid\.(?:,\s*(?:pp?\.\s*)?(${PAGES}))?\.?$`,
    "u",
  ).exec(body);
  return found
    ? found[1] === undefined
      ? {}
      : { locator: found[1] }
    : undefined;
}

const NAME_JOINERS = new Set(["and", "et", "al"]);
/** Words that only mark what the number or address beside them is. */
const MARKS = new Set(["vol", "no", "p", "pp", "doi", "ed"]);
const DETAILS = [
  "container-title",
  "publisher",
  "publisher-place",
  "collection-title",
  "volume",
  "issue",
  "number",
  "edition",
  "page",
];

/** Whether the words before a title are this work's authors, and begin or hold its first author's family name. */
function authorsOnly(head: string, work: Description): boolean {
  const words = tokens(head);
  const known = new Set(work.authors.flatMap((a) => a.words));
  const initials = new Set(work.authors.flatMap((a) => a.initials));
  const holds = ` ${words.join(" ")} `;
  return (
    words.length > 0 &&
    words.every(
      (w) =>
        known.has(w) ||
        NAME_JOINERS.has(w) ||
        (w.length === 1 && initials.has(w)),
    ) &&
    firstFamilies(work).some((f) => holds.includes(` ${f} `))
  );
}

/** Takes one run of words out of `pool`, when it holds them together. */
function take(pool: string[], wanted: string[]): boolean {
  if (wanted.length === 0) return false;
  for (let i = 0; i + wanted.length <= pool.length; i++) {
    if (!wanted.every((w, n) => pool[i + n] === w)) continue;
    // A mark in the place keeps what stood on the two sides from joining.
    pool.splice(i, wanted.length, "");
    return true;
  }
  return false;
}

/**
 * Whether a typed reference names this work (BR-1508): its first author's
 * family name, its whole title, and its year.
 */
export function noteNames(body: string, work: Description): boolean {
  if (
    work.title === undefined ||
    work.year === undefined ||
    !body.includes(work.year)
  )
    return false;
  const text = plain(body.replace(/\s+/g, " "));
  return titleSpans(text, work.title, "note").some((span) => {
    const head = ` ${tokens(text.slice(0, span.start)).join(" ")} `;
    return (
      firstFamilies(work).some((f) => head.includes(` ${f} `)) &&
      new RegExp(String.raw`(?<![\p{N}])${work.year}(?![\p{N}])`, "u").test(
        text.slice(span.end),
      )
    );
  });
}

/**
 * Reads a full reference as this work and a page, accounting for every word.
 * Nothing is returned where a word is neither the record's own nor the page.
 */
export function fullReference(
  body: string,
  work: Description,
): { locator?: string } | undefined {
  if (work.title === undefined || work.year === undefined) return undefined;
  const text = plain(body.replace(/\s+/g, " ")).replace(/\.$/, "");
  const typed = body.replace(/\s+/g, " ").replace(/\.$/, "");
  for (const span of titleSpans(text, work.title, "note")) {
    const head = text.slice(0, span.start).replace(/["']$/, "").trimEnd();
    if (!head.endsWith(",") || !authorsOnly(head, work)) continue;
    let tail = text.slice(span.end);
    for (const address of [
      work.url,
      ...work.dois.flatMap((d) => [
        `https://doi.org/${d}`,
        `http://doi.org/${d}`,
        d,
      ]),
    ]) {
      if (address) tail = tail.split(plain(address)).join(" ");
    }
    // The page is read from the text as typed, so that its dash stays as typed.
    const last = new RegExp(
      String.raw`[,:]\s*(?:pp?\.\s*)?(${PAGES})\s*$`,
      "u",
    );
    let locator = last.exec(typed)?.[1];
    if (locator !== undefined) {
      const ofRange =
        work.bib.page !== undefined &&
        wordKey(work.bib.page) === wordKey(locator);
      const onlyYear =
        locator === work.year &&
        tokens(tail).filter((w) => w === work.year).length === 1;
      if (ofRange || onlyYear || !last.test(tail)) locator = undefined;
      else tail = tail.replace(last, "");
    }
    const pool = tokens(tail);
    const details = DETAILS.map((name) => work.bib[name])
      .filter((v) => v !== undefined)
      .map(tokens)
      .sort((a, b) => b.length - a.length);
    for (const detail of details) take(pool, detail);
    if (!take(pool, [work.year])) continue;
    if (pool.every((w) => w === "" || MARKS.has(w)))
      return locator === undefined ? {} : { locator };
  }
  return undefined;
}

const SMALL_WORDS = new Set(
  "a an the of on in and or to for der die das le la les el".split(" "),
);

export interface ShortForm {
  /** The family names as typed, compared as words. */
  names: string[];
  etAl: boolean;
  title: string;
  locator?: string;
}

/** `Family, Short Title, page`, with the title in quotation marks or not. */
export function shortForm(body: string): ShortForm | undefined {
  const text = plain(body.replace(/\s+/g, " ")).replace(/\.$/, "");
  const typed = body.replace(/\s+/g, " ").replace(/\.$/, "");
  const comma = text.indexOf(",");
  if (comma < 0) return undefined;
  let who = text.slice(0, comma).trim();
  const etAl = /\s+et al\.?$/.test(who);
  who = who.replace(/\s+et al\.?$/, "");
  const names = who.split(/\s+and\s+|\s*&\s*/).map(wordKey);
  const rest = text.slice(comma + 1).trim();
  const quoted =
    new RegExp(
      String.raw`^"([^"]+?)[,.]?"(?:\s*,?\s*(?:pp?\.\s*)?(${PAGES}))?$`,
      "u",
    ).exec(rest) ??
    new RegExp(
      String.raw`^'(.+?)[,.]?'(?:\s*,?\s*(?:pp?\.\s*)?(${PAGES}))?$`,
      "u",
    ).exec(rest);
  const bare =
    quoted ??
    new RegExp(
      String.raw`^([^,"]+?)(?:,\s*(?:pp?\.\s*)?(${PAGES}))?$`,
      "u",
    ).exec(rest);
  // A short title of articles and small words alone begins too many titles to say which is meant.
  if (
    !bare ||
    names.some((n) => n === "") ||
    !/\p{L}/u.test(bare[1]!) ||
    tokens(bare[1]!).every((w) => SMALL_WORDS.has(w))
  )
    return undefined;
  const locator =
    bare[2] === undefined
      ? undefined
      : new RegExp(String.raw`(${PAGES})\s*$`, "u").exec(typed)?.[1];
  return {
    names,
    etAl,
    title: wordKey(bare[1]!),
    ...(locator === undefined ? {} : { locator }),
  };
}

/** Whether a short form names this work: its authors, and words that begin its title (BR-1509). */
export function shortNames(form: ShortForm, work: Description): boolean {
  // Every author is named, in order, unless `et al.` stands for the rest.
  const authors =
    form.names.every(
      (name, i) => work.authors[i]?.families.includes(name) === true,
    ) &&
    (form.etAl
      ? work.authors.length > form.names.length
      : work.authors.length === form.names.length);
  const begins = (title: string | undefined) =>
    title !== undefined && `${wordKey(title)} `.startsWith(`${form.title} `);
  return (
    authors &&
    (begins(work.title) ||
      (work.shortTitle !== undefined &&
        wordKey(work.shortTitle) === form.title))
  );
}

export interface BoundPart {
  work: Work;
  rule: BindingRule;
  /** The part as typed. */
  asFound: string;
  prefix?: string;
  locator?: string;
}

export type NoteProblem =
  | "note_reference_several"
  | "note_reference_words"
  | "note_reference_part"
  | "note_ibid"
  | "note_no_citation_key"
  /** Only under a reader's marks: the layout of the note, or of its hyphens, is in doubt. */
  | "note_uncertain_layout";

export type NoteBinding =
  /** Every part binds, so the note is written as its citations. */
  | { state: "bound"; parts: BoundPart[] }
  /** A rule found sources, and the note is left as typed for the author. */
  | { state: "ambiguous"; reason: NoteProblem; candidates: string[] }
  | { state: "unclassified" };

export interface NoteContext {
  works: Work[];
  /** The sources cited earlier in document order. */
  cited: Set<string>;
  /** An earlier note of the file was left as typed, so what it cites is not among `cited`. */
  earlierUnbound?: boolean;
  /**
   * The one source of the note before, of the same kind, when that note holds
   * exactly one citation, it is bound, and nothing else in it was left unread.
   */
  previous?: string;
  /** What the note before may have cited, to offer the author. */
  previousCandidates: string[];
}

type PartRead =
  | { part: BoundPart }
  | { problem: NoteProblem; candidates: string[] }
  | undefined;

function readPart(
  segment: string,
  first: boolean,
  context: NoteContext,
): PartRead {
  const { prefix, body } = leadIn(segment);
  const bound = (
    work: Work,
    rule: BindingRule,
    locator: string | undefined,
  ): PartRead =>
    work.key === undefined
      ? { problem: "note_no_citation_key", candidates: [work.id] }
      : {
          part: {
            work,
            rule,
            asFound: segment,
            ...(prefix ? { prefix } : {}),
            ...(locator === undefined ? {} : { locator }),
          },
        };

  const same = ibid(body);
  if (same) {
    // Inside a note, `ibid.` after another part refers to that part, which no rule here reads.
    const work =
      first && context.previous !== undefined
        ? context.works.find((w) => w.id === context.previous)
        : undefined;
    if (work) return bound(work, "ibid", same.locator);
    return context.previousCandidates.length > 0
      ? { problem: "note_ibid", candidates: context.previousCandidates }
      : undefined;
  }

  const named = context.works.filter((w) =>
    w.descriptions.some((d) => noteNames(body, d)),
  );
  if (named.length > 1)
    return {
      problem: "note_reference_several",
      candidates: named.map((w) => w.id),
    };
  if (named.length === 1) {
    const read = named[0]!.descriptions
      .map((d) => fullReference(body, d))
      .find((r) => r !== undefined);
    return read
      ? bound(named[0]!, "full_reference", read.locator)
      : { problem: "note_reference_words", candidates: [named[0]!.id] };
  }

  const form = shortForm(body);
  if (!form) return undefined;
  const fits = context.works.filter((w) =>
    w.descriptions.some((d) => shortNames(form, d)),
  );
  const earlier = fits.filter((w) => context.cited.has(w.id));
  // A note left as typed may have been the first citing of another work that fits.
  const doubt = fits.length > 1 && context.earlierUnbound === true;
  if (earlier.length === 1 && !doubt)
    return bound(earlier[0]!, "short_form", form.locator);
  return fits.length > 0
    ? {
        problem: "note_reference_several",
        candidates: (earlier.length > 0 && !doubt ? earlier : fits).map(
          (w) => w.id,
        ),
      }
    : undefined;
}

export function bindNote(text: string, context: NoteContext): NoteBinding {
  const parts: BoundPart[] = [];
  const problems: { problem: NoteProblem; candidates: string[] }[] = [];
  let unread = 0;
  const all = segments(text);
  const cited = new Set(context.cited);
  for (const [n, segment] of all.entries()) {
    const read = readPart(segment, n === 0, { ...context, cited });
    if (!read) unread++;
    else if ("part" in read) {
      parts.push(read.part);
      cited.add(read.part.work.id);
    } else problems.push(read);
  }
  if (all.length > 0 && parts.length === all.length)
    return { state: "bound", parts };
  const candidates = [
    ...new Set([
      ...parts.map((p) => p.work.id),
      ...problems.flatMap((p) => p.candidates),
    ]),
  ];
  if (candidates.length === 0) return { state: "unclassified" };
  // Where some part would bind and another does not, that is why the note stays as typed.
  return {
    state: "ambiguous",
    reason:
      parts.length > 0 || unread > 0
        ? "note_reference_part"
        : problems[0]!.problem,
    candidates,
  };
}
