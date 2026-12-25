import { badRepositoryFields, gitBlobId, type RepositoryFile } from "@stemma/records";
import { InvalidInput } from "./operations.ts";

export type RepositoryName = Omit<RepositoryFile, "blob">;

const SAY: Record<string, string> = {
  repository: "the repository is an http or https address with no user name, password, query or fragment, never a path on this computer",
  commit: "the commit is written in full, as 40 lowercase hexadecimal digits; a branch, a tag or a shortened commit can come to mean another file",
  path: 'the path is the file\'s place inside the repository, with "/" between its steps and no leading "/", "." or ".."',
};

export function checkRepositoryName(name: RepositoryName): void {
  const bad = badRepositoryFields({ ...name });
  if (bad.length > 0) throw new InvalidInput(`This cannot name a repository file: ${bad.map((field) => SAY[field]!).join("; ")}.`);
}

export function repositoryFile(name: RepositoryName, bytes: Uint8Array): RepositoryFile {
  checkRepositoryName(name);
  return { repository: name.repository, commit: name.commit, path: name.path, blob: gitBlobId(bytes) };
}

export const sameRepositoryFile = (a: RepositoryName, b: RepositoryName): boolean =>
  a.repository === b.repository && a.commit === b.commit && a.path === b.path;

export const blobWords = (file: RepositoryFile): string =>
  `git blob ${file.blob}, computed from the bytes given. Stemma read no repository, so it did not check that this one holds these bytes at that commit and path; \`git rev-parse ${file.commit}:<path>\` there prints the id to compare.`;
