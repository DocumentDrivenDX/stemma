export * from "./document.ts";
export { PROFILE, yearForms } from "./text.ts";
export {
  type Entry,
  type EntryFlag,
  type EntryReading,
  readEntry,
  readReferenceLists,
  type ReferenceList,
} from "./lists.ts";
export * from "./match.ts";
export * from "./pdf-reader.ts";
export { compareWorks, describe } from "./works.ts";
export { noteContextFor, supportHints } from "./context-hints.ts";
export * from "./word-reading.ts";
export { readWord, WORD_LIMITS, WordError, type WordLimits } from "./word.ts";
export * from "./legacy.ts";
export * from "./legacy-import.ts";
export * from "./legacy-export.ts";
export {
  type IntakeReport,
  NotTakenOver,
  planTakeover,
  RepeatedChapter,
  TAKEOVER_COVERAGE,
  TakeoverDefect,
  type TakeoverPlan,
  type TakeoverRequest,
  TakeoverRefused,
} from "./takeover.ts";
export type { AgainReport } from "./takeover-again.ts";
export {
  type PdfIntake,
  PDF_TAKEOVER_COVERAGE,
  readPdfManuscript,
} from "./takeover-pdf.ts";
export { type LibraryFile, LibraryFailed } from "./takeover-libraries.ts";
