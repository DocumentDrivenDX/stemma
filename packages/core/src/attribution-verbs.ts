
export const ATTRIBUTION_VERBS: readonly string[] = ["says", "argues", "disagrees", "finds", "notes", "holds", "claims", "writes"];

const VERBS = new Set(ATTRIBUTION_VERBS);

export const isAttributionVerb = (foldedWord: string): boolean => VERBS.has(foldedWord);