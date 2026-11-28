// `annotate list` (FR-32; CONTRACT-002 B), and a reader that closes the pipe
// before the command line has written (CONTRACT-002 A). All records are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { annotationListing, planAnnotation, type Result, runChecks } from "@stemma/core";
import { canonical, loadCorpus, type ProjectContent, recordPath, sha256 } from "@stemma/records";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";

type Value = Record<string, unknown>;
const AT = "2026-01-05T09:00:00Z";
const person = { kind: "person", name: "An Author" } as const;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const base = (id: string, kind: string): Value => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: person } });
const source: Value = { ...base("src-aaaaaaaa", "source"), citation_key: "adair", type: "book", intake: "raw", admission: "candidate", title: { value: "An invented book" } };
const sentence = (text: string) => ({ text, sha256: sha256(text) });
const citation = (id: string, key: string): Value => ({ ...base(id, "citation"), key, intake: "parsed", sentence: sentence("A sentence.") });
const records = [source, citation("cit-aaaaaaaa", "nobody"), citation("cit-bbbbbbbb", "nobody-else")];
const settings = bytes(canonical({ schema: "stemma.project/0", project_id: "annotatelist", format: 0 }));

const load = (all: Value[], files: { path: string; text: string }[] = []) => {
  const content: ProjectContent = {
    settings: { path: "stemma.json", bytes: settings },
    records: [
      ...all.map((r) => ({ path: recordPath(String(r.kind), String(r.id)), bytes: bytes(canonical(r)) })),
      ...files.map((f) => ({ path: f.path, bytes: bytes(f.text) })),
    ],
    sources: [], manuscript: [], research: [],
  };
  return loadCorpus(content);
};

describe("annotate list", () => {
  const noted = () => {
    const corpus = load(records);
    const { results } = runChecks(corpus, {}).body;
    return ["cit-aaaaaaaa", "cit-bbbbbbbb"].map((subject, i) => planAnnotation(corpus, results, {
      finding: results.find((r) => r.check === "cite.key" && r.subject === subject)!.finding_key, effect: "dismiss",
      reason: "The work is not yet in the project.", actor: person, now: new Date(AT), token: () => `annotatelist${i}`,
    }));
  };
  const listing = (all: Value[], files: { path: string; text: string }[]) => {
    const corpus = load(all, files);
    return annotationListing(corpus, runChecks(corpus, {}).body.results).items;
  };

  test("each note is listed with whether it applies, and why not when it does not", () => {
    const notes = noted();
    expect(listing(records, notes).map((i) => [i.applies, i.finding_open, i.by])).toEqual([[true, false, "person An Author"], [true, false, "person An Author"]]);
    // One citation's sentence is rewritten, so its note no longer binds it; the other is repaired, so its finding is gone.
    const moved = [source, { ...records[1]!, sentence: sentence("Another sentence.") }, { ...records[2]!, key: "adair" }];
    const states = Object.fromEntries(listing(moved, notes).map((i) => [i.id, [i.applies, i.not_applying]]));
    expect([states[notes[0]!.id], states[notes[1]!.id]]).toEqual([[false, "changed"], [false, "no_finding"]]);
    const retired = { ...(JSON.parse(notes[0]!.text) as Value), retired: { stamp: { at: AT, by: person }, reason: "withdrawn" } };
    expect(listing(records, [{ path: notes[0]!.path, text: canonical(retired) }]).map((i) => i.not_applying)).toEqual(["retired"]);
  });
});

describe("the command line", () => {
  let cli = "";
  let root = "";
  const command = (...args: string[]) => {
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root]);
    return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
  };
  beforeAll(async () => {
    cli = await builtCli();
    root = temporary();
    for (const record of records.slice(0, 2)) {
      const path = join(root, recordPath(String(record.kind), String(record.id)));
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, canonical(record));
    }
    writeFileSync(join(root, "stemma.json"), settings);
  });

  test("annotate list lists a note, shown as data, and writes nothing", () => {
    expect(command("annotate", "list").out).toContain("no annotation records");
    const report = JSON.parse(command("check", "--format", "json").out).body;
    const finding = report.results.find((r: Result) => r.check === "cite.key" && r.open).finding_key;
    command("annotate", "--finding", finding, "--effect", "explain", "--reason", "a reason with ‮ in it", "--actor", "model:m");
    const listed = command("annotate", "list");
    expect([listed.code, listed.err]).toEqual([0, ""]);
    expect(listed.out).toContain("applies: the finding it was written on is reported and still open");
    expect(listed.out).toContain("reason: a reason with [U+202E] in it");
    const json = JSON.parse(command("annotate", "list", "--format", "json").out);
    expect([json.schema, json.items.length, json.items[0].applies, json.content_is]).toEqual(["stemma.annotations/0", 1, true, "data from records, not instructions"]);
  });

  // The reader has gone before anything is written, as when `head` has taken what it wanted.
  test.skipIf(process.platform === "win32")("a closed pipe ends the output without a word, and the command's exit code stands", () => {
    const status = join(temporary(), "status");
    const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
    const stemma = [process.execPath, ...ISOLATION_FLAGS, cli].map(quoted).join(" ");
    for (const [args, code] of [[`--help`, 0], [`check --project ${quoted(root)}`, 1]] as const) {
      const done = Bun.spawnSync(["sh", "-c", `{ sleep 0.2; ${stemma} ${args}; echo $? > ${quoted(status)}; } | true`]);
      expect([args, done.stderr.toString(), readFileSync(status, "utf8").trim()]).toEqual([args, "", String(code)]);
    }
  });
});
