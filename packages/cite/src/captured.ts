import { type Corpus, isObject, isRetired, type JsonObject, type VersionBasis } from "@stemma/records";
import type { CslItem } from "./csl.ts";

export interface Captured {
  version?: string;
  basis?: VersionBasis;
  commit?: string;
  path?: string;
}

export interface TextVersion {
  captured?: Captured;
  untraced?: string;
}

const words = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

const upstreamsOf = (corpus: Corpus, source: unknown, original: JsonObject): JsonObject[] => {
  const hashes = new Set((Array.isArray(original.files) ? original.files.filter(isObject) : []).map((f) => f.sha256));
  return corpus.records.flatMap(({ data }) => (
    data?.kind === "upstream" && !isRetired(data) && data.source === source && hashes.has(data.sha256 as string) ? [data] : []));
};

export function versionOfText(corpus: Corpus, text: string): TextVersion {
  const manifest = corpus.texts.get(text)?.manifest.data;
  const original = manifest && isObject(manifest.original) ? manifest.original : undefined;
  if (!manifest || !original) return {};
  const all = [original, ...upstreamsOf(corpus, manifest.source, original)];
  const traced = all.find((r) => words(r.version) !== undefined && words(r.version_basis) !== undefined);
  const file = all.map((r) => r.repository_file).find(isObject);
  const commit = file ? words(file.commit) : traced?.version_basis === "commit_address" ? words(traced.version) : undefined;
  const path = file ? words(file.path) : undefined;
  const captured: Captured = {
    ...(traced ? { version: String(traced.version), basis: String(traced.version_basis) as VersionBasis } : {}),
    ...(commit === undefined ? {} : { commit }), ...(path === undefined ? {} : { path }),
  };
  if (traced || commit !== undefined) return { captured };
  const untraced = all.map((r) => words(r.version)).find((v) => v !== undefined);
  return untraced === undefined ? {} : { untraced };
}

export interface Shown {
  variable: "version" | "number" | undefined;
  held: string;
}

export interface Difference { variable: "version" | "number"; record: string; read: string }

export interface Applied {
  item: CslItem;
  shown: Shown[];
  differences: Difference[];
}

const holds = (whole: string, part: string): boolean => {
  for (let at = whole.indexOf(part); at >= 0; at = whole.indexOf(part, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(whole[at - 1] ?? "") && !/[\p{L}\p{N}]/u.test(whole[at + part.length] ?? "")) return true;
  }
  return false;
};
const bare = (version: string): string => version.trim().toLowerCase().replace(/^(?:version|v\.?)\s*(?=\d)/, "");

export function withCaptured(base: CslItem, captured: Captured): Applied {
  const item: CslItem = { ...base };
  const shown: Shown[] = [];
  const differences: Difference[] = [];
  const own = (name: "version" | "number") => (typeof item[name] === "string" ? item[name] as string : undefined);
  const { commit, basis } = captured;
  if (commit !== undefined) {
    const held = `commit ${commit}`;
    const where = (["number", "version"] as const).find((name) => (own(name) ?? "").includes(commit));
    if (where) shown.push({ variable: where, held });
    else if (own("number") === undefined) {
      item.number = held;
      shown.push({ variable: "number", held });
    } else shown.push({ variable: undefined, held });
  }
  const { version } = captured;
  if (version !== undefined && version !== commit) {
    const number = basis === "rfc_address" ? /^RFC ([1-9]\d*)$/.exec(version)?.[1] : undefined;
    if (number !== undefined) {
      const stated = own("number");
      if (stated !== undefined && (holds(stated, number) || holds(stated, `RFC${number}`))) shown.push({ variable: "number", held: version });
      else if (stated === undefined) {
        item.number = version;
        shown.push({ variable: "number", held: version });
      } else {
        differences.push({ variable: "number", record: stated, read: version });
        shown.push({ variable: undefined, held: version });
      }
    } else {
      const held = `version ${version}`;
      const stated = own("version");
      if (stated !== undefined && bare(stated) === bare(version)) shown.push({ variable: "version", held });
      else if (stated === undefined && basis === "arxiv_address" && (own("number") ?? "").endsWith(version)) shown.push({ variable: "number", held });
      else {
        if (stated !== undefined) differences.push({ variable: "version", record: stated, read: version });
        item.version = version;
        shown.push({ variable: "version", held });
      }
    }
  }
  const title = typeof item.title === "string" ? item.title : undefined;
  if (title !== undefined && captured.path !== undefined && (title === captured.path || title === captured.path.split("/").at(-1))) {
    item.title = `<span class="nocase">${title}</span>`;
  }
  return { item, shown, differences };
}
