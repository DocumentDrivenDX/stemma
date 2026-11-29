// The figures of the chapter files, the image file each names, and the size it
// is placed at (CONTRACT-006 G, "Images"). A figure names its file by SHA-256;
// an image record with that digest says where in the project the file is. The
// checks and the build read the same bytes, once for one reading of a project.
import type { Node } from "@stemma/manuscript";
import { type AssetProblem, type Corpus, isObject, isRetired, type JsonObject, sha256 } from "@stemma/records";
import { manuscriptOf } from "./checks/cited.ts";
import { type ImageFacts, imageFacts, MOST_PIXELS } from "./images.ts";

/** The text area of each trim size, in points: its width and height. The build's pages have these (CONTRACT-006 G). */
export const TEXT_AREA: Record<string, { width: number; height: number }> = {
  "6x9in": { width: 322, height: 532 }, "5.5x8.5in": { width: 293, height: 504 }, a5: { width: 315, height: 481 },
};
export const DEFAULT_TRIM = "6x9in";
/** What an alternatives block takes of the text's width, in points. */
const ALTERNATIVES_INSET = 10;
/** The share of the text's height a figure's image may take, which leaves room for its caption. */
const HEIGHT_SHARE = 0.8;

export const DEFAULT_PRINT_THRESHOLD = 300;

export const trimOf = (corpus: Corpus): string => {
  const stated = corpus.settings.data?.trim_size;
  return typeof stated === "string" && Object.hasOwn(TEXT_AREA, stated) ? stated : DEFAULT_TRIM;
};

/** The pixels per inch below which a placed raster picture is reported, and whether the project set it. */
export function printThreshold(corpus: Corpus): { ppi: number; set: boolean } {
  const style = corpus.settings.data?.book_style;
  const stated = isObject(style) ? style.print_threshold_ppi : undefined;
  return typeof stated === "number" && Number.isSafeInteger(stated) && stated > 0 ? { ppi: stated, set: true } : { ppi: DEFAULT_PRINT_THRESHOLD, set: false };
}

export interface Figure {
  path: string;
  line: number;
  column: number;
  chapter: string;
  id: string;
  sha256: string;
  media: string;
  alt?: string;
  /** The percentage of the text's width asked for. */
  width?: string;
  inAlternatives: boolean;
}

/** Why a figure's image cannot be read as one. */
export type ImageProblem =
  | "no_image_record" | "record_differs" | "no_file_path" | "file_differs" | "unknown_format" | "image_broken" | "too_many_pixels" | AssetProblem;

export const IMAGE_PROBLEMS: Record<ImageProblem, string> = {
  no_image_record: "no image record in effect has the file's SHA-256, so nothing says where the file is",
  record_differs: "the image record for this figure's ID states another SHA-256 than the figure block does",
  no_file_path: "the image record states no file_path",
  refused_path: "the record's file_path is not a path inside the project, or is under sources/ or records/, so nothing was read",
  not_here: "no files can be read from this copy of the project",
  missing: "there is no file at the record's file_path",
  link: "the path leads through a symbolic link or out of the project, which is not followed",
  not_a_file: "the path is not a plain file",
  too_large: "the file is over 500 MiB",
  unreadable: "the file cannot be read",
  file_differs: "the file there is not the one the figure block names: its SHA-256 differs",
  unknown_format: "it is none of the formats Stemma reads: PNG, JPEG, GIF, WebP, SVG, PDF, TIFF and EPS",
  image_broken: "the file cannot be read as the format it starts as",
  too_many_pixels: `a side of the picture is over ${MOST_PIXELS} pixels`,
};

export interface FigureImage {
  figure: Figure;
  /** The image record in effect that has the figure's SHA-256. */
  record?: JsonObject;
  /** The project path of the file, where a record gives one. */
  file?: string;
  /** The file's bytes and what they are, where it could be read as the file the figure names. */
  bytes?: Uint8Array;
  facts?: ImageFacts;
  problem?: ImageProblem;
  /** What more there is to say of the problem, from the reader's own words. */
  detail?: string;
}

export function figuresOf(corpus: Corpus): Figure[] {
  const out: Figure[] = [];
  for (const chapter of manuscriptOf(corpus).chapters) {
    const walk = (nodes: Node[], inAlternatives: boolean): void => {
      for (const node of nodes) {
        if (node.type === "figure") {
          out.push({
            path: chapter.path, line: node.line, column: node.column, chapter: chapter.id, id: node.id, sha256: node.sha256, media: node.media,
            ...(node.alt === undefined ? {} : { alt: node.alt }), ...(node.width === undefined ? {} : { width: node.width }), inAlternatives,
          });
        } else if (node.type === "alternatives") walk(node.children, true);
        else if (node.type === "quote") walk(node.children, inAlternatives);
        else if (node.type === "list") for (const item of node.items) walk(item, inAlternatives);
      }
    };
    walk(chapter.body, false);
    for (const note of chapter.notes) walk(note.children, false);
  }
  return out;
}

const read = new WeakMap<Corpus, FigureImage[]>();

export function figureImages(corpus: Corpus): FigureImage[] {
  let held = read.get(corpus);
  if (held) return held;
  const records = corpus.records.flatMap((f) => (f.state === "ok" && f.data?.kind === "image" && !isRetired(f.data) ? [f.data] : []));
  /** Each file once, however many figures or records name it. */
  const files = new Map<string, ReturnType<typeof load>>();
  const load = (path: string) => {
    const found = corpus.asset(path);
    if ("problem" in found) return found;
    const digest = sha256(found.bytes);
    const facts = imageFacts(found.bytes);
    return { bytes: found.bytes, digest, ...(facts ? { facts } : {}) };
  };
  const one = (figure: Figure): FigureImage => {
    // A record that names this figure is preferred among those with the file's digest.
    const matching = records.filter((r) => r.file_sha256 === figure.sha256)
      .sort((a, b) => Number(b.figure_id === figure.id) - Number(a.figure_id === figure.id));
    const record = matching[0];
    if (!record) return { figure, problem: records.some((r) => r.figure_id === figure.id) ? "record_differs" : "no_image_record" };
    const paths = [...new Set(matching.flatMap((r) => (typeof r.file_path === "string" ? [r.file_path] : [])))];
    if (paths.length === 0) return { figure, record, problem: "no_file_path" };
    let failed: FigureImage | undefined;
    for (const path of paths) {
      let found = files.get(path);
      if (!found) files.set(path, found = load(path));
      const base = { figure, record, file: path };
      if ("problem" in found) failed ??= { ...base, problem: found.problem };
      else if (found.digest !== figure.sha256) failed ??= { ...base, problem: "file_differs" };
      else if (!found.facts) return { ...base, problem: "unknown_format" };
      else {
        const full = { ...base, bytes: found.bytes, facts: found.facts };
        if (found.facts.broken !== undefined) return { ...full, problem: "image_broken", detail: found.facts.broken };
        const pixels = found.facts.format !== "svg" && found.facts.format !== "eps" && found.facts.format !== "pdf";
        return pixels && Math.max(found.facts.width ?? 0, found.facts.height ?? 0) > MOST_PIXELS ? { ...full, problem: "too_many_pixels" } : full;
      }
    }
    return failed!;
  };
  read.set(corpus, held = figuresOf(corpus).map(one));
  return held;
}

export interface PlacedSize {
  /** In points. The height is absent where the picture's own size is not known. */
  width: number;
  height?: number;
}

/** The size a figure's image is set at: the width asked for, made narrower where it would be too tall for the page. */
export function placedSize(trim: string, figure: Figure, size: { width?: number | undefined; height?: number | undefined }): PlacedSize {
  const area = TEXT_AREA[trim] ?? TEXT_AREA[DEFAULT_TRIM]!;
  const percent = figure.width === undefined ? 100 : Number.parseFloat(figure.width);
  const width = (area.width - (figure.inAlternatives ? ALTERNATIVES_INSET : 0)) * (percent / 100);
  if (!size.width || !size.height) return { width };
  const height = (width * size.height) / size.width;
  const most = area.height * HEIGHT_SHARE;
  return height <= most ? { width, height } : { width: (most * size.width) / size.height, height: most };
}

/** The pixels of a raster picture for each inch of its placed width. */
export const effectivePpi = (pixels: number, placedPoints: number): number => pixels / (placedPoints / 72);
