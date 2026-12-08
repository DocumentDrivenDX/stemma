// Machine-local originals places saved for a project on this computer
// (CONTRACT-005 M, "Originals"; CONTRACT-005 N, "Originals"; SEC-038).
// Kept outside the repository, under the plugin's data directory keyed by the
// SHA-256 of the project's real path, so no local path enters git and no
// cloned repository can name a place on the author's computer.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SCHEMA = "stemma.originals/0";
const MAX_BYTES = 64 * 1024;

export function savedOriginalsPath(directory: string, project: string): string {
  const real = realpathSync(project);
  return join(directory, "originals", `${createHash("sha256").update(real).digest("hex")}.json`);
}

/** Saved places for this project on this computer. Returns [] when none are saved or the file is unreadable. */
export function readSavedOriginals(directory: string, project: string): string[] {
  let path: string;
  try {
    path = savedOriginalsPath(directory, project);
  } catch {
    return [];
  }
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return [];
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { schema?: unknown; places?: unknown };
    if (parsed?.schema !== SCHEMA || !Array.isArray(parsed.places)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed.places) {
      if (typeof item === "string" && item.length > 0 && !item.includes("\0") && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Saves the places for this project on this computer, or removes the file when none remain. */
export function writeSavedOriginals(directory: string, project: string, places: string[]): void {
  const path = savedOriginalsPath(directory, project);
  const unique = [...new Set(places.filter((p) => p.length > 0))];
  if (unique.length === 0) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(join(directory, "originals"), { recursive: true, mode: 0o700 });
  const body = `${JSON.stringify({ schema: SCHEMA, project: realpathSync(project), places: unique }, null, 2)}\n`;
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, body, { flag: "wx", mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Merges explicit places with saved ones, deduplicated in order. */
export function mergeOriginalPlaces(explicit: string[], saved: string[]): string[] {
  return [...new Set([...explicit, ...saved])];
}
