// A file captured from a code repository (FR-100; CONTRACT-001 G, "Repository
// files"): where the author says it is from, the rules those words follow, and
// the blob id of its bytes. Nothing here reads a repository.
import { createHash } from "node:crypto";
import type { Json, JsonObject } from "./json.ts";
import { isLocationAddress } from "./locations.ts";
import { isCommit } from "./versions.ts";

export interface RepositoryFile {
  /** The repository's web address, as the author gives it. */
  repository: string;
  /** The full commit. */
  commit: string;
  /** The file's path in the repository, with "/" between its steps. */
  path: string;
  /** The git blob id of the bytes captured. */
  blob: string;
}

/** The git blob id of these bytes: the SHA-1 of `blob <n>`, a null byte, and the bytes. */
export const gitBlobId = (bytes: Uint8Array): string => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

/** An http or https address with no user name, password, query or fragment: never a path on a machine, and nothing that can carry a token. */
export const isRepositoryAddress = (value: string): boolean => isLocationAddress(value) && !/[?#\s]/.test(value);

/** A path inside a repository: relative, "/" between steps, none of them empty, "." or "..". */
export const isRepositoryPath = (value: string): boolean =>
  value.length <= 1000 && !/[\u0000-\u001f\u007f\\]/.test(value) && value.split("/").every((step) => step !== "" && step !== "." && step !== "..");

/** The fields of a repository file that break a rule. The shape check reports absent and mistyped ones. */
export function badRepositoryFields(value: Json | undefined): (keyof RepositoryFile)[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  const rules: Record<keyof RepositoryFile, (v: string) => boolean> = {
    repository: isRepositoryAddress, commit: isCommit, path: isRepositoryPath, blob: isCommit,
  };
  const held = value as JsonObject;
  return (Object.keys(rules) as (keyof RepositoryFile)[]).filter((name) => typeof held[name] === "string" && !rules[name](held[name]));
}

const decoded = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * Why an address is not the raw address of this file at this commit, or
 * undefined when it can be one. Only the words of the address are judged: what
 * it gives is known only once it is asked.
 */
export function rawAddressProblem(address: string, file: { commit: string; path: string }): string | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "That is not a web address.";
  }
  if (url.protocol !== "https:") return "A repository file is fetched only from an https address.";
  if (!url.pathname.split("/").includes(file.commit) && ![...url.searchParams.values()].includes(file.commit)) {
    return `The address does not name the full commit ${file.commit}, so what it gives can change. Give the raw address at that commit.`;
  }
  if (!decoded(url.pathname).endsWith(`/${file.path}`)) return `The address does not end with the file's path, ${file.path}.`;
  if (url.hostname.replace(/^www\./, "") === "github.com" && url.pathname.split("/")[3] === "blob") {
    return "That is the address of GitHub's web page about the file, not of the file. Give the raw address (raw.githubusercontent.com).";
  }
  return undefined;
}
