// The release file (SD-010 BR-1015): the command line as one file, stemma.js,
// with nothing beside it, for another repository's automation to run `check`
// with the pinned Bun and no plugin. It also writes stemma.js.sha256. The
// release-tag run attaches both to the tag's GitHub release (publish.yml).
//
//   bun scripts/release-file.ts <directory>
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PINNED_BUN } from "../packages/cli/src/runtime.ts";
import { unresolvedImports } from "./build.ts";

const root = join(import.meta.dir, "..");

export const RELEASE_FILE = "stemma.js";
export const DIGEST_FILE = `${RELEASE_FILE}.sha256`;

/** Stemma's license and those of the code bundled into the command line, as the plugin ships them (BR-1004). */
export function licenses(): [string, string][] {
  const cite = join(root, "packages/cite/vendor/licenses");
  const files: [string, string][] = [
    ["Stemma", join(root, "LICENSE")],
    ["Citation formatter: notice", join(cite, "NOTICE.txt")],
    ["citeproc-js", join(cite, "citeproc-js-LICENSE")],
    ["Common Public Attribution License 1.0", join(cite, "CPAL-1.0.txt")],
    ["Creative Commons Attribution-ShareAlike 3.0", join(cite, "CC-BY-SA-3.0.txt")],
    ["pdfjs-dist", join(root, "node_modules/pdfjs-dist/LICENSE")],
  ];
  return files.map(([name, path]) => [name, readFileSync(path, "utf8").replace(/\r\n?/g, "\n")]);
}

/** The comment that follows `// @bun`: what the file is, how to run it, and the licenses. */
function header(version: string): string {
  const lines = [
    `Stemma ${version}: the command line as one file (SD-010 BR-1015).`,
    `Run it with Bun ${PINNED_BUN}: bun --no-install --no-env-file --config=/dev/null stemma.js check --project <dir>`,
    "It supports check, doctor and version. Instructions: https://github.com/DocumentDrivenDX/stemma/blob/main/docs/release-file.md",
    "",
    "The licenses of Stemma and of the code bundled in this file follow.",
    ...licenses().flatMap(([name, text]) => ["", `==== ${name}`, "", ...text.trimEnd().split("\n")]),
  ];
  return `${lines.map((line) => (line ? `// ${line}` : "//")).join("\n")}\n`;
}

/** Builds the one file and its digest into `outdir`, and returns the digest. */
export async function buildReleaseFile(outdir: string): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(root, "packages/cli/src/main.ts")],
    // No splitting: the PDF reader goes into the one file, not a chunk beside it.
    splitting: false, target: "bun", minify: false,
  });
  if (!built.success) throw new Error(built.logs.join("\n"));
  if (built.outputs.length !== 1) throw new Error(`the bundle is ${built.outputs.length} files, not one: ${built.outputs.map((o) => o.path).join(", ")}`);
  const code = await built.outputs[0]!.text();
  const left = unresolvedImports(code);
  if (left.length > 0) throw new Error(`unresolved imports in the release file: ${left.join(", ")}`);
  // Bun reads `// @bun` on the first line as "already built", so it stays first.
  const first = code.indexOf("\n");
  if (code.slice(0, first) !== "// @bun") throw new Error("the bundle does not start with // @bun");
  const version = (JSON.parse(readFileSync(join(root, ".claude-plugin/plugin.json"), "utf8")) as { version: string }).version;
  const text = `${code.slice(0, first + 1)}${header(version)}${code.slice(first + 1)}`;
  const digest = createHash("sha256").update(text).digest("hex");
  mkdirSync(outdir, { recursive: true });
  writeFileSync(join(outdir, RELEASE_FILE), text);
  // The format `sha256sum --check` reads.
  writeFileSync(join(outdir, DIGEST_FILE), `${digest}  ${RELEASE_FILE}\n`);
  return digest;
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: bun scripts/release-file.ts <directory>");
    process.exit(2);
  }
  const outdir = resolve(dir);
  const digest = await buildReleaseFile(outdir);
  console.log(`${join(outdir, RELEASE_FILE)}\nsha256 ${digest}`);
}
