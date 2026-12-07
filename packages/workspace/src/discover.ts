// Projects in the folders below a directory (CONTRACT-005 N, "The project"): for
// a session started at the root of a repository that keeps its project in a
// subfolder. The search is bounded, follows no link, and picks nothing.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const PROJECT_SEARCH = {
  /** Folders below the start, at most. */
  depth: 3,
  /** Folders looked into, at most. */
  folders: 2_000,
  /** Folders not entered, besides those whose name begins with ".". */
  skipped: ["node_modules", "__pycache__", "venv", "vendor"] as readonly string[],
};

export interface ProjectsBelow {
  /** Each project's folder from the start, with "/" between folders, in the order found. */
  names: string[];
  /** False when the bound on folders stopped the search, so more may be there. */
  complete: boolean;
}

/** The projects in the folders below `start`, not counting `start` itself. */
export function findProjectsBelow(start: string, bounds: { depth?: number; folders?: number } = {}): ProjectsBelow {
  const depth = bounds.depth ?? PROJECT_SEARCH.depth;
  const most = bounds.folders ?? PROJECT_SEARCH.folders;
  const names: string[] = [];
  let looked = 0;
  let level: string[] = [""];
  for (let down = 1; down <= depth && level.length > 0; down++) {
    const next: string[] = [];
    for (const parent of level) {
      if (looked >= most) return { names, complete: false };
      looked++;
      let entries;
      try {
        entries = readdirSync(join(start, parent), { withFileTypes: true });
      } catch {
        continue;
      }
      // A link is not a directory here, so none is followed.
      const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && !PROJECT_SEARCH.skipped.includes(e.name)).map((e) => e.name).sort();
      for (const name of folders) {
        const path = parent === "" ? name : `${parent}/${name}`;
        // A project's own folders are not searched.
        if (existsSync(join(start, path, "stemma.json"))) names.push(path);
        else if (down < depth) next.push(path);
      }
    }
    level = next;
  }
  return { names, complete: true };
}
