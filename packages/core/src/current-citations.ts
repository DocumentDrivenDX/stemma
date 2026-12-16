import type { Corpus } from "@stemma/records";
import { cited } from "./checks/cited.ts";

/** Claims held by citations that are current under the live manuscript reading. */
export const currentCitedClaims = (corpus: Corpus): Set<string> => new Set(cited(corpus).uses.flatMap((use) => use.claims));
