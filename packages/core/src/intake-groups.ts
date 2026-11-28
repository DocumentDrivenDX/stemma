// Open takeover items, grouped by what causes them (FR-93; CONTRACT-003 F7;
// SD-015 BR-1526). Groups are computed from records on each call and never
// saved. Grouping drops no item, and merges nothing.
import { compareCodePoints, type Corpus, idOf, type LoadedFile } from "@stemma/records";
import { active } from "./checks/bibliography.ts";

export interface TakeoverItem { id: string; position?: string; as_found?: string }

export interface TakeoverGroup {
  category: string;
  reason: string;
  count: number;
  /** What the items are, in plain words. */
  label: string;
  next_step: string;
  items: TakeoverItem[];
}

export interface OpenTakeover {
  groups: TakeoverGroup[];
  /** Reference-list items, from any batch, whose text as found is identical. Nothing is merged. */
  repeats: { as_found: string; items: string[] }[];
  /** Bracketed years left as text. They ask for nothing, so they are counted and not grouped. */
  left_unlinked: { count: number; by_reason: Record<string, number> };
  /** Those of them that may be citations: they name a listed first author and year, or are years kept apart from an author. */
  may_cite: TakeoverItem[];
}

const NOT_YET = "No command settles takeover items yet (`rounds` is not built).";

const WRITE_KEY = `Where you know the source, write \`[@key]\` with its citation key in the chapter file under manuscript/. ${NOT_YET}`;

/** Label and next step by reason. A reason not listed is shown by its code. */
const SAID: Record<string, [string, string]> = {
  list_entry: ["reference-list entries, each now a source holding only the entry's text, its author family names and its year",
    "Add a copy of each cited work with `source capture` and `source convert --source <id>`, or record its details with `source enrich`."],
  list_entry_unread: ["reference-list entries whose authors or year could not be read; no citation is linked to them",
    `Look at each entry. Its source holds only the text as found. ${NOT_YET}`],
  citation_no_list: ["citations in a part of the manuscript that no reference list serves",
    `Where you know the source, write its key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  citation_several_entries: ["citations that more than one list entry matches",
    `Choose the source, and write its key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  citation_unread_entry: ["citations that an unread or look-alike entry could be the one meant by",
    `Check the candidates, and write the right key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  citation_no_entry: ["citations that no entry of the chapter's list matches",
    `Check the spelling and year against the list. Where you know the source, write its key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  note_without_author_date: ["notes that no rule read as a citation",
    "Check each by hand. Their text is in the chapter file, and nothing in them is linked to a source unless it says so."],
  note_reference_several: ["typed references in notes that more than one source fits; the note is left as typed", `Choose the source meant. ${WRITE_KEY}`],
  note_reference_words: ["notes that name one source but hold words its record does not account for; the note is left as typed",
    `Compare the note with the candidate's record: a missing detail there, or other words in the note, kept it from being rewritten. ${WRITE_KEY}`],
  note_reference_part: ["notes of which only some part could be bound; the whole note is left as typed", WRITE_KEY],
  note_ibid: ["\"ibid.\" notes where the note before does not hold exactly one bound citation and nothing else; none is guessed", `Find what it refers to in your original. ${WRITE_KEY}`],
  note_no_citation_key: ["typed references that name a source with no citation key; the note is left as typed", `Give the source a key with \`key rename\`. ${WRITE_KEY}`],
  list_entry_several: ["reference-list entries that more than one source in the project fits; no further source was made and no citation is linked to them",
    `Look at the candidates, retire a record that duplicates another, and write the right key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  citation_list_entry_several: ["citations whose list entry fits more than one source in the project",
    `Choose the source, and write its key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  citation_no_citation_key: ["citations of a source that has no citation key",
    `Give the source a key with \`key rename\`, and write it in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  citation_field_differs: ["citations where the reference manager's data and the reference list name different sources",
    `Compare both candidates with your original, and write the right key in place of \`?\` in the chapter file under manuscript/. ${NOT_YET}`],
  field_text_differs: ["reference-manager fields whose visible text and data do not say the same; the text is left as typed",
    "Both are kept in the item. Decide which is right, in your reference manager or in the chapter file under manuscript/."],
  field_list_differs: ["reference-manager fields whose data names another work than the reference list does", "Both are kept. Decide which work is meant."],
  field_several_sources: ["reference-manager fields whose data fits more than one source; none is chosen", `Choose among the candidates. ${WRITE_KEY}`],
  field_names_no_source: ["reference-manager fields whose data does not identify a work", "Check the citation in your reference manager."],
  field_no_place: ["reference-manager fields whose data was read but could not stand as a marker in the chapter, such as in a table", "Check the citation by hand."],
  field_no_citation_key: ["reference-manager fields that name a source with no citation key", `Give the source a key with \`key rename\`. ${WRITE_KEY}`],
  field_data_differs: ["reference-manager data that disagrees with the source it was bound to; both are kept, and nothing in the record was changed",
    "Compare the two, and correct the record with `record edit` if the field's value is right."],
  library_entry_in_project: ["library entries that are works the project already holds; no second source was made, and each entry is kept in its item",
    "Compare the entry with the candidate record, and add any detail you want to it."],
  similar_source: ["new sources that look like another source; neither was merged", "Compare them. If they are one work, retire the one you do not want and cite the other."],
  again_list_entry: ["reference-list entries that a rule now binds to another source; nothing was changed",
    `Compare the candidates. To use the new one, change the key in the chapter file under manuscript/ and retire the source you replace. ${NOT_YET}`],
  again_citation: ["notes or fields that a rule can bind now; the chapter was not changed", WRITE_KEY],
  again_field_data: ["reference-manager data that matches no source; no source was made on reading the file again",
    "If you want the work, add it with `record add` or import it from a library."],
  table: ["tables, kept as unconverted text that no check reads", "Check their citations, quotations and figures by hand."],
  note_not_in_text: ["notes referred to only from a table or a reference list, kept as unconverted text that no check reads", "Check them by hand."],
  comment: ["Word comments, kept here and not in the chapter", "Read them; they are the comment writer's words and change nothing."],
  reference_field: ["reference-manager and citation fields whose data was not used; only the visible text was read",
    "Compare the visible citation with what your reference manager holds."],
  hidden_text: ["hidden text, which is now ordinary text in the chapter", "Delete it from the chapter file if it does not belong."],
  original_changed: ["files that changed after they were taken over; the change is not applied",
    "Keep working in the Stemma copy, or run takeover with --separate if it is a different text."],
};

const UNREAD: [string, string] = ["", "Check this content in the original; it is not in the chapter."];

export const takeoverSaid = (reason: string): { label: string; next_step: string } => {
  const [label, next] = SAID[reason] ?? [`items the Word reader reported and did not convert (${reason.replaceAll("_", " ")})`, UNREAD[1]];
  return { label, next_step: next };
};

const text = (file: LoadedFile, name: string): string | undefined => {
  const found = file.data![name];
  return typeof found === "string" ? found : undefined;
};

const placed = (file: LoadedFile): TakeoverItem => {
  const position = text(file, "document_position");
  const found = text(file, "as_found");
  return { id: idOf(file)!, ...(position !== undefined ? { position } : {}), ...(found !== undefined ? { as_found: found } : {}) };
};

/** The first number in a position, so that places are listed in reading order. */
const order = (item: TakeoverItem): number => Number(/paragraph (\d+)/.exec(item.position ?? "")?.[1] ?? 0);

/** Items with no applicable choice. `batches` limits the groups to some imports; repeats always look at every batch. */
export function openTakeover(corpus: Corpus, batches?: string[]): OpenTakeover {
  const chosen = new Set(active(corpus, "round_choice").map((c) => c.data!.item));
  const open = active(corpus, "intake_item").filter((f) => !chosen.has(idOf(f)));
  const mine = batches === undefined ? open : open.filter((f) => batches.includes(String(f.data!.import)));

  const groups = new Map<string, TakeoverGroup>();
  const unlinked: Record<string, number> = {};
  const mayCite: TakeoverItem[] = [];
  for (const file of mine) {
    const category = String(file.data!.category);
    const reason = String(file.data!.reason);
    if (category === "year_parenthesis") {
      unlinked[reason] = (unlinked[reason] ?? 0) + 1;
      // Years kept apart from their author may cite a work even where no entry is found for them.
      if (Array.isArray(file.data!.candidates) || reason === "kept_year") mayCite.push(placed(file));
      continue;
    }
    const key = `${category}\u0000${reason}`;
    const group = groups.get(key) ?? { category, reason, count: 0, ...takeoverSaid(reason), items: [] };
    groups.set(key, group);
    group.items.push(placed(file));
    group.count++;
  }
  const inOrder = (a: TakeoverItem, b: TakeoverItem) => order(a) - order(b) || compareCodePoints(a.id, b.id);
  for (const group of groups.values()) group.items.sort(inOrder);
  mayCite.sort(inOrder);

  const same = new Map<string, string[]>();
  for (const file of open) {
    const found = text(file, "as_found");
    if (!String(file.data!.reason).startsWith("list_entry") || found === undefined) continue;
    same.set(found, [...same.get(found) ?? [], idOf(file)!]);
  }
  return {
    groups: [...groups.values()].sort((a, b) => compareCodePoints(a.category, b.category) || compareCodePoints(a.reason, b.reason)),
    repeats: [...same].filter(([, ids]) => ids.length > 1).map(([as_found, ids]) => ({ as_found, items: ids.sort(compareCodePoints) }))
      .sort((a, b) => compareCodePoints(a.as_found, b.as_found)),
    left_unlinked: { count: Object.values(unlinked).reduce((a, b) => a + b, 0), by_reason: unlinked },
    may_cite: mayCite,
  };
}
