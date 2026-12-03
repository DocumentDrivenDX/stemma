// Reads the documents outside the manuscript that `stemma.json` names
// (CONTRACT-001 G, ADR-013). They may lie outside the project folder and may be
// sealed by the tool that governs them, so this only lists and reads: nothing
// here opens a file for writing, and no symbolic link is followed.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodePoints, type DocumentsRead, patternBase, patternMatches } from "@stemma/records";

/** At this many files under one pattern's folder, the search stops, so that a pattern such as `../**` cannot walk a whole disk. */
const MOST_FILES = 50_000;

/** The files under `start` (a path relative to the project), as paths relative to the project. Names that begin with `.` are left out unless the pattern names one. */
function filesUnder(root: string, start: string[], dotted: boolean): string[] {
  const out: string[] = [];
  const walk = (parts: string[]) => {
    if (out.length >= MOST_FILES) return;
    let names: string[];
    try {
      names = readdirSync(join(root, ...parts));
    } catch {
      return;
    }
    for (const name of names.sort(compareCodePoints)) {
      if (name.startsWith(".") && !dotted) continue;
      const path = [...parts, name];
      let stat;
      try {
        stat = lstatSync(join(root, ...path));
      } catch {
        continue;
      }
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) out.push(path.join("/"));
    }
  };
  walk(start);
  return out;
}

export function readDocuments(root: string, patterns: string[]): DocumentsRead {
  const roots = patterns.map((pattern) => {
    const base = patternBase(pattern);
    const dotted = pattern.split("/").some((p) => p.startsWith(".") && p !== "..");
    return { pattern, paths: filesUnder(root, base, dotted).filter((path) => patternMatches(pattern, path)) };
  });
  const paths = [...new Set(roots.flatMap((r) => r.paths))].sort(compareCodePoints);
  const files = paths.map((path) => {
    try {
      return { path, bytes: new Uint8Array(readFileSync(join(root, path))) };
    } catch {
      return { path };
    }
  });
  return { roots, files };
}
