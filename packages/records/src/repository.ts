import { createHash } from "node:crypto";
import type { Json, JsonObject } from "./json.ts";
import { isLocationAddress } from "./locations.ts";
import { isCommit } from "./versions.ts";

export interface RepositoryFile {
  repository: string;
  commit: string;
  path: string;
  blob: string;
}

export const gitBlobId = (bytes: Uint8Array): string => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

export const isRepositoryAddress = (value: string): boolean => isLocationAddress(value) && !/[?#\s]/.test(value);

export const isRepositoryPath = (value: string): boolean =>
  value.length <= 1000 && !/[\u0000-\u001f\u007f\\]/.test(value) && value.split("/").every((step) => step !== "" && step !== "." && step !== "..");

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

const RAW_HOSTS: Record<string, string> = {
  "github.com": "raw.githubusercontent.com",
  "gist.github.com": "gist.githubusercontent.com",
};

const PATH_COMMIT_HOSTS = [...Object.keys(RAW_HOSTS), ...Object.values(RAW_HOSTS), "gitlab.com", "bitbucket.org", "codeberg.org"];

const hostOf = (url: URL): string => url.hostname.replace(/^www\./, "");

const cgitAddress = (url: URL, file: { commit: string; path: string }): boolean =>
  !PATH_COMMIT_HOSTS.includes(hostOf(url)) && decoded(url.pathname).endsWith(`/plain/${file.path}`)
  && url.searchParams.getAll("id").join("\n") === file.commit;

export function rawAddressProblem(address: string, file: { repository: string; commit: string; path: string }): string | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "That is not a web address.";
  }
  if (url.protocol !== "https:") return "A repository file is fetched only from an https address.";
  const own = hostOf(new URL(file.repository));
  const raw = RAW_HOSTS[own];
  if (hostOf(url) !== own && hostOf(url) !== raw) {
    return `The address is on ${hostOf(url)}, not on the recorded repository's host, ${own}${raw ? `, or its raw host, ${raw}` : ""}. Give the raw address there, or supply the file yourself.`;
  }
  if (!url.pathname.split("/").includes(file.commit) && !cgitAddress(url, file)) {
    return `The address does not name the full commit ${file.commit} as a step of its path, so what it gives can change. Give the raw address at that commit.`;
  }
  if (!decoded(url.pathname).endsWith(`/${file.path}`)) return `The address does not end with the file's path, ${file.path}.`;
  if (hostOf(url) === "github.com" && url.pathname.split("/")[3] === "blob") {
    return "That is the address of GitHub's web page about the file, not of the file. Give the raw address (raw.githubusercontent.com).";
  }
  return undefined;
}
