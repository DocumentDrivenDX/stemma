// The image checks that `check` runs on each figure of the chapter files
// (CONTRACT-002 C, "Image checks"): its alternative text, its record's credit
// and permission, the resolution a raster picture has at its placed size, and
// what its file's metadata tells. Metadata is reported by kind: no value, a
// position above all, is ever repeated.
import type { Corpus, JsonObject } from "@stemma/records";
import { isObject } from "@stemma/records";
import { type Figure, type FigureImage, figureImages, effectivePpi, IMAGE_PROBLEMS, placedSize, printThreshold, trimOf } from "../figures.ts";
import { result, sortResults } from "../findings.ts";
import { type Metadata, PERSONAL_METADATA, PLACE_METADATA, RASTER_FORMATS, toldKinds } from "../images.ts";
import type { Evidence, Result } from "../report.ts";

export const figureEvidence = (figure: Figure): Evidence[] => [
  { name: "manuscript_position", class: "location", value: `${figure.path}, line ${figure.line}, column ${figure.column}` },
  { name: "figure", class: "location", value: figure.id },
];

/** A finding is about one figure and one file: another file at the figure is another finding. */
export const figureLocus = (figure: Figure): string => `${figure.chapter}#${figure.id}#${figure.sha256}`;

const fileEvidence = (image: FigureImage): Evidence[] => (image.file === undefined ? [] : [{ name: "image_file", class: "location", value: image.file }]);

/** The result of one check that could not read the image, with why. */
const unread = (check: string, image: FigureImage): Result => result({
  check, outcome: "unverifiable", reason: "image_unreadable", subject: image.figure.path, locus: figureLocus(image.figure),
  evidence: [
    ...figureEvidence(image.figure), ...fileEvidence(image),
    { name: "problem", class: "metadata", value: `${IMAGE_PROBLEMS[image.problem!]}${image.detail ? `: ${image.detail}` : ""}` },
  ],
});

export const altResults = (corpus: Corpus): Result[] => sortResults(figureImages(corpus).map(({ figure }) => {
  const held = figure.alt !== undefined && figure.alt.trim() !== "";
  return result({
    check: "image.alt", outcome: held ? "pass" : "fail", ...(held ? {} : { reason: "no_alt" }), subject: figure.path, locus: figureLocus(figure),
    evidence: figureEvidence(figure),
  });
}));

const said = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** Which field of an image record states a permission, if one does. A licence is a stated basis for use; whether it covers this use is not judged. */
export function permissionField(record: JsonObject): string | undefined {
  if (said(record.permission)) return "permission";
  const rights = isObject(record.rights) ? record.rights : {};
  return said(rights.permission_note) ? "rights.permission_note" : said(rights.license) ? "rights.license" : undefined;
}

function recorded(corpus: Corpus, check: "image.credit" | "image.permission", reason: string, field: (record: JsonObject) => string | undefined): Result[] {
  return sortResults(figureImages(corpus).map((image) => {
    const base = { check, subject: image.figure.path, locus: figureLocus(image.figure) };
    const evidence = [...figureEvidence(image.figure), ...fileEvidence(image)];
    if (!image.record) return result({ ...base, outcome: "unverifiable", reason: "no_image_record", evidence });
    const stated = field(image.record);
    return result({
      ...base, outcome: stated === undefined ? "fail" : "pass", ...(stated === undefined ? { reason } : {}),
      evidence: [...evidence, { name: "image_record", class: "location", value: String(image.record.id) }, ...(stated === undefined ? [] : [{ name: "stated_in", class: "metadata" as const, value: stated }])],
    });
  }));
}

export const creditResults = (corpus: Corpus): Result[] => recorded(corpus, "image.credit", "no_credit", (r) => (said(r.credit) ? "credit" : undefined));
export const permissionResults = (corpus: Corpus): Result[] => recorded(corpus, "image.permission", "no_permission", permissionField);

const millimetres = (points: number): string => `${Math.round((points * 25.4) / 72)} mm`;

export function resolutionResults(corpus: Corpus): Result[] {
  const check = "image.resolution";
  const threshold = printThreshold(corpus);
  const trim = trimOf(corpus);
  return sortResults(figureImages(corpus).flatMap((image) => {
    const { figure, facts } = image;
    // A drawing has no resolution of its own.
    if (facts && !RASTER_FORMATS.includes(facts.format)) return [];
    if (!facts || !facts.width || !facts.height || image.problem) return [unread(check, image)];
    const size = placedSize(trim, figure, facts);
    const ppi = effectivePpi(facts.width, size.width);
    // Compared as it is shown, so that a finding never reads "300, below 300".
    const low = Math.round(ppi) < threshold.ppi;
    return [result({
      check, outcome: low ? "fail" : "pass", ...(low ? { reason: "below_threshold" } : {}), subject: figure.path, locus: figureLocus(figure),
      evidence: [
        ...figureEvidence(figure), ...fileEvidence(image),
        { name: "pixels", class: "metadata", value: `${facts.width} by ${facts.height}` },
        { name: "placed_size", class: "metadata", value: `${millimetres(size.width)} by ${millimetres(size.height!)}, for trim size ${trim}` },
        { name: "effective_ppi", class: "metadata", value: String(Math.round(ppi)) },
        { name: "threshold_ppi", class: "metadata", value: `${threshold.ppi}${threshold.set ? ", from book_style.print_threshold_ppi" : ", the default"}` },
      ],
    })];
  }));
}

const tells = (metadata: Metadata, kinds: readonly string[]): boolean => kinds.some((kind) => metadata.kinds.has(kind as never));

/** Which finding a file's metadata gives, if any: a place above all, then what can name someone. */
export const metadataReason = (metadata: Metadata): "location_metadata" | "personal_metadata" | undefined =>
  (tells(metadata, PLACE_METADATA) ? "location_metadata" : tells(metadata, PERSONAL_METADATA) ? "personal_metadata" : undefined);

export const PDF_METADATA_COVERAGE = "In a PDF only the JPEG pictures stored as they are were looked at. Its own properties, attachments and other data were not read.";

export function metadataResults(corpus: Corpus): Result[] {
  const check = "image.metadata";
  return sortResults(figureImages(corpus).map((image) => {
    const { figure, facts } = image;
    if (!facts || image.problem === "image_broken") return unread(check, image);
    const reason = metadataReason(facts.metadata);
    const kinds = toldKinds(facts.metadata);
    return result({
      check, outcome: reason ? "fail" : "pass", ...(reason ? { reason } : {}), subject: figure.path, locus: figureLocus(figure),
      evidence: [
        ...figureEvidence(figure), ...fileEvidence(image),
        { name: "metadata_found", class: "metadata", value: kinds.length === 0 ? "none of the kinds looked for" : `${kinds.join("; ")}. The values are not repeated.` },
        ...(facts.format === "pdf" ? [{ name: "coverage", class: "metadata" as const, value: PDF_METADATA_COVERAGE }] : []),
      ],
    });
  }));
}
