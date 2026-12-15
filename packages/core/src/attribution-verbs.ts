// The attribution verbs shared by the two named-attribution detectors of SD-016
// §3: intake's matcher over a document's own reference lists (slice 3a) and
// core's neighbour detection over source records (slice 3b). One list, defined
// in core because core cannot import intake.

/** Every verb that turns a bare family name into an attribution, as SD-016 §3 lists them. */
export const ATTRIBUTION_VERBS: readonly string[] = ["says", "argues", "disagrees", "finds", "notes", "holds", "claims", "writes"];

const VERBS = new Set(ATTRIBUTION_VERBS);

/** Whether a folded word is one of the attribution verbs. Callers fold with their own folding. */
export const isAttributionVerb = (foldedWord: string): boolean => VERBS.has(foldedWord);