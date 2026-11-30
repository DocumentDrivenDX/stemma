// Reads an original PDF in a process of its own (CONTRACT-002 B, "Reading a
// PDF"). The process ends itself past a bound on its memory, so this one can
// still say which file and which limit, and write nothing for it.
import { PDF_MANUSCRIPT_LIMITS, type PdfFacts, type PdfFactsPort, PdfRefused } from "@stemma/core";
import { addPage, emptyPages, type PdfLimits, type PdfPageRead, type PdfProblem, type PdfRest, type PdfText } from "@stemma/extract";
import type { PdfFactsLimits, PdfFactsProblem } from "../../extract/src/pdf-facts.ts";
import { endedForMemory } from "../../core/src/memory-end.ts";

/**
 * What the process is sent. `memory` is the resident bytes at which it ends
 * itself. With `loadedBefore`, what the PDF library prints while it loads has
 * been printed by an earlier reading of this command, and is not printed again.
 */
export interface ReadWork {
  bytes: Uint8Array; limits: PdfLimits; memory: number; loadedBefore?: boolean;
  /** What the caller takes to hold each piece of text it is sent: it comes off `memory` as the reading goes on. */
  held_per_piece?: number;
}

export type ReadReply = { text: PdfText } | { problem: PdfProblem | "too_much_memory" } | { failed: string };

/** What the process sends while it reads, and last. */
export interface ReadPages { pages: PdfPageRead[] }
export type ReadEnd = { rest: PdfRest } | { problem: PdfProblem | "too_much_memory" } | { failed: string };

/** The same process reading the page facts of a manuscript (CONTRACT-003 I). */
export interface FactsWork { job: "facts"; bytes: Uint8Array; limits: PdfFactsLimits; memory: number; loadedBefore?: boolean }

export type FactsReply = { facts: PdfFacts } | { problem: PdfFactsProblem | "too_much_memory" } | { failed: string };

/** How long past the reading's own time limit, which it looks at between pages, the process is ended. */
const GRACE_MS = 10_000;

let readBefore = false;

export function readInOwnProcess(command: string[], given: ReadWork): Promise<ReadReply>;
export function readInOwnProcess(command: string[], given: FactsWork): Promise<FactsReply>;
export function readInOwnProcess(command: string[], given: ReadWork | FactsWork): Promise<ReadReply | FactsReply> {
  const work: ReadWork | FactsWork = { loadedBefore: readBefore, ...given };
  readBefore = true;
  return new Promise((resolve) => {
    let reply: ReadReply | FactsReply | undefined;
    const held = emptyPages();
    let late = false;
    // Whether this side ended it. One killed otherwise was ended by its memory guard, or by the system.
    let ended = false;
    const end = () => {
      ended = true;
      child.kill("SIGKILL");
    };
    // Bun can report the exit of a process that ends at once before `spawn` returns.
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const child = Bun.spawn(command, {
      // What the PDF library prints goes where this command's own output goes.
      stdin: "ignore", stdout: "inherit", stderr: "inherit", serialization: "advanced",
      ipc(message: ReadPages | ReadEnd | FactsReply) {
        if ("pages" in message) {
          for (const page of message.pages) addPage(held, page);
          return;
        }
        reply = "rest" in message ? { text: { ...held, ...message.rest } } : message;
        end();
      },
      onExit(done) {
        over = true;
        clearTimeout(timer);
        resolve(reply ?? (late ? { problem: "too_slow" }
          : !ended && endedForMemory(done.signalCode, done.exitCode) ? { problem: "too_much_memory" }
            : { failed: `The process reading the PDF ended without an answer (${done.signalCode ?? `exit ${done.exitCode}`}).` }));
      },
    });
    if (!over) timer = setTimeout(() => {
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

/**
 * The port of `core` for a manuscript's page facts, joined to the PDF library:
 * it reads them in a process of its own (`command` starts the reading worker),
 * which is ended past the memory bound or the time limit.
 */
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
