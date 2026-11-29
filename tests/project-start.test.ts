// `setup` and `log add` (FR-1, FR-60; CONTRACT-002 B6), and the rules for
// governing records. All projects, statements and entries are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "@stemma/core";
import { canonical, loadCorpus, validateRecord } from "@stemma/records";
import { initProject, readProject } from "@stemma/workspace";
import { STYLE } from "../packages/cite/src/format.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";

type Value = Record<string, any>;

describe("the governing record rules", () => {
  const stamp = { at: "2026-01-05T09:00:00Z", by: { kind: "person", name: "An Author" } };
  const codes = (kind: string, folder: string, fields: Value) => {
    const id = `${kind === "governing_record" ? "gvr" : "gve"}-aaaaaaaa`;
    return validateRecord({ schema: "stemma.record/0", id, kind, created: stamp, ...fields }, `records/${folder}/${id}.json`).problems.map((p) => p.code);
  };

  test("a record with no entry and an entry with no date are sound", () => {
    expect(codes("governing_record", "governing-records", { record_type: "errata", name: "Errata" })).toEqual([]);
    expect(codes("governing_entry", "governing-entries", { record: "gvr-aaaaaaaa", text: "An invented entry." })).toEqual([]);
  });

  test("an empty text, a day that does not exist, and a path on a computer are reported", () => {
    expect(codes("governing_record", "governing-records", { record_type: "errata", name: " ", path: "/Users/someone/errata.md" })).toEqual(["empty_value", "bad_path"]);
    expect(codes("governing_record", "governing-records", { record_type: "errata", name: "Errata", path: "../errata.md" })).toEqual(["bad_path"]);
    expect(codes("governing_entry", "governing-entries", { record: "gvr-aaaaaaaa", text: "", date: "2026-02-30" })).toEqual(["empty_value", "bad_date"]);
  });
});

describe("the command line", () => {
  let cli = "";
  beforeAll(async () => {
    cli = await builtCli();
  });

  const project = () => {
    const root = temporary();
    initProject(root);
    return root;
  };
  const run = (root: string, args: string[], input?: unknown) => {
    const extra = input === undefined ? [] : ["--input", "-"];
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, ...extra, "--project", root], {
      ...(input === undefined ? {} : { stdin: new TextEncoder().encode(JSON.stringify(input)) }),
    });
    return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
  };
  const setup = (root: string, input: unknown, actor = "person:An Author") => run(root, ["setup", "--actor", actor, "--format", "json"], input);
  const records = (root: string, folder: string): Value[] => {
    const directory = join(root, "records", folder);
    return existsSync(directory) ? readdirSync(directory).map((name) => JSON.parse(readFileSync(join(directory, name), "utf8"))) : [];
  };
  const settings = (root: string): Value => JSON.parse(readFileSync(join(root, "stemma.json"), "utf8"));
  const states = (out: string) => Object.fromEntries((JSON.parse(out).inputs as Value[]).map((i) => [i.name, i.state]));

  const stated = {
    thesis: "River trade shaped the town's charter.", audience: "historians", scope: "1180-1320", citation_style: "chicago-notes-bibliography",
  };

  test("setup stores what the author stated, as stated, and creates the governing records but no register file", () => {
    const root = project();
    const done = setup(root, stated);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(records(root, "claims").map((c) => [c.role, c.text, c.review.state])).toEqual([["thesis", stated.thesis, "unreviewed"]]);
    expect(settings(root)).toMatchObject({ audience: "historians", scope: "1180-1320", citation_style: { id: "chicago-notes-bibliography", sha256: STYLE.sha256, locale: "en-US" } });
    expect(records(root, "governing-records").map((r) => r.record_type).sort()).toEqual(["changelog", "decision_log", "errata"]);
    expect(states(done.out)).toEqual({ thesis: "added", audience: "added", scope: "added", citation_style: "added", methodology: "missing", constructs: "missing" });
    // No check that depends on constructs runs, and none is reported as having passed.
    const { body } = runChecks(loadCorpus(readProject(root)), {});
    expect(body.results.filter((r) => r.check.startsWith("construct."))).toEqual([]);
    expect(body.not_run.filter((n) => n.check === "record.valid" || n.check.startsWith("construct."))).toEqual([]);
    expect(body.results.filter((r) => r.check === "record.valid" && r.open)).toEqual([]);
  });

  test("what the author did not state stays missing, and a missing rules.md is created", () => {
    const root = project();
    rmSync(join(root, "rules.md"));
    const done = setup(root, { audience: "historians" });
    expect(done.code).toBe(0);
    expect(existsSync(join(root, "rules.md"))).toBe(true);
    expect(JSON.parse(done.out).rules).toBe("created");
    expect(records(root, "claims")).toEqual([]);
    expect(Object.keys(settings(root)).sort()).toEqual(["audience", "format", "project_id", "schema"]);
    expect(states(done.out)).toMatchObject({ thesis: "missing", scope: "missing", citation_style: "missing" });
    const text = run(root, ["setup", "--actor", "person:An Author"], {});
    expect(text.out).toContain("Thesis (missing: not stated)");
    expect(text.out).toContain("That is its default, not the author's statement.");
    expect(text.out).toContain("That is not a pass.");
  });

  test("run again it fills only what is missing, and replaces only what the input names", () => {
    const root = project();
    setup(root, stated);
    rmSync(join(root, "records/governing-records", `${records(root, "governing-records").find((r) => r.record_type === "errata")!.id}.json`));
    const held = records(root, "governing-records").map((r) => r.id).sort();
    const claim = records(root, "claims")[0]!;

    const other = setup(root, { thesis: "The charter shaped river trade.", scope: "1180-1400", audience: "historians" });
    expect(other.code).toBe(1);
    expect(states(other.out)).toMatchObject({ thesis: "differs", scope: "differs", audience: "unchanged", citation_style: "kept" });
    expect(records(root, "claims")).toEqual([claim]);
    expect(settings(root).scope).toBe("1180-1320");
    expect(records(root, "governing-records")).toHaveLength(3);
    expect(records(root, "governing-records").map((r) => r.id)).toEqual(expect.arrayContaining(held));

    const chosen = setup(root, { thesis: "The charter shaped river trade.", scope: "1180-1400", replace: ["thesis"] });
    expect(states(chosen.out)).toMatchObject({ thesis: "revised", scope: "differs" });
    expect(records(root, "claims").map((c) => [c.id, c.text])).toEqual([[claim.id, "The charter shaped river trade."]]);
    expect(settings(root).scope).toBe("1180-1320");
  });

  test("constructs and methodology can be added and revised later, with the review mark following who revised them", () => {
    const root = project();
    setup(root, {});
    const added = setup(root, { methodology: "prosopography", constructs: [{ label: "charter community", definition: "Those a charter names.", ownership: "author" }] }, "model:a-model");
    expect(added.code).toBe(0);
    expect(records(root, "constructs").map((c) => [c.label.value, c.definition, c.ownership, c.review.state])).toEqual([["charter community", "Those a charter names.", "author", "unreviewed"]]);
    expect(records(root, "methods")[0]!.statement).toBe("prosopography");

    const method = records(root, "methods")[0]!;
    const revised = setup(root, { methodology: "prosopography and landscape survey", replace: ["methodology"] });
    expect(states(revised.out)).toMatchObject({ methodology: "revised", "construct:charter community": "kept" });
    expect(records(root, "methods").map((m) => [m.id, m.statement])).toEqual([[method.id, "prosopography and landscape survey"]]);

    const kept = setup(root, { constructs: [{ label: "charter community", definition: "Another definition." }] });
    expect(states(kept.out)["construct:charter community"]).toBe("differs");
    setup(root, { constructs: [{ label: "charter community", definition: "Another definition." }], replace: ["construct:charter community"] });
    expect(records(root, "constructs").map((c) => [c.definition, c.ownership])).toEqual([["Another definition.", "author"]]);
  });

  test("a citation style recorded as plain text is the same style when restated, and another when it names another", () => {
    const held = (name: string) => {
      const root = project();
      writeFileSync(join(root, "stemma.json"), canonical({ ...settings(root), citation_style: name }));
      return root;
    };
    const pinned = { id: "chicago-notes-bibliography", sha256: STYLE.sha256, locale: "en-US" };
    const root = held("chicago-notes-bibliography");
    const same = setup(root, { citation_style: "chicago-notes-bibliography", scope: "1180-1320" });
    expect(same.code).toBe(0);
    expect(states(same.out)).toMatchObject({ citation_style: "revised", scope: "added" });
    expect(settings(root)).toMatchObject({ citation_style: pinned, scope: "1180-1320" });
    expect(states(setup(root, { citation_style: "chicago-notes-bibliography" }).out)).toMatchObject({ citation_style: "unchanged" });

    const other = held("author-date");
    const differs = setup(other, { citation_style: "chicago-notes-bibliography" });
    expect((JSON.parse(differs.out).inputs as Value[]).find((i) => i.name === "citation_style")).toMatchObject({ state: "differs", value: "author-date", stated: "chicago-notes-bibliography" });
    expect(settings(other).citation_style).toBe("author-date");
    expect(states(setup(other, { citation_style: "chicago-notes-bibliography", replace: ["citation_style"] }).out)).toMatchObject({ citation_style: "revised" });
    expect(settings(other).citation_style).toEqual(pinned);
  });

  test("a request that is not valid writes nothing", () => {
    const root = project();
    for (const input of [{ citation_style: "author-date" }, { scope: " " }, { thesis: "T.", replace: ["scope"] }, { constructs: [{ definition: "x" }] }, { persona: "x" }]) {
      expect([input, setup(root, input).code]).toEqual([input, 5]);
    }
    expect(run(root, ["setup"], {}).code).toBe(2);
    expect(existsSync(join(root, "records/governing-records"))).toBe(false);
  });

  test("log add writes one entry to the record named, and fills no date", () => {
    const root = project();
    setup(root, {});
    const errata = records(root, "governing-records").find((r) => r.record_type === "errata")!.id;
    const add = (input: unknown, record = errata) => run(root, ["log", "add", "--record", record, "--actor", "person:An Author"], input);
    expect(add({ text: "A date was wrong in chapter two.", cause: "A misread note.", fix: "Corrected." }).code).toBe(0);
    expect(records(root, "governing-entries").map((e) => [e.record, e.text, e.cause, e.date])).toEqual([[errata, "A date was wrong in chapter two.", "A misread note.", undefined]]);
    expect(add({ text: "x", date: "2026-13-01" }).code).toBe(5);
    expect(add({ text: "x", chapter: "chp-aaaaaaaaaaaa" }).code).toBe(5);
    // Neither saves a path on the author's computer, or a secret in an address, into a project that may be public.
    for (const unsafe of [{ text: "x", cause: "From /Users/someone/old.md." }, { text: "See https://example.org/a?token=abc" }]) expect(add(unsafe).code).toBe(5);
    expect(setup(root, { scope: "What is in file:///Users/someone/notes." }).code).toBe(5);
    expect(setup(root, { constructs: [{ label: "x", definition: "https://u:p@example.org/" }] }).code).toBe(5);
    const wrong = add({ text: "x" }, "gvr-zzzzzzzzzzzz");
    expect([wrong.code, wrong.err]).toEqual([5, expect.stringContaining(`${errata} (errata)`)]);
    expect(records(root, "governing-entries")).toHaveLength(1);
  });

  test.skipIf(process.platform === "win32")("through the launcher, `setup` with --input is the command line's and without it the launcher's", () => {
    const sh = readFileSync(join(ROOT, "scripts/stemma.sh"), "utf8");
    const plugin = temporary();
    const data = join(temporary(), "data");
    Bun.spawnSync(["mkdir", "-p", join(plugin, "scripts"), join(plugin, "dist"), join(data, "bun-1.4.5")]);
    writeFileSync(join(plugin, "scripts/stemma.sh"), sh);
    // A stand-in for Bun that reports the pinned version, and otherwise says what it was given.
    writeFileSync(join(data, "bun-1.4.5/bun"), '#!/bin/sh\ncase "$*" in *--version) echo 1.4.5 ;; *) echo "command line: $*" ;; esac\n', { mode: 0o755 });
    writeFileSync(join(plugin, "dist/stemma.js"), "");
    const launch = (...args: string[]) => Bun.spawnSync(["/bin/sh", join(plugin, "scripts/stemma.sh"), data, ...args]).stdout.toString();
    expect(launch("setup")).toStartWith("Bun 1.4.5 is ready");
    expect(launch("setup", "--project", "/p")).toStartWith("Bun 1.4.5 is ready");
    expect(launch("setup", "--input", "-", "--project", "/p")).toContain("dist/stemma.js setup --input - --project /p");
  });
});
