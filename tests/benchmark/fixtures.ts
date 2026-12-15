// Slice 6b fixtures (SD-016 solution design, section 6, slice 6b): the four cases that hold only intake,
// note-binding or reader inputs carry no claim, passage or manuscript, so `prepareSupport` cannot run on them.
// Each gets one invented cited claim-passage pair and one manuscript around it, so the bundle stage can read
// its neighbour from real detection. Everything here is invented; no model is called. The builders mirror
// `makeCorpus` and `citing` in cases.ts, kept here so the four fixtures stay beside the words they plant.
import { loadCorpus, sha256, type Corpus } from "../../packages/records/src/index.ts";
import { AT, citation, content, project, source, sources as baseSources, standard, VOLUME, type Rec } from "../source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CLAIM = "clm-lagoon000001";
const NOTE = "nte-lagoon000001";
const LINK = "att-lagoon000001";
/** The sentence the passages of this fixture family hold, as every prose case holds it. */
export const FIXTURE_WORDS = "Nothing more is known of the lagoon.";
const bytes = (text: string) => new TextEncoder().encode(text);
const created = { at: AT, by: { kind: "model", name: "invented-drafter" } };
const base = (kind: string, id: string) => ({ schema: "stemma.record/0", id, kind, created });
const review = { state: "unreviewed" };

const claimRec = (text: string): Rec => ({ ...base("claim", CLAIM), text, role: "claim", review, confidence: "low", reason: "An invented reason." });
const noteRec = (passages: string[]): Rec => ({ ...base("note", NOTE), type: "paraphrase", source: VOLUME, passages, body: "An invented note.", review });
const linkRec = (): Rec => ({ ...base("attestation", LINK), claim: CLAIM, evidence: NOTE, stance: "supports", review });

/** Two invented works beside the volume: the names and keys the four fixtures attribute and cite under. */
const VENNS_SOURCE = source("src-venn00000002", "venn2024", { contributions: [{ as_printed: { family: "Venn" } }] });
const HUES_SOURCE = source("src-hue00000002", "hue2023", { contributions: [{ as_printed: { family: "Hue" } }] });

/** One project of the fixture family: the standard passages plus the given records, the two invented works
 * beside them, and one manuscript chapter. */
function corpusWith(records: Rec[], chapter: string): Corpus {
  const made = content(project({ records, sources: [...baseSources(), VENNS_SOURCE, HUES_SOURCE] }));
  made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

/** The invented cited claim-passage pair every fixture stands on: the passage, the citation record naming
 * the claim's sentence, the claim itself, and the note and attestation behind it as the prose cases carry. */
function chain(citationId: string): Rec[] {
  const { one } = standard();
  return [one, citation(citationId, one, { sentence: { text: FIXTURE_WORDS, sha256: sha256(FIXTURE_WORDS) } }), claimRec(FIXTURE_WORDS), noteRec([one.id]), linkRec()];
}

/** attrib-03a's bundle: the claim's sentence cites the volume, and the sentence before it attributes a view
 * to the bare family name "Venn" with no bracket anywhere, so the bundle's one neighbour is `named`. */
export function attributionNamedCorpus(): Corpus {
  const chapter = `# A chapter\n\nVenn disagrees with the method. [${FIXTURE_WORDS}[@volume1850 page="2" id="cit-attribbm00001"]]{.claim ids="${CLAIM}"} The next sentence supplies adjacent context.\n`;
  return corpusWith(chain("cit-attribbm00001"), chapter);
}

/** attrib-03b's bundle: the sentence before the claim's attributes with a pronoun subject and an attribution
 * verb and holds no antecedent, so intake hands the bundle a `pronoun` hint with `antecedent: null`. */
export function attributionPronounCorpus(): Corpus {
  const chapter = `# A chapter\n\nShe argues the count holds. [${FIXTURE_WORDS}[@volume1850 page="2" id="cit-prono000001"]]{.claim ids="${CLAIM}"}\n`;
  return corpusWith(chain("cit-prono000001"), chapter);
}

/** ibid-04b's bundle: the claim's sentence carries the marker of note 2, an ibid whose note before holds two
 * citations, so intake hands the bundle an ambiguous `ibid` hint listing both candidate keys. */
export function ibidAmbiguousCorpus(): Corpus {
  const chapter = `# A chapter\n\nOne stands here.[^1] [${FIXTURE_WORDS}[@volume1850 page="2" id="cit-ibidbm00001"][^2]]{.claim ids="${CLAIM}"}\n\n`
    + `[^1]: One study.[@volume1850 page="1"] Another study.[@hue2023 page="2"]\n[^2]: Ibid., 5.\n`;
  return corpusWith(chain("cit-ibidbm00001"), chapter);
}

/** quotes-06b's bundle: the sentence before the claim's stands one quoted phrase under a bracket of two keys,
 * so both keys ride into the bundle as `explicit` neighbours of the claim's own sentence. */
export function twoKeyQuoteCorpus(): Corpus {
  const chapter = `# A chapter\n\nOne says "Bright" [@venn2024; @hue2023]. [${FIXTURE_WORDS}[@volume1850 page="2" id="cit-twokey0001"]]{.claim ids="${CLAIM}"}\n`;
  return corpusWith(chain("cit-twokey0001"), chapter);
}
