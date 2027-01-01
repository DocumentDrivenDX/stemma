import { literal } from "./blocks.ts";

export const BUILT_IN_FAMILIES = ["Libertinus Serif", "New Computer Modern"];
export const FIXED_WIDTH_FAMILY = "DejaVu Sans Mono";

export const builtInFace = (face: string): boolean => /^(LibertinusSerif|NewCM|NewComputerModern|DejaVuSansMono)/.test(face);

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
  named: string[];
  added: string[];
  system: boolean;
}

export function bookFonts(named: unknown, added: string[] = []): BookFonts {
  const asked = Array.isArray(named) ? named.filter((n): n is string => typeof n === "string" && n.trim() !== "") : [];
  return { named: asked, added, system: asked.length > 0 || added.length > 0 };
}

const MATH_FAMILY = "New Computer Modern Math";

export const proseFamilies = (fonts: BookFonts): string[] =>
  [...new Set([...fonts.named, ...BUILT_IN_FAMILIES, ...fonts.added, MATH_FAMILY])];

export const textFamilies = (fonts: BookFonts): string[] =>
  (fonts.system ? [...new Set([...proseFamilies(fonts), FIXED_WIDTH_FAMILY])] : BUILT_IN_FAMILIES);

export const familyList = (families: string[]): string => `(${families.map((f) => `${literal(f)},`).join(" ")})`;

export const fixedFamilies = (fonts: BookFonts): string =>
  (fonts.system ? familyList([FIXED_WIDTH_FAMILY, ...textFamilies(fonts)]) : literal(FIXED_WIDTH_FAMILY));

export function fontRules(fonts: BookFonts, size: string): string[] {
  return [
    `#set text(font: ${familyList(textFamilies(fonts))}, ${fonts.system ? "fallback: false, " : ""}size: ${size}, lang: "en")`,
    ...(fonts.system ? [`#show raw: set text(font: ${fixedFamilies(fonts)})`] : []),
  ];
}
