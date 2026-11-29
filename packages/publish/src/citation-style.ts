// The project's citation style as a build reads it (FR-14; CONTRACT-006 G,
// "Building chapter files"). One style is pinned: Chicago notes and
// bibliography. A style that sets citations in the text, such as Chicago
// author-date, is added here, with its own placement, and in `@stemma/cite`.
import { STYLE } from "@stemma/cite";
import { CITATION_STYLE_NAME } from "@stemma/core";
import { isObject, type Json } from "@stemma/records";

export interface CitationStyle {
  id: typeof CITATION_STYLE_NAME;
  /** Where a citation in the running text goes. */
  placement: "notes";
  /** What `stemma.json` states, where it is not the style used. */
  stated?: string;
  /** What the build says of the style, first among its notes. */
  words: string;
}

const NAMED = STYLE.title;

/** `citation_style` of `stemma.json`: absent, the pinned style's name, or the object `setup` writes. */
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
