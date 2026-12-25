import { STYLE } from "@stemma/cite";
import { CITATION_STYLE_NAME } from "@stemma/core";
import { isObject, type Json } from "@stemma/records";

export interface CitationStyle {
  id: typeof CITATION_STYLE_NAME;
  placement: "notes";
  stated?: string;
  words: string;
}

const NAMED = STYLE.title;

export function citationStyle(setting: Json | undefined): CitationStyle {
  const base = { id: CITATION_STYLE_NAME, placement: "notes" } as const;
  const label = "It is unverified: its forms have not been approved against the style manual.";
  if (setting === undefined) return { ...base, words: `Citations are in ${NAMED}, the one style this version has; stemma.json states none. ${label}` };
  const stated = typeof setting === "string" ? setting : isObject(setting) && typeof setting.id === "string" ? setting.id : JSON.stringify(setting);
  if (stated !== CITATION_STYLE_NAME) {
    return {
      ...base, stated,
      words: `stemma.json states the citation style ${JSON.stringify(stated)}, which this version does not have. Citations are set in ${NAMED} instead. ${label}`,
    };
  }
  const other = isObject(setting) && typeof setting.sha256 === "string" && setting.sha256 !== STYLE.sha256;
  return {
    ...base,
    words: `Citations are in ${NAMED}${other ? ", in another copy of the style file than the one stemma.json records" : ""}. ${label}`,
  };
}
