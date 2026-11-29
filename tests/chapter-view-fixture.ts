// A taken-over chapter as the browser reads it: invented sources, passages and
// citation records (source-view-fixture.ts), and one chapter file whose
// citations agree with their passages, disagree with them, or have none.
import { loadCorpus, type Corpus, normalizeSentence, sha256 } from "@stemma/records";
import { AT, citation, content, project, type Rec, sources, standard } from "./source-view-fixture.ts";

export const CHAPTER = "chp-chapter000001";
export const BATCH = "imp-batch00000001";
export const CLAIM = "clm-claim00000001";
const created = { at: AT, by: { kind: "software", name: "takeover" }, import: BATCH };

export const { one, two, note } = standard();

/** The sentence the first citation stands in, as takeover would have read it. */
const FIRST = "The record says nothing more is known of it .";

/** A citation record as takeover or capture leaves it. */
export const cites = (id: string, passage: Rec | undefined, more: Rec = {}): Rec => {
  const made: Rec = { ...citation(id, passage ?? one), chapter: CHAPTER, created, ...more };
  if (!passage) {
    delete made.passage;
    delete made.quotation;
  }
  return made;
};

export const RECORDS: Rec[] = [
  one, two, note,
  { schema: "stemma.record/0", id: CHAPTER, kind: "chapter", created, title: "The Reef", order: 1, matter: "body", manuscript_path: `manuscript/${CHAPTER}.md` },
  {
    schema: "stemma.record/0", id: BATCH, kind: "import_batch", created: { at: AT, by: { kind: "software", name: "takeover" } }, format: "docx",
    codec: { name: "takeover", version: "1" }, original_name: "weirs.docx", original_sha256: "b".repeat(64), size: 10, entry_count: 1, losses: [],
  },
  {
    schema: "stemma.record/0", id: CLAIM, kind: "claim", created, text: FIRST, role: "claim", chapters: [CHAPTER], review: { state: "unreviewed" },
    origins: [{ import: BATCH, document_position: "paragraph 2", text: FIRST }],
  },
  cites("cit-agrees0000001", one, {
    sentence: { text: normalizeSentence(FIRST), sha256: sha256(normalizeSentence(FIRST)) },
    document_position: "paragraph 2, characters 40-59", as_found: "(Volume 1850, 2)", claims: [CLAIM],
  }),
  cites("cit-bare000000001", undefined, { document_position: "paragraph 3, characters 1-20" }),
  cites("cit-otherwork0001", one),
  cites("cit-otherplace001", one),
  cites("cit-misquoted0001", one),
  cites("cit-quoted0000001", one),
  cites("cit-unbound000001", undefined, { key: "?", as_found: "(Somebody 1850)", document_position: "paragraph 6" }),
  cites("cit-footnote00001", two),
];

export const TEXT_OF_CHAPTER = `# The Reef {#sec-reef}

[The record says nothing more is known of it [@volume1850 page="2" id="cit-agrees0000001"].]{.claim ids="${CLAIM}"}

Nothing is captured for this one [@volume1850 page="2" id="cit-bare000000001"].

It was repointed [@other1850 page="2" id="cit-otherwork0001"]. Its page was changed [@volume1850 page="3" id="cit-otherplace001"].

> A block that quotes *nothing* of it, with \\<angles\\> escaped \\[so\\].

- The account says “a thing it never said” [@volume1850 page="2" id="cit-misquoted0001"].
- The account says “more is known” [@volume1850 page="2" id="cit-quoted0000001"].

Somebody holds otherwise [@? id="cit-unbound000001"]. A note follows.[^1] An endnote too.[^en-1]

[^1]: Compare the break [@volume1850 page="1–2" id="cit-footnote00001"]; and the other book [@other1850 page="9"].

[^en-1]: Only words, at https://example.invalid/never-loaded and \\<script\\>alert(1)\\</script\\>.
`;

export function takenOver(change: { records?: Rec[]; text?: string } = {}): Corpus {
  const made = content(project({ sources: sources(), records: change.records ?? RECORDS }));
  return loadCorpus({
    ...made, manuscript: [{ path: `manuscript/${CHAPTER}.md`, bytes: new TextEncoder().encode(change.text ?? TEXT_OF_CHAPTER) }],
  });
}
