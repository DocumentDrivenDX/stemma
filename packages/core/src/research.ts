import { compareCodePoints, type Corpus, decodeUtf8 } from "@stemma/records";
import { findCoordinates } from "./checks/coordinates.ts";

const TITLE_LIMIT = 200;

export interface ResearchNote {
  path: string;
  date?: string;
  title?: string;
  problem?: "cannot_read" | "title_withheld";
}

const dateOf = (path: string): string | undefined => {
  const found = /^(\d{4}-\d{2}-\d{2})-/.exec(path.slice(path.lastIndexOf("/") + 1))?.[1];
  if (!found) return undefined;
  const time = Date.parse(`${found}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(found) ? found : undefined;
};

const headingOf = (text: string): string | undefined => {
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const mark = /^ {0,3}(```|~~~)/.exec(line)?.[1];
    if (mark) fence = fence === undefined ? mark : fence === mark ? undefined : fence;
    else if (fence === undefined) {
      const title = /^#[ \t]+(.*\S)/.exec(line)?.[1];
      if (title) return title;
    }
  }
  return undefined;
};

export function researchIndex(corpus: Corpus): ResearchNote[] {
  return corpus.research
    .filter((file) => /\.md$/i.test(file.path))
    .sort((a, b) => compareCodePoints(a.path, b.path))
    .map((file): ResearchNote => {
      const date = dateOf(file.path);
      const note: ResearchNote = { path: file.path, ...(date ? { date } : {}) };
      let text: string;
      try {
        if (!file.bytes) return { ...note, problem: "cannot_read" };
        text = decodeUtf8(file.bytes);
      } catch {
        return { ...note, problem: "cannot_read" };
      }
      const title = headingOf(text.replace(/^﻿/, ""));
      if (title === undefined) return note;
      if (findCoordinates(title).length > 0) return { ...note, problem: "title_withheld" };
      return { ...note, title: Array.from(title).slice(0, TITLE_LIMIT).join("") };
    });
}
