import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

export type ConvertedFrom = "tiff" | "eps";

export interface Converter {
  path: string;
  name: string;
  calledAs: string;
  version: string;
}

export const CONVERTER_MILLISECONDS = 120_000;
export const VERSION_NOT_ASKED = "not asked of the program";
export const CONVERTERS_NOT_CONTAINED = "Converter runs are not contained: each program ran with the author's rights, and nothing limited what it read, wrote, or reached over a network.";
const MOST_OUTPUT = 500 * 1024 * 1024;

const environment = (home: string): Record<string, string> => ({
  HOME: home, TMPDIR: home, TEMP: home, TMP: home,
  ...Object.fromEntries(["PATH", "SystemRoot", "WINDIR"].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]!]]))),
});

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
const isGhostscript = (name: string): boolean => /^(gs|ghostscript|gswin(32|64)c?)(-?[\d.]+)?$/.test(plainName(name));
const knownName = (name: string): boolean => isGhostscript(name) || ["sips", "magick"].includes(plainName(name));

export function converterArguments(name: string, from: ConvertedFrom, input: string, output: string): string[] {
  if (from === "tiff" && plainName(name) === "sips") return ["-s", "format", "png", input, "--out", output];
  if (from === "tiff" && plainName(name) === "magick") return [`${input}[0]`, output];
  if (isGhostscript(name)) {
    return from === "eps" ? ["-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-dEPSCrop", "-sDEVICE=pdfwrite", `-sOutputFile=${output}`, input]
      : ["-dSAFER", input, output];
  }
  return [input, output];
}

export function convertImage(converter: Converter, from: ConvertedFrom, bytes: Uint8Array): { bytes: Uint8Array; sha256: string } | { problem: string } {
  const work = mkdtempSync(join(tmpdir(), "stemma-converter-"));
  try {
    const input = join(work, from === "tiff" ? "input.tif" : "input.eps");
    const output = join(work, from === "tiff" ? "output.png" : "output.pdf");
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
