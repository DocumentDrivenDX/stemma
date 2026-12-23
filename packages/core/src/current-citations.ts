import type { Corpus } from "@stemma/records";
import { cited } from "./checks/cited.ts";

export const currentCitedClaims = (corpus: Corpus): Set<string> => new Set(cited(corpus).uses.flatMap((use) => use.claims));
