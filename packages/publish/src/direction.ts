
export const LEFT_TO_RIGHT_MARK = "‎";
export const RIGHT_TO_LEFT_MARK = "‏";

const RTL_LANGUAGES = new Set(["ar", "dv", "fa", "he", "ks", "ps", "sd", "ug", "ur", "yi"]);

export function rightToLeft(lang: string | undefined, dir: string | undefined): boolean | undefined {
  if (dir === "rtl" || dir === "ltr") return dir === "rtl";
  return lang === undefined ? undefined : RTL_LANGUAGES.has(lang.split("-")[0]!.toLowerCase());
}

const RTL_SCRIPT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}]/u;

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
