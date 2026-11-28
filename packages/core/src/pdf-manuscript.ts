// The port for the page facts of a PDF manuscript (CONTRACT-003 I; SD-015, "PDF
// manuscripts"). `packages/extract` reads them with the pinned PDF library, in a
// process of its own that the command line starts; `packages/intake` reads
// structure from them. The shapes here are Stemma's, not the library's.
import { LIMITS } from "./capture.ts";
import type { PdfItem } from "./pdf-layout.ts";

/** CONTRACT-003 I, "Limits and damage". */
export const PDF_MANUSCRIPT_LIMITS = {
  file_bytes: 200 * 1024 * 1024,
  pages: 2_000,
  text_bytes: 20 * 1024 * 1024,
  pieces: 2_000_000,
  annotations: 10_000,
  milliseconds: 300_000,
  /** Resident memory at which the reading process is ended, as for any reading of a PDF (CONTRACT-002 B). */
  memory_bytes: LIMITS.pdf_memory_bytes,
};

export type PdfPageState = "converted" | "blank" | "no_text" | "invisible_text";

/** A piece of text on a page. `turned` text does not run left to right along the page's own lines. */
export type PdfPiece = PdfItem & { turned?: true };

export interface PdfFactsLine {
  items: PdfPiece[];
  /** The pieces' texts, one after another. */
  text: string;
}

export interface PdfRect { x0: number; y0: number; x1: number; y1: number }

export interface PdfFactsPage {
  state: PdfPageState;
  width: number;
  height: number;
  /** The file turns the whole page. */
  rotated: boolean;
  /** The lines that hold ink, in the file's order, after download stamps are removed. Empty unless the page is converted. */
  lines: PdfFactsLine[];
  /** Characters other than white space the library returned for the page's text, and how many of them download stamps removed. */
  returned: number;
  stamped: number;
  /** The download-stamp rules that removed something. Their words are never kept. */
  stamps: string[];
  /** How many characters are drawn in a mode that neither fills nor strokes them. */
  invisible: number;
  /** How many times the page paints an image. */
  images: number;
}

/** An annotation that is not a link or a form field. */
export interface PdfAnnotationFacts {
  page: number;
  subtype: string;
  rect: PdfRect;
  text: string;
  author?: string;
  /** As the file writes it. */
  date?: string;
}

export interface PdfFacts {
  pages: PdfFactsPage[];
  annotations: PdfAnnotationFacts[];
  forms: { page: number; rect: PdfRect; name: string; value: string }[];
  links: { page: number; rect: PdfRect; address?: string }[];
  /** Named, and never opened. */
  attachments: { name: string; page?: number }[];
  /** The names of the optional content groups (layers). */
  layers: string[];
  /** What the file states about itself. */
  info: { producer?: string; creator?: string };
  tool: { name: string; version: string };
}

export type PdfRefusalCode = "pdf_unreadable" | "pdf_no_text" | "input_limit";

/** A PDF manuscript that is not read at all. Nothing is written for it. */
export class PdfRefused extends Error {
  constructor(readonly code: PdfRefusalCode, message: string) {
    super(message);
  }
}

/** Reads a PDF's page facts under `PDF_MANUSCRIPT_LIMITS`, or throws `PdfRefused`. */
export type PdfFactsPort = (bytes: Uint8Array) => Promise<PdfFacts>;
