import { printable, recordedRestricted, withholdValues } from "@stemma/core";
import { WITHHELD_PATH } from "@stemma/publish";
import { type Corpus, isLocalPath, unsafeText } from "@stemma/records";

const holdsLocalPath = (text: string, places: string[]): boolean => places.some((place) => place !== "" && text.includes(place))
  || unsafeText(text) === "local_path"
  || text.split(/[\s"'`()<>[\]{}=,;|]+/).some((word) => !/^file:$/i.test(word) && isLocalPath(word));

export const previewWords = (corpus: Corpus | undefined, places: string[]) => (text: string): string => {
  const guarded = corpus ? withholdValues(text, corpus, recordedRestricted(corpus)) : text;
  return holdsLocalPath(guarded, places) ? WITHHELD_PATH : printable(guarded);
};
