import { cpSync, existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ALWAYS = [".DS_Store"];

const rules = (example: string): string[] => {
  const file = join(example, ".gitignore");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")) : [];
};

export const textNotCommitted = (example: string): string[] =>
  rules(example).filter((r) => r.startsWith("sources/")).map((r) => r.replace(/\/$/, ""));

function matches(rule: string, path: string, directory: boolean): boolean {
  if (rule.startsWith("!")) throw new Error(`.gitignore: a rule that brings files back is not read here: ${rule}`);
  if (rule.endsWith("/") && !directory) return false;
  const pattern = rule.replace(/\/$/, "");
  return new Bun.Glob(pattern).match(pattern.includes("/") ? path : path.split("/").pop()!);
}

export function copyExample(from: string, to: string, { withText = false } = {}): void {
  const text = new Set(textNotCommitted(from));
  const ignored = [...rules(from), ...ALWAYS].filter((r) => !(withText && text.has(r.replace(/\/$/, ""))));
  cpSync(from, to, {
    recursive: true,
    filter: (source) => {
      const path = relative(from, source).split(sep).join("/");
      if (path === "") return true;
      const directory = statSync(source).isDirectory();
      return !ignored.some((rule) => matches(rule, path, directory));
    },
  });
}

export function manifest(example: string, key: string): any {
  const text = readFileSync(join(example, "sources", key, "source.md"), "utf8");
  return JSON.parse(text.slice(4, text.indexOf("\n---\n", 4)));
}

export const keysNotCommitted = (example: string): string[] =>
  textNotCommitted(example).map((folder) => folder.split("/")[1]!).sort();

export const textMissingHere = (example: string): string[] =>
  keysNotCommitted(example).filter((key) =>
    manifest(example, key).pages.some((p: { file: string }) => !existsSync(join(example, "sources", key, p.file))));
