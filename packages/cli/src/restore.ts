// Writing again the text of a source file whose parts are not here (FR-104;
// CONTRACT-007 H). The committed manifest is the authority: parts are written
// only when a conversion gives exactly the files it lists, each with its
// recorded digest. Otherwise nothing is written. What is converted is the
// original, or bytes a recorded address gave that differ from it, as a page
// does that differs on each request; the digests decide in both cases.
import { InvalidInput, LIMITS, parsePageMap, partTexts, printable } from "@stemma/core";
import { assembleMarkedText, isObject, type JsonObject, type LoadedText, recordedConverter, rulesFor, serializeManifest, splitFrontMatter } from "@stemma/records";
import { type Original, runBeforeProjectWrite, writeProjectFile, writeStaged } from "@stemma/workspace";
import { namedFile, tools } from "./context.ts";
import { type ConversionOptions, convertOriginal } from "./conversion.ts";
import { canConvertAgain } from "./sources.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);

/**
 * The ways page labels may have been set. The manifest does not record labels
 * (the parts hold them), so each is tried and the digests decide. `entry` is a
 * supplied plan's entry for this original, with paths relative to `base`.
 */
function settings(media: string, entry: JsonObject | undefined, base: string): { how: string; options: () => ConversionOptions }[] {
  const convert = entry && isObject(entry.convert) ? entry.convert : {};
  const named = (path: unknown) => (typeof path === "string" ? namedFile(base, path, LIMITS.page_map_bytes) : undefined);
  const numbers = list(entry?.auxiliary).find((a) => a.role === "page_numbers")?.file;
  const pdf = media === "application/pdf";
  return [
    ...(typeof convert.page_map === "string" ? [{ how: "with the page map the plan names", options: () => ({ pageMap: parsePageMap(named(convert.page_map)!) }) }] : []),
    ...(pdf ? [false, true].map((textOrderPages) => ({
      how: `with page labels proposed from the printed numbers${textOrderPages ? " found in the order of the file's text" : ""}`,
      options: () => ({ autoPages: true, textOrderPages, ...(numbers ? { pageNumbers: named(numbers)! } : {}) }),
    })) : []),
    { how: pdf ? "with no page labels" : "", options: () => ({}) },
  ];
}

/**
 * Restores one source file's parts, and says in a sentence what was done. With
 * `from`, the bytes converted are not the original: that address gave them.
 */
export async function restoreText(
  root: string, text: LoadedText, original: Original & { name: string }, entry: JsonObject | undefined, base: string, markedLayout = false, from?: string,
): Promise<{ restored: boolean; said: string }> {
  const data = text.manifest.data!;
  const where = `${text.directory}/`;
  const not = (why: string) => ({ restored: false, said: `the text of ${where} was not restored${from ? ` from what ${printable(from)} gave` : ""}, and nothing was written. ${why}` });
  const tie = isObject(data.original) ? data.original : {};
  const files = list(tie.files);
  const conversion = data.conversion as JsonObject;
  if (files.length !== 1 || (!from && files[0]!.sha256 !== original.sha256) || !canConvertAgain(conversion, original.media_type)) {
    return not("Its text was supplied by a tool or typed, so Stemma cannot make it from the original. Copy it from wherever you keep it.");
  }
  const wanted = list(data.pages).map((p) => ({ index: Number(p.index), file: String(p.file), sha256: String(p.sha256), bytes: p.bytes }));
  const marked = wanted.length > 0 && wanted.every((part) => part.file === "text.md");
  let port = markedLayout && !marked;
  let closest: { differing: number[]; parts: number } | undefined;
  const failures: string[] = [];
  const version = recordedConverter(data);
  for (const { how, options } of settings(original.media_type, entry, base)) {
    let made;
    try {
      const lines = isObject(tie.repository_file);
      made = partTexts((await convertOriginal(original, { recognized: conversion.method === "ocr", ...(version ? { version } : {}), ...(lines ? { lines } : {}), ...options() })).converted);
    } catch (error) {
      if (!(error instanceof InvalidInput)) throw error;
      failures.push(error.message);
      continue;
    }
    const byIndex = new Map(made.map((part) => [part.index, part]));
    const differing = wanted.filter((part) => {
      const copy = byIndex.get(part.index);
      return !copy || copy.sha256 !== part.sha256 || (marked
        ? Buffer.byteLength(copy.text.replace(/\r\n/g, "\n")) !== part.bytes
        : copy.file !== part.file);
    }).map((part) => part.index);
    if (differing.length === 0 && made.length === wanted.length) {
      if (runBeforeProjectWrite(root)?.migrationDigest && !marked) port = true;
      if (marked || port) {
        const slices = wanted.map((part) => byIndex.get(part.index)!);
        const output = { path: `${text.directory}/text.md`, text: assembleMarkedText(slices) };
        if (port) {
          const manifest = text.manifest;
          const bytes = manifest.bytes!;
          const split = splitFrontMatter(new TextDecoder().decode(bytes));
          if ("problem" in split) return not("The source manifest cannot be read.");
          const pages = slices.map((slice) => ({ index: slice.index, file: "text.md", sha256: slice.sha256,
            bytes: Buffer.byteLength(slice.text.replace(/\r\n/g, "\n")) }));
          writeStaged(root, [output, { path: manifest.path, text: serializeManifest({ ...data, pages }, split.body) }], new Map([[manifest.path, bytes]]));
        } else writeStaged(root, [output], new Map());
      } else for (const part of wanted) {
        writeProjectFile(root, `${text.directory}/${part.file}`, byIndex.get(part.index)!.text);
      }
      const done = `restored ${wanted.length} ${data.paged === true ? "page" : "section"}${marked || port ? "(s) in " : " file(s) of "}${where}`;
      const proven = `${how ? ` (converted ${how})` : ""}. Each has the digest the manifest records.`;
      return {
        restored: true,
        said: from ? `${done} from what ${printable(from)} gave${proven} The text is restored, and the fetched copy is not the recorded original (its sha256 is ${original.sha256}): it was not kept, and nothing was compared with the original.`
          : `${done}${proven}`,
      };
    }
    if (!closest || differing.length < closest.differing.length) closest = { differing, parts: made.length };
  }
  if (!closest) return not(failures[0] ?? "The original could not be converted.");
  const now: Record<string, string> = { ...tools(), "stemma-convert": rulesFor(version ?? "") ?? tools()["stemma-convert"]! };
  const changed = list(conversion.tools).filter((t) => now[String(t.name)] !== undefined && now[String(t.name)] !== t.version)
    .map((t) => `${String(t.name)} ${String(t.version)} then, ${now[String(t.name)]} now`);
  const shown = closest.differing.slice(0, 20).join(", ");
  return not([
    from ? "Its bytes are not the recorded original, and converting them does not give the recorded text:" : "The original is the recorded one, but converting it again does not give the recorded text:",
    closest.differing.length > 0 ? `${closest.differing.length} of ${wanted.length} listed parts differ (index ${shown}${closest.differing.length > 20 ? ", and more" : ""})` : "the listed parts agree",
    closest.parts !== wanted.length ? `and it gives ${closest.parts} parts where the manifest lists ${wanted.length}` : "",
    changed.length > 0 ? `. Converter versions differ: ${changed.join("; ")}` : "",
    from ? ". Give the recorded original (--originals), or copy the text from wherever you keep it."
      : ". The text may have been corrected or relabelled by hand: copy it from wherever you keep it, or give the page map used, in an ingest plan (--plan).",
  ].filter(Boolean).join(" ").replace(/ \./g, "."));
}
