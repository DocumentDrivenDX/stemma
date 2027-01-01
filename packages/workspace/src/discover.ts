import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const PROJECT_SEARCH = {
  depth: 3,
  folders: 2_000,
  skipped: ["node_modules", "__pycache__", "venv", "vendor"] as readonly string[],
};

export interface ProjectsBelow {
  names: string[];
  complete: boolean;
}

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
      const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && !PROJECT_SEARCH.skipped.includes(e.name)).map((e) => e.name).sort();
      for (const name of folders) {
        const path = parent === "" ? name : `${parent}/${name}`;
        if (existsSync(join(start, path, "stemma.json"))) names.push(path);
        else if (down < depth) next.push(path);
      }
    }
    level = next;
  }
  return { names, complete: true };
}
