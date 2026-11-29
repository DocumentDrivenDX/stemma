// The faces of a chapter build (CONTRACT-006 G, "Right-to-left text and fonts").
// Stemma bundles and fetches no font. A book whose characters the typesetter's
// built-in faces hold uses only those. Where the settings name fonts, or a
// character is missing, fonts installed on this computer are used too, each
// named to Typst: its own search for a stand-in is off, since on some systems it
// takes a placeholder font that would hide that a character is missing.
import { literal } from "./blocks.ts";

/** The faces Typst holds itself, which set a book's text. */
export const BUILT_IN_FAMILIES = ["Libertinus Serif", "New Computer Modern"];
export const FIXED_WIDTH_FAMILY = "DejaVu Sans Mono";

/** Whether a face a PDF names is one of Typst's own, by the name the PDF gives it. */
export const builtInFace = (face: string): boolean => /^(LibertinusSerif|NewCM|NewComputerModern|DejaVuSansMono)/.test(face);

/**
 * Families looked for on this computer when the built-in faces lack a character,
 * in the order they are tried: text faces that macOS, Windows or common Linux
 * systems install for a script, then two that hold several. Those not installed
 * are left out. The first in the list that has a character sets it.
 */
export const FALLBACK_FAMILIES = [
  "Noto Naskh Arabic", "Amiri", "Scheherazade New", "Geeza Pro", "Traditional Arabic",
  "Noto Serif Hebrew", "Noto Sans Syriac",
  "Noto Serif Devanagari", "Kohinoor Devanagari", "Devanagari Sangam MN", "Nirmala UI",
  "Noto Serif Thai", "Thonburi", "Leelawadee UI",
  "Noto Serif Armenian", "Noto Serif Georgian", "Noto Serif Ethiopic", "Kefa", "Ebrima",
  "Noto Serif CJK SC", "Songti SC", "SimSun",
  "Noto Serif CJK JP", "Hiragino Mincho ProN", "Yu Mincho", "MS Mincho",
  "Noto Serif CJK KR", "AppleMyungjo", "Batang",
  "Times New Roman", "Arial Unicode MS",
];

export interface BookFonts {
  /** `book_style.fonts` of stemma.json: the families the author asks for, in order. */
  named: string[];
  /** The families looked for on this computer and added after the built-in ones. */
  added: string[];
  /** Whether the typesetter is given the fonts installed on this computer. */
  system: boolean;
}

export function bookFonts(named: unknown, added: string[] = []): BookFonts {
  const asked = Array.isArray(named) ? named.filter((n): n is string => typeof n === "string" && n.trim() !== "") : [];
  return { named: asked, added, system: asked.length > 0 || added.length > 0 };
}

/** Typst's other faces, which hold signs the text faces lack. The fixed-width one is no face for running text. */
const MATH_FAMILY = "New Computer Modern Math";

/**
 * The families asked, in order, whether they hold a book's characters before any
 * is looked for elsewhere: the fixed-width face is not among them, since it
 * holds some Arabic, which would be set in it without a word.
 */
export const proseFamilies = (fonts: BookFonts): string[] =>
  [...new Set([...fonts.named, ...BUILT_IN_FAMILIES, ...fonts.added, MATH_FAMILY])];

/**
 * The families a book's text is set in, in order. With only the built-in faces,
 * Typst may take any other of its own for a character; with this computer's
 * fonts it takes only these, so its own others are listed last.
 */
export const textFamilies = (fonts: BookFonts): string[] =>
  (fonts.system ? [...new Set([...proseFamilies(fonts), FIXED_WIDTH_FAMILY])] : BUILT_IN_FAMILIES);

/** A list of family names as Typst takes it. A name comes from a record, so it is a string literal like any other. */
export const familyList = (families: string[]): string => `(${families.map((f) => `${literal(f)},`).join(" ")})`;

/** The families fixed-width text is set in: the fixed-width face, then the text's for what it lacks. */
export const fixedFamilies = (fonts: BookFonts): string =>
  (fonts.system ? familyList([FIXED_WIDTH_FAMILY, ...textFamilies(fonts)]) : literal(FIXED_WIDTH_FAMILY));

/** The rules that set the text's faces. With only the built-in faces, Typst may take any of its own for a character. */
export function fontRules(fonts: BookFonts, size: string): string[] {
  return [
    `#set text(font: ${familyList(textFamilies(fonts))}, ${fonts.system ? "fallback: false, " : ""}size: ${size}, lang: "en")`,
    ...(fonts.system ? [`#show raw: set text(font: ${fixedFamilies(fonts)})`] : []),
  ];
}
