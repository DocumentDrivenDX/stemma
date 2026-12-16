import type { Corpus } from "@stemma/records";
import type { Manuscript } from "@stemma/manuscript";
import { readManuscript } from "@stemma/manuscript";
import { once } from "./corpus-index.ts";

/** Parsed manuscript shared by low-level text matchers and checks. */
export const manuscriptOf = (corpus: Corpus): Manuscript => once(corpus, "manuscript", () => readManuscript(corpus.manuscript));
