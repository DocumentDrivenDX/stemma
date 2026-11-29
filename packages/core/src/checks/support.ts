// support.current (CONTRACT-002 C; SD-007 BR-721 to BR-723; FR-52 to FR-54):
// for each cited claim and each passage offered as its support, whether a
// current support record is there, and what it says. It reads records, source
// text and the manuscript, and calls no model. A pass says that a current
// record is present and resolved. It never says that the source supports the
// claim: a verdict is a model's judgment.
import { idOf, isObject, type Corpus } from "@stemma/records";
import { result } from "../findings.ts";
import { SourceTexts } from "../matching/texts.ts";
import type { Evidence, Result } from "../report.ts";
import { citedClaims, claimSupport, hiddenLinks, type JudgedRecord, linkWords, type Pair, verdictWords } from "../support.ts";
import { active } from "./bibliography.ts";
import { itemOf, subjectOf } from "./records.ts";

const CHECK = "support.current";

/** What a pass is, said wherever one is shown (CONTRACT-002 C). */
export const SUPPORT_PASS = "A current support record is present and resolved. It is a model's judgment, not verification.";
/** The evidence name under which a report lists verdicts that were retired while what they judged is unchanged. */
export const RETIRED_VERDICT = "retired_model_verdict";

/** How many places a finding names where a claim is cited. */
const PLACES = 5;

const manuscript = (name: string, value: string): Evidence => ({ name, class: "manuscript", value });
const metadata = (name: string, value: string): Evidence => ({ name, class: "metadata", value });
const location = (name: string, value: string): Evidence => ({ name, class: "location", value });
const sourceText = (name: string, value: string): Evidence => ({ name, class: "source_text", value });

/**
 * One recorded judgment: whose it is, the words it quoted, and what it said.
 * The quoted words and the explanation are a model's text, which can hold source
 * words, so they are redacted as source text is.
 */
function judged(name: string, record: JudgedRecord): Evidence[] {
  const data = record.file.data!;
  return [
    metadata(name, verdictWords(record)),
    sourceText("passage_words_the_model_quoted", String(data.quoted)),
    ...(typeof data.explanation === "string" ? [sourceText("model_explanation", data.explanation)] : []),
  ];
}

function retiredWords(record: JudgedRecord): string {
  const retired = isObject(record.file.data!.retired) ? record.file.data!.retired : {};
  const stamp = isObject(retired.stamp) ? retired.stamp : {};
  const by = isObject(stamp.by) ? stamp.by : {};
  return `${verdictWords(record)}; retired on ${String(stamp.at)} by ${String(by.kind)} ${String(by.name)}: ${String(retired.reason)}`;
}

function pairResult(pair: Pair, where: Evidence[], unreadable: string[]): Result {
  const claim = pair.claim;
  const id = idOf(claim)!;
  const passage = pair.passage;
  const record = passage.record?.data;
  const text = typeof claim.data!.text === "string" ? claim.data!.text : "";
  const quote = record && isObject(record.quote) && typeof record.quote.exact === "string" ? record.quote.exact : undefined;
  const negative = pair.current.filter((r) => r.verdict !== "supported");
  const evidence: Evidence[] = [
    ...where,
    location("claim_file", claim.path),
    manuscript("claim_text", text),
    location("passage", passage.id),
    ...pair.links.map((link) => metadata("passage_linked_by", linkWords(link))),
    ...(quote === undefined ? [] : [sourceText("passage_text", quote)]),
    ...passage.why.map((why) => metadata(passage.state === "unknown" ? "cannot_be_read" : "passage_state", why)),
    ...(pair.status === "stale"
      ? pair.stale.flatMap((r) => [metadata("earlier_judgment", verdictWords(r)), metadata("changed_since", r.changed.join("; "))])
      : []),
    ...pair.unsure.flatMap((r) => judged("judgment_not_compared", r)),
    // With a finding against the claim, every current record is shown, so that a later run cannot hide an earlier one.
    ...pair.current.flatMap((r) => (negative.length > 0 ? judged("model_judgment", r) : [metadata("model_judgment", verdictWords(r))])),
    ...pair.retiredAgainst.map((r) => metadata(RETIRED_VERDICT, retiredWords(r))),
    ...(pair.status === "record_unreadable" ? unreadable.map((path) => location("cannot_be_read", path)) : []),
  ];
  const unverifiable = pair.status === "text_unavailable" || pair.status === "passage_unavailable" || pair.status === "record_unreadable";
  const outcome = pair.status === "supported" ? "pass" : unverifiable ? "unverifiable" : "fail";
  // The key holds the digests of what is judged, so that a note on a finding ends when the claim, the passage or its pages change.
  const inputs = [text, quote ?? "", JSON.stringify(record?.anchor ?? [])];
  const found = result({
    check: CHECK, outcome, ...(outcome === "pass" ? {} : { reason: pair.status }), subject: subjectOf(claim),
    locus: `${id}#${passage.id}#${JSON.stringify(inputs)}#${pair.status}`, keyedFrom: [text, quote ?? ""],
    ...(passage.source === undefined ? {} : { source: passage.source }), evidence, item: itemOf(claim),
  });
  if (outcome === "pass") found.message = SUPPORT_PASS;
  return found;
}

/** The one line a report's coverage summary gives all claims that no citation cites. */
const UNCITED = "claims that no citation is linked to, so no claim-support judgment of them is looked for";

/**
 * Claims in effect that are not cited. Nothing is wrong with one, and nothing
 * needs doing; but a report must not let their support be taken as looked at.
 */
function uncitedClaims(corpus: Corpus): Result[] {
  const named = new Set(citedClaims(corpus).map((c) => c.id));
  return active(corpus, "claim").filter((claim) => !named.has(idOf(claim)!)).map((claim) => result({
    check: CHECK, outcome: "unverifiable", reason: "not_cited", coverage: true, subject: subjectOf(claim),
    locus: `${idOf(claim) ?? claim.path}#not-cited`, item: itemOf(claim),
    evidence: [location("claim_file", claim.path), metadata("coverage", UNCITED)],
  }));
}

export function supportResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const unreadable = corpus.records.filter((f) => f.state !== "ok" && f.path.startsWith("records/support-records/")).map((f) => f.path);
  return uncitedClaims(corpus).concat(claimSupport(corpus, texts).flatMap(({ claim, id, where, pairs, other }) => {
    const places: Evidence[] = [
      ...where.slice(0, PLACES),
      ...(where.length > PLACES ? [metadata("cited_in_more_places", String(where.length - PLACES))] : []),
    ];
    if (pairs.length > 0) return pairs.map((pair) => pairResult(pair, places, unreadable));
    // A claim whose way to a passage may be in a file that cannot be read is not said to reach none.
    const hidden = hiddenLinks(corpus);
    return [result({
      check: CHECK, outcome: hidden.length > 0 ? "unverifiable" : "fail",
      reason: hidden.length > 0 ? "record_unreadable" : "no_source_passage",
      subject: subjectOf(claim), locus: `${id}#no-passage#${JSON.stringify(claim.data!.text ?? "")}`, item: itemOf(claim),
      keyedFrom: [String(claim.data!.text ?? "")],
      evidence: [
        ...places, location("claim_file", claim.path),
        manuscript("claim_text", typeof claim.data!.text === "string" ? claim.data!.text : ""),
        ...other.map((why) => location("link_that_offers_no_passage", why)),
        ...hidden.map((path) => location("cannot_be_read", path)),
      ],
    })];
  }));
}
