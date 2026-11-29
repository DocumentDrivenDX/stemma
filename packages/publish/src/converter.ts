// A TIFF or EPS figure converted by a program the author names on the command
// line, which is already installed on this computer (CONTRACT-006 G,
// "Images"). Stemma bundles and fetches no converter. Nothing in the project can
// name one: a program is code, and only the author's own command chooses it. It
// is given a copy of the file in a folder of its own and a short environment,
// which does not contain it: it runs with the author's rights.
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

export type ConvertedFrom = "tiff" | "eps";

export interface Converter {
  path: string;
  /** The program's file name, which is recorded: no path on this computer is. */
  name: string;
  /** The name that says how it is called: its own, or that of a Ghostscript it links to. */
  calledAs: string;
  version: string;
}

export const CONVERTER_MILLISECONDS = 120_000;
export const VERSION_NOT_ASKED = "not asked of the program";
/** What `build.json` says of every converter run. */
export const CONVERTERS_NOT_CONTAINED = "Converter runs are not contained: each program ran with the author's rights, and nothing limited what it read, wrote, or reached over a network.";
const MOST_OUTPUT = 500 * 1024 * 1024;

const environment = (home: string): Record<string, string> => ({
  HOME: home, TMPDIR: home, TEMP: home, TMP: home,
  ...Object.fromEntries(["PATH", "SystemRoot", "WINDIR"].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]!]]))),
});

/** The program the author named, or why it is not used. A program inside the project is not: the project's files do not choose what runs. */
export function findConverter(named: string, projectRoot: string): Converter | { problem: string } {
  const found = /[\\/]/.test(named) ? resolve(named) : Bun.which(named);
  if (!found || !lstatSync(found, { throwIfNoEntry: false })) return { problem: `no program ${JSON.stringify(basename(named))} is installed where the command names it` };
  let real: string;
  try {
    real = realpathSync(found);
  } catch {
    return { problem: `the program ${JSON.stringify(basename(named))} cannot be reached` };
  }
  for (const path of [resolve(found), real]) {
    const inside = relative(realpathSync(projectRoot), path);
    if (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) {
      return { problem: "the program named is a file inside the project, which Stemma does not run: name a converter installed on this computer" };
    }
  }
  // Only a program Stemma knows by name is asked its version. Any other may
  // take `--version` for a file name, so it runs only to convert a figure.
  const name = basename(found);
  const calledAs = isGhostscript(basename(real)) ? basename(real) : name;
  if (!knownName(calledAs)) return { path: found, name, calledAs, version: VERSION_NOT_ASKED };
  const home = mkdtempSync(join(tmpdir(), "stemma-converter-"));
  try {
    const asked = Bun.spawnSync([found, "--version"], { cwd: home, env: environment(home), stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 10_000 });
    const line = asked.exitCode === 0 ? asked.stdout.toString().split(/\r?\n/).find((l) => l.trim() !== "")?.trim().slice(0, 120) : undefined;
    return { path: found, name, calledAs, version: line ?? "not stated by the program" };
  } catch {
    return { problem: `the program ${JSON.stringify(basename(named))} could not be run` };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const plainName = (name: string): string => name.toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
/** Ghostscript's names, with or without a version number, as it is installed. */
const isGhostscript = (name: string): boolean => /^(gs|ghostscript|gswin(32|64)c?)(-?[\d.]+)?$/.test(plainName(name));
const knownName = (name: string): boolean => isGhostscript(name) || ["sips", "magick"].includes(plainName(name));

/**
 * How a program is called. The ones with their own forms are known by name;
 * any other is called as `<program> <input> <output>`, so that an author can
 * name a short script of their own. Ghostscript is always given `-dSAFER`.
 */
export function converterArguments(name: string, from: ConvertedFrom, input: string, output: string): string[] {
  if (from === "tiff" && plainName(name) === "sips") return ["-s", "format", "png", input, "--out", output];
  if (from === "tiff" && plainName(name) === "magick") return [`${input}[0]`, output];
  if (isGhostscript(name)) {
    return from === "eps" ? ["-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-dEPSCrop", "-sDEVICE=pdfwrite", `-sOutputFile=${output}`, input]
      : ["-dSAFER", input, output];
  }
  return [input, output];
}

/** The converted bytes, or why there are none. A TIFF is asked for as a PNG, and an EPS as a PDF. */
export function convertImage(converter: Converter, from: ConvertedFrom, bytes: Uint8Array): { bytes: Uint8Array; sha256: string } | { problem: string } {
  const work = mkdtempSync(join(tmpdir(), "stemma-converter-"));
  try {
    const input = join(work, from === "tiff" ? "input.tif" : "input.eps");
    const output = join(work, from === "tiff" ? "output.png" : "output.pdf");
    // A copy, so that a converter that writes over its input changes nothing of the author's.
    writeFileSync(input, bytes);
    const done = Bun.spawnSync([converter.path, ...converterArguments(converter.calledAs, from, input, output)],
      { cwd: work, env: environment(work), stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: CONVERTER_MILLISECONDS });
    if (done.exitCode !== 0) {
      return { problem: done.exitCode === null ? `${converter.name} was stopped after ${CONVERTER_MILLISECONDS / 1000} seconds or ended abnormally` : `${converter.name} ended with exit status ${done.exitCode}` };
    }
    const made = lstatSync(output, { throwIfNoEntry: false });
    if (!made?.isFile() || made.size === 0) return { problem: `${converter.name} wrote no output file` };
    if (made.size > MOST_OUTPUT) return { problem: `what ${converter.name} wrote is over 500 MiB` };
    const held = new Uint8Array(readFileSync(output));
    return { bytes: held, sha256: createHash("sha256").update(held).digest("hex") };
  } catch {
    return { problem: `${converter.name} could not be run` };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
