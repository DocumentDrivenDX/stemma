// An invented book with claim marks, for the typeset pages' tests: a sentence
// with a claim, one with none, one whose claim has no evidence, and one that only
// cites. Nothing here is a real source.
import { bookCorpus, bookFiles, FIRST } from "./chapter-book.ts";
import { AT, type Rec, standard, VOLUME } from "./source-view-fixture.ts";

const base = (id: string, kind: string): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: { kind: "person", name: "Author" } } });
const claim = (id: string, text: string, more: Rec = {}): Rec =>
  ({ ...base(id, "claim"), text, role: "claim", confidence: "low", reason: "Invented.", review: { state: "unreviewed" }, ...more });

export const AGE = "clm-reefage000001";
export const BARE = "clm-barereef00001";
export const GONE = "clm-gone000000001";
export const NOTE = "nte-reefage000001";
export const ATTESTED = "att-reefage000001";
export const PASSAGE = standard().one.id as string;

export const RECORDS: Rec[] = [
  claim(AGE, "The invented reef was old."), claim(BARE, "The invented water was warm."),
  claim(GONE, "Withdrawn.", { retired: { stamp: { at: AT, by: { kind: "person", name: "Author" } }, reason: "no longer held" } }),
  { ...base(NOTE, "note"), source: VOLUME, type: "comment", body: "An invented note on the reef's age.", passages: [PASSAGE], review: { state: "unreviewed" } },
  { ...base(ATTESTED, "attestation"), claim: AGE, evidence: NOTE, stance: "supports", review: { state: "unreviewed" } },
];

/** The long sentence takes more than one line, so that its link is broken in pieces. */
export const LONG = "The reef was old, and the people who sounded it in the invented years wrote at great length that nobody living could remember a time when it had not stood where it stands now.";
export const CHAPTER = [
  "# The Reef",
  "",
  `[${LONG}]{.claim ids="${AGE}"} Nothing at all is said of this one.`,
  "",
  `[The water over it was warm.]{.claim ids="${BARE} ${GONE}"} Another says so.[@volume1850 page="2" id="cit-onepage00001"]`,
  "",
].join("\n");

const change = (chapter: string) => ({ chapters: { [FIRST]: chapter }, records: RECORDS });
export const typesetCorpus = (chapter = CHAPTER) => bookCorpus(change(chapter));
export const typesetFiles = (chapter = CHAPTER) => bookFiles(change(chapter));
export { FIRST };
