// The names Stemma takes from CSL (Citation Style Language) 1.0.2: item types,
// variables, and locator terms (CONTRACT-001 G). The record rules, the manuscript
// reader and the library import all read these lists.
const words = (list: string): Set<string> => new Set(list.split(" "));

/** CSL item types. */
export const CSL_TYPES = words("article article-journal article-magazine article-newspaper bill book broadcast chapter classic collection "
  + "dataset document entry entry-dictionary entry-encyclopedia event figure graphic hearing interview legal_case legislation "
  + "manuscript map motion_picture musical_score pamphlet paper-conference patent performance periodical personal_communication "
  + "post post-weblog regulation report review review-book software song speech standard thesis treaty webpage");

/** CSL name variables. */
export const CSL_NAMES = words("author chair collection-editor compiler composer container-author contributor curator director editor "
  + "editorial-director executive-producer guest host illustrator interviewer narrator organizer original-author performer producer "
  + "recipient reviewed-author script-writer series-creator translator");

/** CSL date variables other than `issued`, which a record holds in a field of its own. */
export const CSL_DATES = words("accessed available-date event-date original-date submitted");

/** CSL standard and number variables, identifiers apart. */
export const CSL_VARIABLES = words("abstract annote archive archive_collection archive_location archive-place authority call-number "
  + "chapter-number citation-label citation-number collection-number collection-title container-title container-title-short "
  + "dimensions division edition event event-title event-place genre issue jurisdiction keyword language license medium note "
  + "number number-of-pages number-of-volumes original-publisher original-publisher-place original-title page part part-title "
  + "printing publisher publisher-place references reviewed-genre reviewed-title scale section source status supplement "
  + "title-short URL version volume volume-title");

/** CSL identifier variables, and the identifier scheme a record keeps each under. */
export const CSL_IDENTIFIERS: Record<string, string> = { DOI: "doi", ISBN: "isbn", ISSN: "issn", PMID: "pmid", PMCID: "pmcid" };

/** The locator terms a citation, a passage or an extent may name its place with. */
export const LOCATOR_TERMS = words("act appendix article-locator book canon chapter column elocation equation figure folio "
  + "issue line note number opus page paragraph part rule scene section sub-verbo "
  + "supplement table timestamp title-locator verse version volume");

/** Whether `bib[].name` may be this: a standard or number variable, an identifier, the first page, or `title`. */
export const isBibVariable = (name: string): boolean =>
  CSL_VARIABLES.has(name) || Object.hasOwn(CSL_IDENTIFIERS, name) || name === "page-first" || name === "title";

/** Whether `dates[].variable` may be this. */
export const isDateVariable = (name: string): boolean => CSL_DATES.has(name) || name === "issued";
