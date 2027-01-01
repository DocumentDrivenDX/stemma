
export const SEARCH_FOLD_VERSION = "search-fold/0";

const MARKS = /[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-֑︯-ׇֽֿׁׂׅׄؐ-ًؚ-ٰٟۖ-ۜ۟-۪ۤۧۨ-ۭ]/g;

const DROPPED = /['­ـʹ-ʿˈ‘’‛′Ꞌꞌꜣꜥ]/g;

const LETTERS: Record<string, string> = {
  "æ": "ae", "œ": "oe", "ø": "o", "ł": "l", "đ": "d", "ð": "d", "ħ": "h",
  "ı": "i", "ß": "ss", "þ": "th",
  "ς": "σ", "ϲ": "σ",
  "ٱ": "ا", "ى": "ي",
};
const LETTER = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g");

export function searchFold(text: string): string {
  return text.normalize("NFKD").toLowerCase().normalize("NFKD")
    .replace(MARKS, "").replace(DROPPED, "")
    .replace(LETTER, (c) => LETTERS[c]!)
    .normalize("NFC").replace(/\p{White_Space}+/gu, " ").trim();
}
