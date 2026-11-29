// What a build does with each figure's image (CONTRACT-006 G, "Images"): the
// copy it places, made without resampling and without the metadata the PDF would
// carry; the conversion of a TIFF or EPS by a converter the author names; what a
// vector figure keeps; and why any other figure is set as a labelled box. The
// author's files are only read.
import {
  effectivePpi, type Figure, type FigureImage, figureImages, IMAGE_PROBLEMS, imageFacts, type ImageFacts, type ImageFormat, type ImageProblem,
  MEDIA_TYPES, PDF_METADATA_COVERAGE, placedCopy, PLACED_FORMATS, placedSize, type PlacementReason, RASTER_FORMATS, toldKinds, trimOf,
  type UnplacedFigure, type VectorFinding,
} from "@stemma/core";
import { assetDirectory, openPdf } from "@stemma/extract";
import { type Converter, type ConvertedFrom, convertImage, figureKey, findConverter, type SetImage } from "@stemma/publish";
import { type Corpus, sha256 } from "@stemma/records";

/** The converters the command names: nothing in the project can name one. */
export interface ConverterNames { tiff?: string; eps?: string }

export interface Conversion {
  tool: { name: string; version: string };
  input_sha256: string;
  output_sha256: string;
  losses: string[];
}

export interface PlacedImage extends SetImage {
  key: string;
  figure: Figure;
  file: string;
  bytes: Uint8Array;
  format: ImageFormat;
  input_sha256: string;
  ppi?: number;
  /** The kinds of metadata the author's file holds, which the copy placed leaves out as far as the notes say. */
  metadata: string[];
  conversion?: Conversion;
  /** A picture of four colour channels, which may be CMYK. */
  cmyk: boolean;
}

export interface ImagePlan {
  placed: PlacedImage[];
  unplaced: UnplacedFigure[];
  vector: VectorFinding[];
  notes: string[];
  /** The converters that were run, whether or not what they wrote was placed. */
  ran?: string[];
}

export const EMPTY_PLAN: ImagePlan = { placed: [], unplaced: [], vector: [], notes: [] };

const REASONS: Record<ImageProblem, PlacementReason> = {
  no_image_record: "no_image_record", record_differs: "no_image_record", no_file_path: "no_image_record",
  refused_path: "file_not_read", not_here: "file_not_read", missing: "file_not_read", link: "file_not_read", not_a_file: "file_not_read",
  too_large: "file_not_read", unreadable: "file_not_read", file_differs: "file_differs",
  unknown_format: "format_not_placed", image_broken: "format_not_placed", too_many_pixels: "format_not_placed",
};

/** The faces the typesetter holds itself, so that a drawing's text in one of them is set in it. */
const BUILT_IN_FAMILIES = new Set(["libertinus serif", "new computer modern", "new computer modern math", "dejavu sans mono"]);

interface PdfFigure {
  pages: number;
  width: number;
  height: number;
  /** The first page paints pictures and draws and writes nothing. */
  picturesOnly: boolean;
  pictures: number;
  unembedded: string[];
}

/** The library says of the drawing module the plugin does not ship, on the stream a --format json answer has to itself. */
export async function quietly<T>(work: () => Promise<T>): Promise<T> {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await work();
  } finally {
    Object.assign(console, { log, warn });
  }
}

async function readPdfFigure(bytes: Uint8Array): Promise<PdfFigure> {
  const { pdfjs, task } = await openPdf(bytes, assetDirectory(), true, true);
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const { width, height } = page.getViewport({ scale: 1 });
    const operators = await page.getOperatorList();
    const { OPS } = pdfjs;
    const paints = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject]);
    const pictures = operators.fnArray.filter((fn) => paints.has(fn)).length;
    const draws = operators.fnArray.some((fn) => fn === OPS.constructPath || fn === OPS.showText || fn === OPS.shadingFill);
    const fonts = new Set(operators.fnArray.flatMap((fn, i) => (fn === OPS.setFont ? [String(operators.argsArray[i][0])] : [])));
    const unembedded = [...fonts].flatMap((id) => {
      const font = page.commonObjs.has(id) ? page.commonObjs.get(id) as { name?: string; missingFile?: boolean } : undefined;
      return font?.missingFile ? [font.name ?? "an unnamed font"] : [];
    });
    return { pages: document.numPages, width, height, picturesOnly: pictures > 0 && !draws, pictures, unembedded: [...new Set(unembedded)].sort() };
  } finally {
    await task.destroy();
  }
}

const extension = (format: ImageFormat): string => (format === "jpeg" ? "jpg" : format);

/** What a conversion from TIFF did not keep, from what both files state. */
function lossesOf(from: ImageFacts, to: ImageFacts): string[] {
  return [
    ...(from.cmyk ? ["CMYK colour is not kept: a PNG holds none"] : []),
    ...(from.bits !== undefined && to.bits !== undefined && to.bits < from.bits ? [`colour depth is reduced from ${from.bits} to ${to.bits} bits a channel`] : []),
    ...(!from.cmyk && from.channels !== undefined && to.channels !== undefined && to.channels < Math.min(from.channels, 3) ? ["colour channels are fewer than in the TIFF"] : []),
    ...((from.pages ?? 1) > 1 ? [`the TIFF holds ${from.pages} pictures, and only what the converter wrote, one picture, is placed`] : []),
  ];
}

class Unplaced {
  constructor(readonly reason: PlacementReason, readonly why: string) {}
}

export async function planImages(corpus: Corpus, root: string, named: ConverterNames = {}): Promise<ImagePlan> {
  const images = figureImages(corpus);
  const trim = trimOf(corpus);
  const plan: ImagePlan = { placed: [], unplaced: [], vector: [], notes: [] };
  const converters = new Map<ConvertedFrom, ReturnType<typeof findConverter>>();
  const converterFor = (from: ConvertedFrom): Converter => {
    const name = named[from];
    if (name === undefined) {
      throw new Unplaced("no_converter", `the file is ${from.toUpperCase()}, which the typesetter does not read, and the command names no --${from}-converter`);
    }
    let found = converters.get(from);
    if (!found) converters.set(from, found = findConverter(name, root));
    if ("problem" in found) throw new Unplaced("conversion_failed", found.problem);
    return found;
  };
  const converted = new Map<string, { bytes: Uint8Array; sha256: string } | { problem: string }>();

  async function place(image: FigureImage, number: number): Promise<void> {
    const { figure } = image;
    if (image.problem) throw new Unplaced(REASONS[image.problem], `${IMAGE_PROBLEMS[image.problem]}${image.detail ? `: ${image.detail}` : ""}`);
    const original = image.facts!;
    const inputDigest = figure.sha256;
    let facts = original;
    let bytes = image.bytes!;
    let conversion: Conversion | undefined;
    if (!PLACED_FORMATS.includes(original.format)) {
      const from = original.format as ConvertedFrom;
      const converter = converterFor(from);
      let made = converted.get(inputDigest);
      if (!made) {
        converted.set(inputDigest, made = convertImage(converter, from, bytes));
        if (!plan.ran?.includes(converter.name)) (plan.ran ??= []).push(converter.name);
      }
      if ("problem" in made) throw new Unplaced("conversion_failed", made.problem);
      const after = imageFacts(made.bytes);
      const fits = from === "tiff" ? ["png", "jpeg"] : ["pdf", "svg", "png", "jpeg"];
      if (!after || after.broken !== undefined || !fits.includes(after.format)) {
        throw new Unplaced("conversion_failed", `what ${converter.name} wrote is not a ${fits.join(" or ").toUpperCase()} file that can be read`);
      }
      // Pixels are placed as the author's file has them: a converter that scales them has resampled the picture.
      if (from === "tiff" && (after.width !== original.width || after.height !== original.height)) {
        throw new Unplaced("conversion_failed", `${converter.name} gave ${after.width} by ${after.height} pixels for a picture of ${original.width} by ${original.height}, so it is not placed`);
      }
      conversion = {
        tool: { name: converter.name, version: converter.version }, input_sha256: inputDigest, output_sha256: made.sha256,
        losses: from === "tiff" ? lossesOf(original, after) : [],
      };
      facts = after;
      bytes = made.bytes;
    }
    if (facts.vector?.external) {
      throw new Unplaced("format_not_placed", "the drawing loads another file, an address, or another drawing: a build places only what one file holds, so embed the picture in it");
    }
    const copy = placedCopy(bytes, facts);
    if (!copy) throw new Unplaced("format_not_placed", "a copy without the file's metadata could not be made, since a picture inside it cannot be read");
    let pdf: PdfFigure | undefined;
    if (facts.format === "pdf") {
      try {
        pdf = await quietly(() => readPdfFigure(copy));
      } catch {
        throw new Unplaced("format_not_placed", "the PDF cannot be read: it may be damaged or protected by a password");
      }
    }
    const size = placedSize(trim, figure, pdf ?? facts);
    const raster = RASTER_FORMATS.includes(facts.format);
    plan.placed.push({
      key: figureKey(figure.path, figure.line, figure.column), figure, file: image.file!, asset: `assets/figure-${number}.${extension(facts.format)}`,
      bytes: copy, format: facts.format, size, input_sha256: inputDigest,
      ...(raster && facts.width ? { ppi: Math.round(effectivePpi(facts.width, size.width)) } : {}),
      metadata: toldKinds(original.metadata), ...(conversion ? { conversion } : {}),
      cmyk: Boolean(facts.format === "jpeg" && facts.cmyk),
    });
    const finding = (check: VectorFinding["check"], outcome: VectorFinding["outcome"], reason?: VectorFinding["reason"], detail?: string) =>
      plan.vector.push({ figure, file: image.file!, check, outcome, ...(reason ? { reason } : {}), ...(detail ? { detail } : {}) });
    if (conversion && original.format === "eps" && raster) {
      finding("image.vector", "fail", "content_changes", `the converter ${conversion.tool.name} gave a picture of ${facts.width} by ${facts.height} pixels, ${Math.round(effectivePpi(facts.width!, size.width))} to the inch as placed, so the EPS drawing did not stay vector`);
    }
    if (facts.vector) {
      const { rasterized, dropped, pictures, text } = facts.vector;
      const changes = [
        ...rasterized.map((what) => `becomes pixels: ${what}`), ...dropped.map((what) => `is left out: ${what}`),
        ...(pictures ? ["holds pictures made of pixels, whose resolution is not worked out"] : []),
      ];
      finding("image.vector", changes.length > 0 ? "fail" : "pass", changes.length > 0 ? "content_changes" : undefined, changes.join("; ") || "none of the features Stemma looks for");
      if (text !== undefined) {
        const builtIn = text.length > 0 && text.every((family) => BUILT_IN_FAMILIES.has(family.toLowerCase()));
        finding("image.font", builtIn ? "pass" : "fail", builtIn ? undefined : "font_may_differ", `the drawing's text names ${text.length > 0 ? text.join(", ") : "no font family"}`);
      }
    }
    if (pdf) {
      if (pdf.picturesOnly) finding("image.vector", "fail", "content_changes", "its first page paints only pictures made of pixels, whose resolution is not worked out");
      else finding("image.vector", "pass", undefined, pdf.pictures > 0 ? `a PDF page, placed as it is; it paints ${pdf.pictures} picture(s) of pixels, whose resolution is not worked out` : "a PDF page, placed as it is");
      if (pdf.unembedded.length > 0) finding("image.font", "fail", "font_not_embedded", `not held in the file: ${pdf.unembedded.join(", ")}`);
      else finding("image.font", "pass");
      if (pdf.pages > 1) plan.notes.push(`Figure ${figure.id}: its PDF has ${pdf.pages} pages, and only the first is placed.`);
    }
    if (!MEDIA_TYPES[original.format].includes(figure.media)) {
      plan.notes.push(`Figure ${figure.id}: its block states media="${figure.media}", and the file is ${MEDIA_TYPES[original.format][0]}. The file was read by what it holds.`);
    }
  }

  for (const [i, image] of images.entries()) {
    try {
      await place(image, i + 1);
    } catch (error) {
      if (!(error instanceof Unplaced)) throw error;
      plan.unplaced.push({ figure: image.figure, reason: error.reason, why: error.why, ...(image.file === undefined ? {} : { file: image.file }) });
    }
  }
  return plan;
}

/** What the report and the screen say of the images a build placed. */
export function imageNotes(plan: ImagePlan): string[] {
  if (plan.placed.length === 0) return plan.notes;
  const converted = plan.placed.filter((p) => p.conversion);
  const told = plan.placed.filter((p) => p.metadata.length > 0);
  return [
    `Images placed: ${plan.placed.length}, none resampled. Each is set from a copy made for this build; your files are not changed. A copy keeps colour profiles (ICC, in PNG the iCCP chunk) and a PNG's suggested palettes (sPLT): Stemma does not read them, and they can hold names.`,
    ...(told.length === 0 ? [] : [
      `Metadata: the files of ${told.map((p) => p.figure.id).join(", ")} hold metadata (image.metadata says of what kinds). The copies leave out the metadata of JPEG and PNG files, of the JPEG and PNG pictures an SVG holds, and of the JPEG pictures a PDF holds as they are; the typesetter takes none from a GIF, a WebP, or an SVG's own text.`]),
    ...(plan.placed.some((p) => p.format === "pdf") ? [`A PDF figure's page is placed. ${PDF_METADATA_COVERAGE} A picture it holds compressed a second time keeps its metadata, which the finished PDF is looked through for.`] : []),
    ...converted.map((p) => `Figure ${p.figure.id} was converted by ${p.conversion!.tool.name} (${p.conversion!.tool.version}), a program named on this command line. Stemma does not contain it: it ran with your rights. ${p.conversion!.losses.length > 0 ? `Not kept: ${p.conversion!.losses.join("; ")}.` : "No loss was seen in what the two files state; colours were not compared."}`),
    ...plan.notes,
  ];
}

/** The images as the build record lists them. */
export const imageRecords = (plan: ImagePlan) => plan.placed.map((p) => ({
  figure: p.figure.id, chapter: p.figure.chapter, file: p.file, input_sha256: p.input_sha256, placed_sha256: sha256(p.bytes), format: p.format,
  width_pt: p.size.width.toFixed(2), ...(p.size.height === undefined ? {} : { height_pt: p.size.height.toFixed(2) }),
  ...(p.ppi === undefined ? {} : { effective_ppi: p.ppi }), ...(p.conversion ? { conversion: p.conversion } : {}),
}));
