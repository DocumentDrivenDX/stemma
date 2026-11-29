export { CHECK_DESCRIPTIONS } from "./checks/not-run.ts";
export { findCoordinates } from "./checks/coordinates.ts";
export { PROBLEMS, TEMPLATES } from "./findings.ts";
export * from "./render.ts";
export * from "./report.ts";
export { guarded, IMPLEMENTED_CHECKS, label, recordResults, runChecks } from "./run.ts";
export {
  BUILD_CHECKS, buildBody, type BuildFacts, type CiteFormatProblem, type CiteFormatReason, citeFormatResults, placementResults, uncommittedResults, type UnplacedFigure,
} from "./checks/build.ts";
export * from "./operations.ts";
export * from "./capture.ts";
export * from "./passages.ts";
export { citedPlaces, citesBySection, placeLink, sectionLocator, type SectionLocator, sectionsOf, type Section } from "./sections.ts";
export * from "./repository.ts";
export * from "./verification.ts";
export { activeTexts } from "./checks/structure.ts";
export * from "./lookups.ts";
export { SourceTexts, viewOf, placeOf, preformatted, unitAt, type TextView } from "./matching/texts.ts";
export { heldResults, holding } from "./checks/held.ts";
export { changedResults, dependants, sourceBinding } from "./checks/changed.ts";
export { describeLabels, judgeLocator, locatorResults } from "./checks/locators.ts";
export { quotePageResults, quoteResults } from "./checks/quotes.ts";
export { figuresIn, readNumbers } from "./checks/numbers.ts";
export { titlesMatch, foldName, describedSources } from "./checks/metadata.ts";
export * from "./excerpt.ts";
export { normalizeText } from "./normalize.ts";
export * from "./matching/quote-fold.ts";
export * from "./layout.ts";
export * from "./page-proposal.ts";
export * from "./retire.ts";
export * from "./edit.ts";
export { CITATION_STYLE_NAME, GOVERNING_RECORDS, type InputState, planLogEntry, planSetup, type SetupPlan, type StatedInput } from "./project-start.ts";
export * from "./review.ts";
export {
  type ClaimDifference, compareRestyle, type Difference, type EffectiveVoice, latestProfiles, parseShippedProfile, planVoiceRecord, quotedIn, resolveVoice,
  type RestyleComparison, type ShippedProfile, VOICE_PRECEDENCE, type VoiceRecordPlan,
} from "./voice.ts";
export { annotate, type AnnotationListing, annotationListing, type AnnotationRequest, type ListedAnnotation, planAnnotation } from "./annotations.ts";
export { headingMatches, catalogueTitleMatches, imprintYears, misreadRoman } from "./checks/metadata.ts";
export * from "./research.ts";
export * from "./enrich.ts";
export * from "./locations.ts";
export * from "./states.ts";
export * from "./source-view.ts";
export * from "./original-pages.ts";
export * from "./highlight.ts";
export * from "./highlight-target.ts";
export * from "./manuscript-view.ts";
export * from "./intake-groups.ts";
export { type ChoicePlan, type ChoiceRequest, planChoice, ROUND_ACTIONS, type RoundAction } from "./rounds.ts";
export { renderChoice, renderRoundsStatus, type RoundsStatus, roundsStatus } from "./rounds-status.ts";
export * from "./support.ts";
export { SUPPORT_PASS, supportResults } from "./checks/support.ts";
export * from "./pdf-layout.ts";
export * from "./pdf-manuscript.ts";
export { manuscriptFileResults } from "./checks/manuscript-files.ts";
export { hasManuscript, sourcesByKey } from "./checks/bibliography.ts";
export { cited, manuscriptOf } from "./checks/cited.ts";
export { activeRecords } from "./corpus-index.ts";
