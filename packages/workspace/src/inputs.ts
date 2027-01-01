import { type Stats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { segmentHash } from "@stemma/records";
import { catalogGit } from "./catalog-git.ts";

const FILES = ["stemma.json", "rules.md"];
const DIRECTORIES = ["catalog", "records", "sources", "manuscript", "research", "report"];
const HIDDEN_READ = new Set(["report"]);
const AT_ONCE = 64;

interface Seen {
  mode: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

interface Mark {
  full: string;
  stat: Seen;
  names?: string;
}

export interface InputScan {
  marks: Map<string, Mark>;
}

const MISSING: Stats | Seen = { mode: 0, ino: 0, size: 0, mtimeMs: 0, ctimeMs: 0 };

const statOf = (path: string): Promise<Stats | Seen> => lstat(path).catch(() => MISSING);

const seen = ({ mode, ino, size, mtimeMs, ctimeMs }: Seen): Seen => ({ mode, ino, size, mtimeMs, ctimeMs });
const same = (a: Seen, b: Seen) => a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs && a.size === b.size && a.ino === b.ino && a.mode === b.mode;
const isDirectory = (mode: number) => (mode & 0o170000) === 0o040000;

const namesOf = async (root: string, path: string): Promise<string[]> => {
  try {
    const hidden = HIDDEN_READ.has(path.split("/")[0]!);
    return (await readdir(join(root, path)))
      .filter((name) => path === "catalog" ? segmentHash(`catalog/${name}`) : hidden || !name.startsWith(".")).sort();
  } catch {
    return ["\0unreadable"];
  }
};

async function pool<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let running = 0;
  await new Promise<void>((done, failed) => {
    const fill = () => {
      while (running < AT_ONCE && next < items.length) {
        running++;
        work(items[next++]!).then(() => {
          running--;
          fill();
        }, failed);
      }
      if (running === 0 && next >= items.length) done();
    };
    fill();
  });
}

export async function scanInputs(root: string): Promise<InputScan> {
  const marks = new Map<string, Mark>();
  const queue = [...FILES, ...DIRECTORIES];
  await pool(queue, async (path) => {
    const full = join(root, path);
    const stat = await statOf(full);
    const mark: Mark = { full, stat: seen(stat) };
    marks.set(path, mark);
    if (!isDirectory(stat.mode) || FILES.includes(path) || segmentHash(path)) return;
    const names = await namesOf(root, path);
    mark.names = names.join("\0");
    for (const name of names) if (name !== "\0unreadable") queue.push(`${path}/${name}`);
  });
  if ([...marks.keys()].some(segmentHash)) {
    const ref = catalogGit(root, ["symbolic-ref", "-q", "HEAD"]).stdout.toString().trim();
    const paths = catalogGit(root, ["rev-parse", "--path-format=absolute", "--git-path", "HEAD", "--git-path", "packed-refs",
      ...(ref ? ["--git-path", ref] : [])]);
    const tracked = paths.status === 0 ? paths.stdout.toString().trimEnd().split("\n") : [];
    tracked.push(join(root, ".stemma/pending-catalog.json"));
    await Promise.all(tracked.map(async (full) => {
      marks.set(full, { full, stat: seen(await statOf(full)) });
    }));
  }
  return { marks };
}

export async function inputsChanged(root: string, scan: InputScan): Promise<boolean> {
  let changed = false;
  const marks = scan.marks.entries();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = marks.next(); !changed && !next.done; next = marks.next()) {
      const [path, mark] = next.value;
      const now = await statOf(mark.full);
      if (same(now, mark.stat)) continue;
      if (mark.names === undefined || now.mode !== mark.stat.mode || now.ino !== mark.stat.ino) changed = true;
      else if ((await namesOf(root, path)).join("\0") !== mark.names) changed = true;
      else mark.stat = seen(now);
    }
  }));
  return changed;
}

export const researchFiles = (scan: InputScan): string => [...scan.marks.keys()].filter((p) => p.startsWith("research/")).sort().join("\n");

const MAY_NOT_COUNT = /^(research|report)(\/|$)/;

export function mayShowTheSame(a: InputScan, b: InputScan): boolean {
  if (researchFiles(a) !== researchFiles(b)) return false;
  const counted = (scan: InputScan) => [...scan.marks].filter(([path]) => !MAY_NOT_COUNT.test(path));
  const before = counted(a);
  return before.length === counted(b).length && before.every(([path, mark]) => {
    const now = b.marks.get(path);
    return now !== undefined && (mark.names !== undefined || now.stat.size === mark.stat.size);
  });
}
