import { LIMITS } from "./capture.ts";
import type { PdfItem } from "./pdf-layout.ts";

export const PDF_MANUSCRIPT_LIMITS = {
  file_bytes: 200 * 1024 * 1024,
  pages: 2_000,
  text_bytes: 20 * 1024 * 1024,
  pieces: 2_000_000,
  annotations: 10_000,
  milliseconds: 300_000,
  memory_bytes: LIMITS.pdf_memory_bytes,
};

export type PdfPageState = "converted" | "blank" | "no_text" | "invisible_text";

export type PdfPiece = PdfItem & { turned?: true };

export interface PdfFactsLine {
  items: PdfPiece[];
  text: string;
}

export interface PdfRect { x0: number; y0: number; x1: number; y1: number }

export interface PdfFactsPage {
  state: PdfPageState;
  width: number;
  height: number;
  rotated: boolean;
  lines: PdfFactsLine[];
  returned: number;
  stamped: number;
  stamps: string[];
  invisible: number;
  images: number;
}

export interface PdfAnnotationFacts {
  page: number;
  subtype: string;
  rect: PdfRect;
  text: string;
  author?: string;
  date?: string;
}

export interface PdfFacts {
  pages: PdfFactsPage[];
  annotations: PdfAnnotationFacts[];
  forms: { page: number; rect: PdfRect; name: string; value: string }[];
  links: { page: number; rect: PdfRect; address?: string }[];
  attachments: { name: string; page?: number }[];
  layers: string[];
  info: { producer?: string; creator?: string };
  tool: { name: string; version: string };
}

export type PdfRefusalCode = "pdf_unreadable" | "pdf_no_text" | "input_limit";

export class PdfRefused extends Error {
  constructor(readonly code: PdfRefusalCode, message: string) {
    super(message);
  }
}

export type PdfFactsPort = (bytes: Uint8Array) => Promise<PdfFacts>;
