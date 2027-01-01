import { createHash } from "node:crypto";
import { type Highlight, type HighlightTarget, noHighlight } from "../../core/src/highlight.ts";
import { endedForMemory } from "../../core/src/memory-end.ts";

export const HIGHLIGHT_LIMITS = { ms: 20_000, waiting: 8, memory: 1536 * 1024 * 1024 };

export type LoadedOriginal = { bytes: Buffer; release(): void } | { refused: "original_not_held" | "original_changed" };

export interface Highlighter {
  place(target: HighlightTarget, load: () => Promise<LoadedOriginal>, gone?: () => boolean): Promise<Highlight>;
  close(): void;
}

export interface HighlightWork { target: HighlightTarget; bytes: Uint8Array; memory: number }

export function createHighlighter(command: string[], limits: Partial<typeof HIGHLIGHT_LIMITS> = {}): Highlighter {
  const bounds = { ...HIGHLIGHT_LIMITS, ...limits };
  let last: Promise<unknown> = Promise.resolve();
  let inLine = 0;
  let closed = false;
  let stop: (() => void) | undefined;

  const read = (work: HighlightWork) => new Promise<Highlight>((resolve) => {
    let answer: Highlight | undefined;
    let late = false;
    let ended = false;
    const end = () => {
      ended = true;
      child.kill("SIGKILL");
    };
    const child = Bun.spawn(command, {
      stdin: "ignore", stdout: "ignore", stderr: "ignore", serialization: "advanced",
      ipc(reply: Highlight) {
        answer = reply;
        end();
      },
      onExit(done) {
        queueMicrotask(() => {
          clearTimeout(timer);
          stop = undefined;
          resolve(answer ?? noHighlight(late ? "too_slow" : !ended && endedForMemory(done.signalCode, done.exitCode) ? "too_much_memory" : "failed"));
        });
      },
    });
    const timer = setTimeout(() => {
      late = true;
      end();
    }, bounds.ms);
    stop = end;
    try {
      child.send(work);
    } catch {
      end();
    }
  });

  const turn = async (target: HighlightTarget, load: () => Promise<LoadedOriginal>, gone: () => boolean): Promise<Highlight> => {
    if (closed || gone()) return noHighlight("failed");
    const found = await load();
    if ("refused" in found) return noHighlight(found.refused === "original_changed" ? "changed" : "not_held");
    try {
      if (createHash("sha256").update(found.bytes).digest("hex") !== target.sha256) return noHighlight("changed");
      return closed ? noHighlight("failed") : await read({ target, bytes: found.bytes, memory: bounds.memory });
    } finally {
      found.release();
    }
  };

  return {
    async place(target, load, gone = () => false) {
      if (inLine > bounds.waiting) return noHighlight("busy");
      inLine++;
      const mine = last.then(() => turn(target, load, gone)).catch(() => noHighlight("failed"));
      last = mine;
      try {
        return await mine;
      } finally {
        inLine--;
      }
    },
    close() {
      closed = true;
      stop?.();
    },
  };
}
