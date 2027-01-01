import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodePoints, type DocumentsRead, patternBase, patternMatches } from "@stemma/records";

const MOST_FILES = 50_000;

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
