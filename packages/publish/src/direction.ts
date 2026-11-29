// Which way words run in a chapter build (CONTRACT-006 G, "Right-to-left text and fonts"; FR-37).

/** Mark characters that have a direction and show nothing. */
export const LEFT_TO_RIGHT_MARK = "‎";
export const RIGHT_TO_LEFT_MARK = "‏";

/** The languages Typst sets right to left where a span states no `dir`. */
const RTL_LANGUAGES = new Set(["ar", "dv", "fa", "he", "ks", "ps", "sd", "ug", "ur", "yi"]);

/** Whether a stated direction or language runs right to left; undefined where neither is stated, so the surroundings hold. */
export function rightToLeft(lang: string | undefined, dir: string | undefined): boolean | undefined {
  if (dir === "rtl" || dir === "ltr") return dir === "rtl";
  return lang === undefined ? undefined : RTL_LANGUAGES.has(lang.split("-")[0]!.toLowerCase());
}

const RTL_SCRIPT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}]/u;

/** The direction of the last character of some words that has one of its own: a letter or a direction mark. */
export function lastDirection(words: string): "ltr" | "rtl" | undefined {
  const characters = [...words];
  for (let i = characters.length - 1; i >= 0; i--) {
    const c = characters[i]!;
    if (c === LEFT_TO_RIGHT_MARK) return "ltr";
    if (c === RIGHT_TO_LEFT_MARK) return "rtl";
    if (/\p{L}/u.test(c)) return RTL_SCRIPT.test(c) ? "rtl" : "ltr";
  }
  return undefined;
}
