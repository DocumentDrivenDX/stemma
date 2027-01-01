import { expect, test } from "bun:test";
import { searchFold } from "@stemma/records";

test.each([
  ["Ḥusayn", "husayn"],
  ["Ibn al-ʿArabī", "ibn al-arabi"],
  ["Qur’ān", "quran"],
  ["François Müller", "francois muller"],
  ["Søren Łódź Straße", "soren lodz strasse"],
  ["ὈΔΥΣΣΕΎΣ", "οδυσσευσ"],
  ["λόγος", "λογοσ"],
  ["مُحَمَّد", "محمد"],
  ["أَحْمَد", "احمد"],
  ["كـتاب", "كتاب"],
])("search-fold turns %s into %s", (stored, folded) => {
  expect(searchFold(stored)).toBe(folded);
  expect(searchFold(folded)).toBe(folded);
});

test("marks that carry a sound in other scripts stay", () => {
  expect(searchFold("が")).toBe("が");
  expect(searchFold("한글")).toBe("한글");
});
