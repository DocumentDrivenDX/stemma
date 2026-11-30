// When a preview is typeset for the served explorer, and how that is bounded
// (CONTRACT-005 M, "Preview"). Only a call that passed every rule of the server
// asks. One process runs at a time; the files of one snapshot are typeset at
// most once, whatever it gave; it is ended, with the typesetter it started, when
// it takes too long, when other data is asked for, and when the server closes.
// What it writes goes into a new temporary folder, which is removed when it has
// ended. This knows nothing of records.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOST_ORIGINAL_BYTES } from "../../core/src/original-pages.ts";
import { LINKED_PDF, type PagesAnswer, pagesAnswer, type Parity, type SentencePages, unavailablePages } from "../../core/src/typeset-pages.ts";
import { endedForMemory } from "../../core/src/memory-end.ts";

/**
 * `ms` bounds one preview from start to end. `memory` is the resident bytes at
 * which the worker ends itself; the typesetter it starts is bounded by time
 * alone. `againMs` is how long an answer that another try could change is kept.
 */
export const PREVIEW_LIMITS = { ms: 180_000, memory: 2 * 1024 * 1024 * 1024, pdfBytes: MOST_ORIGINAL_BYTES, againMs: 10_000 };

/** Reasons that can change with no change to the project's files, so that they are not kept for long. */
const PASSING = new Set(["typst_not_installed", "stale"]);

/** What the worker is sent. */
export interface PreviewWork {
  root: string;
  /** The data identity the preview must be of. */
  identity: string;
  /** Where the pinned Typst is looked for. Nothing is fetched into it. */
  data: string | undefined;
  /** The new temporary folder the worker writes in. */
  directory: string;
  memory: number;
}

export type PreviewMade =
  | { made: { pages: SentencePages; parity: Parity; problems: string[] } }
  | { unavailable: { reason: string; why: string } };

export interface Previewer {
  /** What there is of the preview of the data with this identity. Starts one when there is none of it. */
  pages(identity: string): PagesAnswer;
  pdf(identity: string, sha256: string): Uint8Array | undefined;
  /** Ends the process that is typesetting, with its typesetter, and removes what it wrote. */
  close(): Promise<void>;
}

/** The folder the worker makes and writes in, inside the new temporary folder. */
const WORK = "work";

interface Job {
  identity: string;
  started: number;
  answer?: PagesAnswer;
  pdf?: { sha256: string; bytes: Uint8Array };
  /** When a passing answer is given up. */
  until?: number;
  end(): void;
  ended: Promise<void>;
}

/** Ends a process that leads its own group, with what it started. */
function endGroup(pid: number): void {
  try {
    if (process.platform === "win32") Bun.spawnSync([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), "/PID", String(pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" });
    else process.kill(-pid, "SIGKILL");
  } catch {
    // The group has ended already.
  }
}

function linkedPdf(directory: string, wanted: string, most: number): Uint8Array | undefined {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(join(directory, LINKED_PDF), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const found = fstatSync(descriptor);
    if (!found.isFile() || found.size > most) return undefined;
    const bytes = readFileSync(descriptor);
    return createHash("sha256").update(bytes).digest("hex") === wanted ? bytes : undefined;
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function createPreviewer(
  command: string[], project: { root: string; data: string | undefined }, limits: Partial<typeof PREVIEW_LIMITS> = {}, temporary: () => string = tmpdir,
): Previewer {
  const bounds = { ...PREVIEW_LIMITS, ...limits };
  let job: Job | undefined;
  let closed = false;
  /** Every process not yet ended, so that closing waits for each. */
  const running = new Set<Job>();
  /** Temporary folders that could not be removed when their process ended. */
  const leftovers = new Set<string>();
  const remove = (directory: string) => rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

  const failed = (reason: string, why: string) => unavailablePages("preview", reason, why);

  function start(identity: string): Job {
    const directory = mkdtempSync(join(temporary(), "stemma-preview-"));
    let settle!: () => void;
    const ended = new Promise<void>((resolve) => (settle = resolve));
    let reply: PreviewMade | undefined;
    let why: "too_slow" | "stopped" | undefined;
    const mine: Job = { identity, started: Date.now(), end: () => {}, ended };
    const answered = (answer: PagesAnswer) => {
      mine.answer = answer;
      if (answer.state === "unavailable" && PASSING.has(answer.reason)) mine.until = Date.now() + bounds.againMs;
    };
    const finish = (signal: string | null, code: number | null = null) => {
      try {
        answerFrom(signal, code);
      } finally {
        try {
          remove(directory);
        } catch {
          // Windows keeps a folder that a typesetter left behind still holds. Closing tries again.
          leftovers.add(directory);
        } finally {
          running.delete(mine);
          settle();
        }
      }
    };
    const answerFrom = (signal: string | null, code: number | null) => {
      if (reply && "unavailable" in reply) answered(failed(reply.unavailable.reason, reply.unavailable.why));
      else if (reply) {
        const { pages, parity, problems } = reply.made;
        const bytes = linkedPdf(join(directory, WORK), pages.linked_pdf.sha256, bounds.pdfBytes);
        if (!bytes) answered(failed("too_large", `The preview's PDF is larger than the ${bounds.pdfBytes} bytes this server gives, or cannot be read.`));
        else {
          mine.pdf = { sha256: pages.linked_pdf.sha256, bytes };
          answered({ ...pagesAnswer("preview", pages), preview: { parity, problems } });
        }
      } else if (why === "too_slow") answered(failed("too_slow", `The preview took more than ${Math.round(bounds.ms / 1000)} seconds, so it was ended. \`build draft\` has no such limit.`));
      else if (endedForMemory(signal, code)) answered(failed("too_much_memory", "The preview's process was ended, as when it passes its memory limit. `build draft` has no such limit."));
      else answered(failed("failed", "The preview's process ended without an answer, which may be a Stemma defect."));
    };
    // Bun can report the exit of a process that ends at once before `spawn` returns.
    let over = false;
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const child = Bun.spawn(command, {
        // What the worker and the typesetter print could quote the project's text, so it goes nowhere.
        stdin: "ignore", stdout: "ignore", stderr: "ignore", serialization: "advanced", detached: true,
        ipc(message: PreviewMade) {
          reply = message;
          mine.end();
        },
        onExit(done) {
          over = true;
          clearTimeout(timer);
          // A worker that ended without answering, as by its memory guard, may leave its typesetter running.
          if (!reply) endGroup(done.pid);
          finish(typeof done.signalCode === "string" ? done.signalCode : null, done.exitCode);
        },
      });
      mine.end = () => {
        // A process that has ended may have left its number to another.
        if (!over) endGroup(child.pid);
      };
      if (!over) timer = setTimeout(() => {
        why = "too_slow";
        mine.end();
      }, bounds.ms);
      // A process already ended has been answered for: nothing is sent to it.
      if (over) return mine;
      running.add(mine);
      child.send({ root: project.root, identity, data: project.data, directory: join(directory, WORK), memory: bounds.memory } satisfies PreviewWork);
    } catch {
      mine.end();
      if (!over && !running.has(mine)) finish(null);
    }
    return mine;
  }

  const stop = (old: Job) => {
    old.end();
    delete old.pdf;
  };

  return {
    pages(identity) {
      if (closed) return failed("failed", "The server is stopping.");
      if (!job || job.identity !== identity || (job.until !== undefined && Date.now() >= job.until)) {
        if (job) stop(job);
        job = start(identity);
      }
      return job.answer ?? { state: "compiling", kind: "preview", seconds: Math.floor((Date.now() - job.started) / 1000) };
    },
    pdf(identity, wanted) {
      return job?.identity === identity && job.pdf?.sha256 === wanted ? job.pdf.bytes : undefined;
    },
    async close() {
      closed = true;
      if (job) stop(job);
      job = undefined;
      const left = [...running];
      for (const one of left) one.end();
      await Promise.all(left.map((one) => one.ended));
      for (const directory of leftovers) {
        try {
          remove(directory);
          leftovers.delete(directory);
        } catch {
          // It stays in the system's temporary folder; closing does not wait on it.
        }
      }
    },
  };
}
