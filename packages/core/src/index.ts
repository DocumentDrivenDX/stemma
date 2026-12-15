export { CHECK_DESCRIPTIONS } from "./checks/not-run.ts";
export { findCoordinates } from "./checks/coordinates.ts";
export { PROBLEMS, TEMPLATES } from "./findings.ts";
export * from "./render.ts";
export * from "./report.ts";
export { guarded, IMPLEMENTED_CHECKS, label, recordResults, runChecks } from "./run.ts";
export {
  BUILD_CHECKS, buildBody, type BuildFacts, type CiteFormatProblem, type CiteFormatReason, citeFormatResults, type LeftOutChapter, leftOutResults,
  type MissingCharacter, missingCharacterResults, placementResults, uncommittedResults, type UnconvertedBlock, unconvertedResults, type UnplacedFigure,
  archivalResults, carriedMetadataResults, type NoArchivalPdf, type PlacementReason, printResults, type VectorFinding, vectorResults,
} from "./checks/build.ts";
export * from "./images.ts";
export * from "./figures.ts";
export { metadataReason, PDF_METADATA_COVERAGE, permissionField } from "./checks/images.ts";
export * from "./operations.ts";
export * from "./report-records.ts";
export * from "./capture.ts";
export * from "./passages.ts";
export * from "./passage-batch.ts";
export * from "./table-rows.ts";
export { citedPlaces, citesBySection, placeLink, sectionLocator, type SectionLocator, sectionsOf, type Section } from "./sections.ts";
export * from "./repository.ts";
export * from "./verification.ts";
export { activeTexts } from "./checks/structure.ts";
export type { FreshComparison } from "./checks/original.ts";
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
export { MARK_LIMITS, type MarkPlan, type MarkRequest, planRestrictedMark, planRestrictedSet, PUBLIC_NOTICE, refuseRestrictedWrite } from "./restricted.ts";
export * from "./restricted-match.ts";
export { guardedEntries, needsStore, recordedRestricted, restrictedResults, WITHHELD_VALUE, withholdFindings, withholdRestricted, withholdValues } from "./checks/restricted.ts";
export { result, sortResults } from "./findings.ts";
export * from "./composition.ts";
export { AUDIT_STAGES, CONFIRMED_WHAT, type AuditBasis,type AuditEntry, type AuditPlan, type AuditRequest, type AuditStage, planAuditRecord, rivalStageSaved } from "./audit.ts";
export {
  type Disclosure, DISCLOSURE_LIMITS, DISCLOSURE_SCHEMA, disclosureOf, type DisclosureRequest, NO_AI_RECORDED, renderDisclosure,
} from "./disclosure.ts";
export * from "./suggestions.ts";
export { CITATION_STYLE_NAME, GOVERNING_RECORDS, type InputState, planLogEntry, planSetup, type SetupPlan, type StatedInput } from "./project-start.ts";
export * from "./review.ts";
export {
  type ClaimDifference, compareRestyle, type Difference, type EffectiveVoice, latestProfiles, parseShippedProfile, planVoiceRecord, quotedIn, resolveVoice,
  type RestyleComparison, type ShippedProfile, VOICE_PRECEDENCE, type VoiceRecordPlan,
} from "./voice.ts";
export { annotate, type AnnotationListing, annotationListing, type AnnotationRequest, type ListedAnnotation, planAnnotation } from "./annotations.ts";
export { headingMatches, catalogueTitleMatches, imprintYears, misreadRoman } from "./checks/metadata.ts";
export * from "./research.ts";
export { CORPUS_METHOD, CORPUS_PLACES, type CorpusReport, planCorpusSearchRecord, searchCorpus } from "./corpus-search.ts";
export { compareLimits, hostOf, type Likeness, type LimitReport, planResearchRecord, type RecordedCandidate, type ResearchRecordPlan, SEARCH_CANDIDATES, searchesListing } from "./research-record.ts";
export { type CoverageReport, researchCoverage } from "./research-coverage.ts";
export * from "./enrich.ts";
export * from "./locations.ts";
export * from "./states.ts";
export * from "./source-view.ts";
export * from "./passage-link.ts";
export * from "./original-pages.ts";
export * from "./highlight.ts";
export * from "./highlight-target.ts";
export * from "./manuscript-view.ts";
export * from "./evidence-documents.ts";
export * from "./document-text.ts";
export * from "./document-file.ts";
export * from "./intake-groups.ts";
export * from "./attribution-verbs.ts";
export { type ChoicePlan, type ChoiceRequest, planChoice, ROUND_ACTIONS, type RoundAction } from "./rounds.ts";
export { renderChoice, renderRoundsStatus, type RoundsStatus, roundsStatus } from "./rounds-status.ts";
export * from "./support.ts";
export * from "./support-context.ts";
export { SUPPORT_PASS, supportResults } from "./checks/support.ts";
export * from "./pdf-layout.ts";
export * from "./pdf-manuscript.ts";
export { manuscriptFileResults } from "./checks/manuscript-files.ts";
export { documentBlocks, documentPlacements, type Placement } from "./checks/documents.ts";
export { hasManuscript, sourcesByKey } from "./checks/bibliography.ts";
export { cited, keptHyphensOf, manuscriptOf } from "./checks/cited.ts";
export { activeRecords } from "./corpus-index.ts";
export { sentenceClaims, sentenceLoci } from "./sentence-loci.ts";
export * from "./typeset-pages.ts";
export * from "./source-guard.ts";
export * from "./reviewer-scrub.ts";
export * from "./reviewer-report.ts";
export { generatedLeakResults, type GeneratedPart, leaked, type PdfPageTexts, pdfLeakResults, type PdfScan } from "./checks/package-leak.ts";
export { type CommentImport, type ImportedComment, type NotImportedReason, planCommentImport, readCommentFile } from "./review-comments.ts";
export * from "./specialist.ts";
export * from "./status.ts";
export * from "./ledger.ts";
export * from "./rulings.ts";
