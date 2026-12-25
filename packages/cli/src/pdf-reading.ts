import { LIMITS, type Metadata, PDF_MANUSCRIPT_LIMITS, type PdfFacts, type PdfFactsPort, PdfRefused } from "@stemma/core";
import { addPage, emptyPages, type PdfLimits, type PdfPageRead, type PdfPageText, type PdfProblem, type PdfRest, type PdfText } from "@stemma/extract";
import type { PdfFactsLimits, PdfFactsProblem } from "../../extract/src/pdf-facts.ts";
import type { PdfFigure } from "../../extract/src/pdf-figure.ts";
import { endedForMemory } from "../../core/src/memory-end.ts";

export interface ReadWork {
  bytes: Uint8Array; limits: PdfLimits; memory: number; loadedBefore?: boolean;
  held_per_piece?: number;
}

export type ReadReply = { text: PdfText } | { problem: PdfProblem | "too_much_memory" } | { failed: string };

export interface ReadPages { pages: PdfPageRead[] }
export type ReadEnd = { rest: PdfRest } | { problem: PdfProblem | "too_much_memory" } | { failed: string };

export interface FactsWork { job: "facts"; bytes: Uint8Array; limits: PdfFactsLimits; memory: number; loadedBefore?: boolean }

export type FactsReply = { facts: PdfFacts } | { problem: PdfFactsProblem | "too_much_memory" } | { failed: string };

export interface TextsWork { job: "texts"; bytes: Uint8Array; limits: PdfLimits; memory: number; loadedBefore?: boolean }

export type TextsReply = ({ texts: PdfPageText[] } | { problem: PdfProblem | "too_much_memory" }) & { metadata?: Metadata } | { failed: string };

export interface FigureWork { job: "figure"; bytes: Uint8Array; limits: { milliseconds: number }; memory: number; loadedBefore?: boolean }

export type FigureReply = { figure: PdfFigure } | { problem: PdfProblem | "too_much_memory" } | { failed: string };

type Work = ReadWork | FactsWork | TextsWork | FigureWork;
type Reply = ReadReply | FactsReply | TextsReply | FigureReply;

export const memoryShare = (): number => Math.max(1, LIMITS.pdf_memory_bytes - process.memoryUsage.rss());

const GRACE_MS = 10_000;

let readBefore = false;

export function readInOwnProcess(command: string[], given: ReadWork): Promise<ReadReply>;
export function readInOwnProcess(command: string[], given: FactsWork): Promise<FactsReply>;
export function readInOwnProcess(command: string[], given: TextsWork): Promise<TextsReply>;
export function readInOwnProcess(command: string[], given: FigureWork): Promise<FigureReply>;
export function readInOwnProcess(command: string[], given: Work): Promise<Reply> {
  const work: Work = { loadedBefore: readBefore, ...given };
  readBefore = true;
  return new Promise((resolve) => {
    let reply: Reply | undefined;
    const held = emptyPages();
    let late = false;
    let ended = false;
    const end = () => {
      ended = true;
      child.kill("SIGKILL");
    };
    const child = Bun.spawn(command, {
      stdin: "ignore", stdout: "inherit", stderr: "inherit", serialization: "advanced",
      ipc(message: ReadPages | ReadEnd | FactsReply | TextsReply | FigureReply) {
        if ("pages" in message) {
          for (const page of message.pages) addPage(held, page);
          return;
        }
        reply = "rest" in message ? { text: { ...held, ...message.rest } } : message;
        end();
      },
      onExit(done) {
        queueMicrotask(() => {
          clearTimeout(timer);
          resolve(reply ?? (late ? { problem: "too_slow" }
            : !ended && endedForMemory(done.signalCode, done.exitCode) ? { problem: "too_much_memory" }
              : { failed: `The process reading the PDF ended without an answer (${done.signalCode ?? `exit ${done.exitCode}`}).` }));
        });
      },
    });
    const timer = setTimeout(() => {
      late = true;
      end();
    }, work.limits.milliseconds + GRACE_MS);
    try {
      child.send(work);
    } catch {
      end();
    }
  });
}

const MANUSCRIPT_PROBLEMS: Record<PdfFactsProblem | "too_much_memory", string> = {
  encrypted: "This PDF is encrypted and needs a password, so it was not read. Export an unencrypted copy.",
  damaged: "This PDF is damaged, has a page that cannot be read, or is not a PDF, so it was not read. Export a new copy.",
  too_many_pages: `This PDF has more than the limit of ${PDF_MANUSCRIPT_LIMITS.pages} pages, so it was not read.`,
  too_much_text: `This PDF's text is larger than the limit of ${PDF_MANUSCRIPT_LIMITS.text_bytes / 1048576} MiB, so it was not read.`,
  too_many_pieces: `This PDF holds more than the limit of ${PDF_MANUSCRIPT_LIMITS.pieces} pieces of text, so it was not read.`,
  too_many_annotations: `This PDF holds more than the limit of ${PDF_MANUSCRIPT_LIMITS.annotations} annotations, so it was not read.`,
  too_slow: `Reading this PDF passed the time limit of ${PDF_MANUSCRIPT_LIMITS.milliseconds / 1000} seconds, so it was stopped.`,
  too_much_memory: "Reading this PDF needed more memory than the limit, so it was stopped. It may be damaged or unusually heavy: save a new copy with another program, or split it.",
};

export const pdfFactsPort = (command: string[], limits = PDF_MANUSCRIPT_LIMITS): PdfFactsPort => async (bytes) => {
  if (bytes.length > limits.file_bytes) {
    throw new PdfRefused("input_limit", `The file is over the size limit of ${limits.file_bytes / 1048576} MiB, so it was not read.`);
  }
  const { memory_bytes: memory, file_bytes: _, ...bounds } = limits;
  const reply = await readInOwnProcess(command, { job: "facts", bytes, memory, limits: bounds });
  if ("facts" in reply) return reply.facts;
  if ("failed" in reply) throw new Error(reply.failed);
  const unreadable = reply.problem === "encrypted" || reply.problem === "damaged";
  throw new PdfRefused(unreadable ? "pdf_unreadable" : "input_limit", MANUSCRIPT_PROBLEMS[reply.problem]);
};
