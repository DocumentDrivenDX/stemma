import type { Corpus } from "@stemma/records";
import type { Manuscript } from "@stemma/manuscript";
import { readManuscript } from "@stemma/manuscript";
import { once } from "./corpus-index.ts";

export const manuscriptOf = (corpus: Corpus): Manuscript => once(corpus, "manuscript", () => readManuscript(corpus.manuscript));
