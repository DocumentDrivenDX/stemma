// The shipped voice profiles, built into the command line from the files the
// plugin holds (CONTRACT-004 A). A released version is never edited: a change is
// a new file, listed here beside the ones before it.
import { parseShippedProfile, type ShippedProfile } from "@stemma/core";
import academic1 from "../../../skills/stemma/voices/academic/1.md" with { type: "text" };
import history1 from "../../../skills/stemma/voices/history/1.md" with { type: "text" };
import literary1 from "../../../skills/stemma/voices/literary-studies/1.md" with { type: "text" };
import technical1 from "../../../skills/stemma/voices/technical/1.md" with { type: "text" };

export const SHIPPED_VOICES: ShippedProfile[] = ([
  ["academic", 1, academic1], ["history", 1, history1], ["literary-studies", 1, literary1], ["technical", 1, technical1],
] as const).map(([id, version, text]) => parseShippedProfile(id, version, text));
