// What the tests of PDF takeover share: an invented chapter, a project, and the
// command line over it. No PDF that a real program saved is used.
import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readManuscript } from "../packages/manuscript/src/index.ts";
import { readProject } from "../packages/workspace/src/index.ts";
import { ROOT, temporary } from "./helpers.ts";
import { heading, indented, pageOf, run, small, spaced, type Spec, up } from "./pdf-layout-pages.ts";
import { makePdf, type PdfOptions } from "./pdf.ts";
import { NO_CONFIG_FLAG } from "../packages/cli/src/runtime.ts";

export type Pages = (string | Spec)[][];

export const pdf = (pages: Pages, more: Partial<PdfOptions> = {}): Uint8Array => makePdf({ ...more, pages: pages.map(pageOf) });

export const command = (project: string, ...args: string[]) => {
  const done = spawnSync(process.execPath, ["--no-install", "--no-env-file", NO_CONFIG_FLAG, join(ROOT, "dist/stemma.js"), ...args, "--project", project], { encoding: "utf8" });
  return { code: done.status, out: done.stdout, err: done.stderr };
};

/** Every project file outside hidden folders, by path, with its content. */
export function tree(root: string, at = ""): Record<string, string> {
  return Object.fromEntries(readdirSync(join(root, at), { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).flatMap((e) => {
    const path = at ? `${at}/${e.name}` : e.name;
    return e.isDirectory() ? Object.entries(tree(root, path)) : [[path, readFileSync(join(root, path), "utf8")]];
  }));
}

export function project() {
  const dir = temporary();
  const root = join(dir, "book");
  expect(command(root, "init").code).toBe(0);
  const file = (name: string, content: Uint8Array | string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  const records = <T = Record<string, any>>(folder: string): T[] => Object.entries(tree(root))
    .filter(([path]) => path.startsWith(`records/${folder}/`)).map(([, text]) => JSON.parse(text) as T);
  const chapter = (): string => Object.entries(tree(root)).find(([path]) => path.startsWith("manuscript/"))![1];
  /** What the manuscript reader finds wrong with the chapter written. */
  const problems = () => readManuscript(readProject(root).manuscript).problems;
  const items = () => records("intake-items").map((i) => [i.reason, i.document_position, i.as_found] as [string, string, string]);
  return { dir, root, file, records, chapter, problems, items };
}

export const CHAPTER: Pages = [
  [
    heading("The Weirs of an Invented River"),
    spaced("The toll was paid in salt (Adair 2017, 12), and the weir was a patched wall in the eyes of"),
    { text: [run("one keeper."), up("1"), run(" Others doubt it (Brel 2001).")] },
    small([up("1"), run(" See the keeper's book (Corso 1999).")], { y: 90 }),
  ],
  [
    heading("References"),
    "Adair, Mary. 2017. Rivers of salt and the keeping of an invented toll over many", indented("years. Leeds: Invented Press."),
    "Brel, K. 2001. Weirs.",
    "Corso, L. 1999. Locks.",
    "Eyre, J. 1988. Never cited.",
  ],
];
