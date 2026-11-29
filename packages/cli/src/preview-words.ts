// What a preview may say of the project (CONTRACT-005 M, "Preview"). Typst
// quotes the lines it could not take, and what typesetting finds names the
// project's keys, terms and files, so each such text passes through here before
// the page gets it. A preview never reads the restricted store: it compares with
// the geometry that restricted records still hold, and no more.
import { printable, recordedRestricted, withholdValues } from "@stemma/core";
import { WITHHELD_PATH } from "@stemma/publish";
import { type Corpus, isLocalPath, unsafeText } from "@stemma/records";

/** Whether running text holds a path on someone's machine. `places` are folders of this run. */
const holdsLocalPath = (text: string, places: string[]): boolean => places.some((place) => place !== "" && text.includes(place))
  || unsafeText(text) === "local_path"
  // The word "file:" before a space names no place.
  || text.split(/[\s"'`()<>[\]{}=,;|]+/).some((word) => !/^file:$/i.test(word) && isLocalPath(word));

/** A text as the page may show it. With no corpus read, only local paths are looked for. */
export const previewWords = (corpus: Corpus | undefined, places: string[]) => (text: string): string => {
  const guarded = corpus ? withholdValues(text, corpus, recordedRestricted(corpus)) : text;
  return holdsLocalPath(guarded, places) ? WITHHELD_PATH : printable(guarded);
};
