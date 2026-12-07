// Which version of a changing source was read, and how that was learned
// (FR-99; CONTRACT-001 G, "Versions"). A version is what the author or a capture
// plan states, or what a stated rule reads from the address the original was
// retrieved from, or from its content. Nothing else gives one: an address such
// as `current`, `latest`, `stable` or a branch name matches no rule.

/** How a version was learned, each with the words that say so. */
export const VERSION_BASIS_WORDS = {
  author: "stated by the author",
  plan: "stated in the capture plan",
  postgresql_docs_address: "read from the address: postgresql.org documentation for one release, /docs/<number>/",
  arxiv_address: "read from the address: an arXiv identifier with its version, vN",
  rfc_address: "read from the address: the number of a request for comments",
  commit_address: "read from the address: a full commit of a repository",
  plan_path_address: "read from the address: a semantic version at the place in the path that the capture plan named",
  gutenberg_header: "read from the content: the Project Gutenberg header in the file",
  release_tag_address: "read from the address: the tag of a release page, /releases/tag/<tag> or /-/releases/<tag>",
} as const;

export type VersionBasis = keyof typeof VERSION_BASIS_WORDS;

export interface VersionTie { version: string; version_basis: VersionBasis }

const COMMIT = /^[0-9a-f]{40}$/;
/** A full commit as Stemma records one: 40 lowercase hexadecimal digits. */
export const isCommit = (value: string): boolean => COMMIT.test(value);

/** MAJOR.MINOR.PATCH with an optional `v`, pre-release and build, as in Semantic Versioning 2.0.0. */
const SEMANTIC = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

const web = (address: string): URL | undefined => {
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
};

/** The commit a repository's file or tree address names, in the forms hosts are known to use. */
function commitOf(host: string, path: string[]): string | undefined {
  const at = (index: number, ok: boolean) => (ok && isCommit(path[index] ?? "") ? path[index] : undefined);
  // The GitLab form marks its own routes with a lone "-", on any host.
  const dash = path.indexOf("-");
  if (dash >= 2 && ["blob", "raw", "tree"].includes(path[dash + 1] ?? "")) return at(dash + 2, true);
  if (host === "raw.githubusercontent.com") return at(2, true);
  if (host === "github.com") return at(3, ["blob", "raw", "tree"].includes(path[2] ?? ""));
  if (host === "bitbucket.org") return at(3, ["src", "raw"].includes(path[2] ?? ""));
  // The Gitea and Forgejo form, on any host.
  return at(4, ["src", "raw"].includes(path[2] ?? "") && path[3] === "commit");
}

/**
 * The tag a release page's address names: GitHub's /<owner>/<name>/releases/tag/<tag>,
 * or the GitLab form /<group>/<name>/-/releases/<tag> on any host. The tag is one
 * whole step of the path, with nothing after it but a closing slash.
 */
function releaseTagOf(host: string, path: string[]): string | undefined {
  const rest = path.at(-1) === "" ? path.slice(0, -1) : path;
  const dash = rest.indexOf("-");
  const step = host === "github.com" && rest.length === 5 && rest[2] === "releases" && rest[3] === "tag" ? rest[4]
    : dash >= 2 && rest.length === dash + 3 && rest[dash + 1] === "releases" ? rest[dash + 2] : undefined;
  if (step === undefined || step === "") return undefined;
  let tag: string;
  try {
    tag = decodeURIComponent(step);
  } catch {
    return undefined;
  }
  return /^[^\s/\p{Cc}\p{Cf}]{1,100}$/u.test(tag) ? tag : undefined;
}

/**
 * The version an address states under one of the rules that need only the
 * address. Undefined where no rule applies, which is the answer for every
 * address that moves.
 */
export function versionInAddress(address: string): VersionTie | undefined {
  const url = web(address);
  if (!url) return undefined;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.split("/").slice(1);
  const found = (version: string, version_basis: VersionBasis): VersionTie => ({ version, version_basis });
  if (host === "postgresql.org") {
    // Releases are numbered 10 and up, and before that two numbers such as 9.6.
    const release = /^\/docs\/([1-9]\d|[6-9]\.\d)(\/|$)/.exec(url.pathname)?.[1];
    return release ? found(release, "postgresql_docs_address") : undefined;
  }
  if (host === "arxiv.org" || host === "export.arxiv.org") {
    const version = /^\/(?:abs|pdf|html|src|e-print|format)\/(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v[1-9]\d*)(?:\.pdf)?\/?$/.exec(url.pathname)?.[1];
    return version ? found(version, "arxiv_address") : undefined;
  }
  const rfc = host === "rfc-editor.org" ? /^\/rfc\/rfc([1-9]\d*)(?:\.(?:txt|html|pdf|xml))?$/
    : host === "ietf.org" ? /^\/rfc\/rfc([1-9]\d*)(?:\.(?:txt|html|pdf))?$/
    : host === "datatracker.ietf.org" ? /^\/doc\/(?:html\/|pdf\/)?rfc([1-9]\d*)(?:\.(?:txt|html|pdf))?\/?$/
    : host === "tools.ietf.org" ? /^\/(?:html|pdf)\/rfc([1-9]\d*)(?:\.pdf)?$/
    : undefined;
  if (rfc) {
    const number = rfc.exec(url.pathname)?.[1];
    return number ? found(`RFC ${number}`, "rfc_address") : undefined;
  }
  const tag = releaseTagOf(host, path);
  if (tag) return found(tag, "release_tag_address");
  const commit = commitOf(host, path);
  return commit ? found(commit, "commit_address") : undefined;
}

const PLACE = "{version}";

/** The two sides of a plan's `version_path`, or undefined when it names no one place for a version. */
function template(path: string): { before: string; after: string } | undefined {
  const [before, after, ...more] = path.split(PLACE);
  if (after === undefined || more.length > 0 || !/^https?:\/\/[^/?#]+\/([^?#]*\/)?$/.test(before!) || !(after === "" || after.startsWith("/"))) return undefined;
  return { before: before!, after };
}

/** Whether a plan's `version_path` is an address with `{version}` standing for one whole step of its path. */
export const isVersionPath = (path: string): boolean => template(path) !== undefined;

/** The semantic version at the place a plan named in an address of that documentation. */
export function versionAtPath(address: string, path: string): VersionTie | undefined {
  const sides = template(path);
  if (!sides || !address.startsWith(sides.before)) return undefined;
  const rest = address.slice(sides.before.length);
  const step = /^[^/?#]*/.exec(rest)![0];
  const after = rest.slice(step.length);
  const follows = sides.after === "" || after.startsWith(sides.after);
  return follows && SEMANTIC.test(step) ? { version: step, version_basis: "plan_path_address" } : undefined;
}

/**
 * What the rules read from the address an original was retrieved from. Where a
 * request was redirected, the address asked and the address that answered must
 * give the same version, so that a pinned address that leads to a moving one
 * pins nothing.
 */
export function readVersion(addresses: string[], versionPath?: string): VersionTie | undefined {
  const read = addresses.map((a) => (versionPath ? versionAtPath(a, versionPath) : undefined) ?? versionInAddress(a));
  const [first] = read;
  return first && read.every((r) => r?.version === first.version && r.version_basis === first.version_basis) ? first : undefined;
}

/**
 * Whether a recorded basis can still be traced: a basis never stands without its
 * version, and one that names an address rule gives that version from the
 * address the record holds.
 */
export function untraceableVersion(version: unknown, basis: unknown, address: unknown): boolean {
  if (typeof basis !== "string") return false;
  if (typeof version !== "string" || version === "") return true;
  if (!basis.endsWith("_address")) return false;
  if (typeof address !== "string") return true;
  if (basis === "plan_path_address") {
    // The plan is not part of the record, so only what the record can show is held to it.
    return !SEMANTIC.test(version) || !web(address)?.pathname.split("/").includes(version);
  }
  const read = versionInAddress(address);
  return read?.version !== version || read.version_basis !== basis;
}

/** One line that says which version is recorded and how it was learned. */
export function versionWords(version: unknown, basis: unknown): string {
  if (typeof version !== "string" || version === "") return "not recorded";
  const words = typeof basis === "string" && Object.hasOwn(VERSION_BASIS_WORDS, basis) ? VERSION_BASIS_WORDS[basis as VersionBasis] : "how it was learned is not recorded";
  return `${version} (${words})`;
}
