// Automatic conversion of old Stemma projects on the existing migrate path
import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { loadCorpus } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { NO_AUTO_CONVERT } from "../packages/cli/src/main.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { Browsing, endRuns } from "./browse-run.ts";
import { builtCli, slashed, temporary, WINDOWS } from "./helpers.ts";
import { start as startMcp } from "./mcp-project.ts";
import { endMcp } from "./mcp-run.ts";
import { smallProject, SMALL_CITATION } from "./small-project.ts";

const executable = builtCli(join(temporary(), "dist"));
const json = "--format=json";

afterAll(async () => {
  await endMcp();
  await endRuns();
});

function git(root: string, ...args: string[]): string {
  const run = Bun.spawnSync([
    "git",
    "-C",
    root,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    ...args,
  ]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  return run.stdout.toString().trim();
}

function commit(root: string, message: string): void {
  git(root, "add", "--", ".");
  git(root, "commit", "-m", message);
}

function project(setup?: (root: string) => void): string {
  const root = smallProject();
  writeFileSync(join(root, ".gitignore"), ".stemma/\nbuild/\n");
  setup?.(root);
  git(root, "init", "-b", "main");
  commit(root, "Legacy project");
  return root;
}

async function run(root: string, ...args: string[]) {
  const done = Bun.spawnSync([
    process.execPath,
    ...ISOLATION_FLAGS,
    await executable,
    ...args,
    "--project",
    root,
  ]);
  return {
    code: done.exitCode,
    out: done.stdout.toString(),
    err: done.stderr.toString(),
  };
}

function patchFile(value: unknown): string {
  const path = join(temporary(), "input.json");
  writeFileSync(path, JSON.stringify(value));
  return path;
}

function isLegacy(root: string): boolean {
  const content = readProject(root);
  return (
    content.records.some((file) => file.path.endsWith(".json")) &&
    !content.catalog?.length
  );
}

function isConverted(root: string): boolean {
  const content = readProject(root);
  return (
    !content.records.some((file) => file.path.endsWith(".json")) &&
    (content.catalog?.length ?? 0) > 0 &&
    existsSync(join(root, "sources/volume1850/text.md"))
  );
}

async function observeCli(source: string): Promise<string> {
  const directory = temporary();
  writeFileSync(join(directory, "observe.mjs"), source);
  const watched = join(directory, "stemma.js");
  const cli = readFileSync(await executable, "utf8");
  const instrumented = cli.replace(
    /\bfrom\s*["'](?:node:)?fs["']/g,
    'from "./observe.mjs"',
  );
  expect(instrumented !== cli).toBe(true);
  writeFileSync(watched, instrumented);
  return watched;
}

describe("automatic storage conversion: commands that convert and commands that never do", () => {
  test("a project-writing command converts a clean legacy checkout, tells the user on stderr, and keeps JSON stdout clean", async () => {
    const root = project();
    const edit = patchFile({ set: { x: { exemplar: "Auto-converted edit" } } });
    const edited = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(edited.code, edited.out + edited.err).toBe(0);
    // Stdout stays a single valid JSON document even when automatic conversion announces itself.
    expect(() => JSON.parse(edited.out)).not.toThrow();
    expect(edited.err).toContain(
      "Converted this project to Stemma's new storage format",
    );
    expect(edited.err).toContain(
      "Stemma 0.0.29 and earlier cannot open this format (version_unsupported)",
    );
    expect(edited.err).toContain(
      "git restore --source=HEAD --staged --worktree --",
    );
    expect(edited.err).toContain("git clean -f --");
    expect(edited.err).toContain("git revert <commit>");
    expect(edited.err).not.toContain("git reset --hard");
    expect(edited.err).not.toContain("git clean -fd");
    expect(isConverted(root)).toBe(true);
    expect(
      JSON.parse(readFileSync(join(root, "stemma.json"), "utf8")).format,
    ).toBe(1);
    const corpus = loadCorpus(readProject(root));
    expect(corpus.catalog?.problems).toEqual([]);
    expect(corpus.byId.get(SMALL_CITATION)?.data?.x).toEqual({
      exemplar: "Auto-converted edit",
    });

    // Subsequent writes on the already-converted project produce no conversion notice.
    const second = patchFile({ set: { x: { exemplar: "Second edit" } } });
    const again = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      second,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(again.code, again.out + again.err).toBe(0);
    expect(again.err).toBe("");
    expect(
      loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Second edit" });
  });

  test("read-only commands, excluded write-lock commands, and usage errors never convert", async () => {
    const root = project();
    const batch = join(temporary(), "batch.jsonl");
    writeFileSync(
      batch,
      JSON.stringify({
        source: "volume1850",
        words: "The subsidence of the floor",
      }) + "\n",
    );
    const sheet = join(root, "build/ledger.json");

    const readonlyCalls: string[][] = [
      ["record", "show", SMALL_CITATION],
      ["record", "search", "subsidence"],
      ["source", "list"],
      ["validate"],
      ["check", "--all", json],
      ["status", "volume1850", json],
      ["migrate", "--list", json],
      ["passage", "capture", "--input", batch],
      ["research", "corpus", "subsidence"],
      ["fmt"],
      ["build", "report"],
      ["build", "report", "--check"],
      ["ledger", "sheet", sheet],
    ];
    for (const args of readonlyCalls) {
      const res = await run(root, ...args);
      expect([args, res.code < 2]).toEqual([args, true]);
      expect(isLegacy(root), `${args.join(" ")} must not convert`).toBe(true);
    }

    // Usage errors (exit 2) never convert.
    const badUsage = await run(root, "key", "rename");
    expect(badUsage.code).toBe(2);
    expect(isLegacy(root)).toBe(true);

    // Conditional write command: passage capture --input --save converts when --save is given.
    const batchRoot = project();
    const batchFile = join(temporary(), "save-batch.jsonl");
    writeFileSync(
      batchFile,
      JSON.stringify({
        source: "volume1850",
        words: "The subsidence of the floor",
      }) + "\n",
    );
    const saved = await run(
      batchRoot,
      "passage",
      "capture",
      "--input",
      batchFile,
      "--save",
      "--actor",
      "person:Fixture",
      json,
    );
    expect(saved.code, saved.out + saved.err).toBe(0);
    expect(saved.err).toContain(
      "Converted this project to Stemma's new storage format",
    );
    expect(isConverted(batchRoot)).toBe(true);

    // Explicitly check the non-converting write-lock set matches the design doc.
    expect([...NO_AUTO_CONVERT].sort()).toEqual([
      "build camera-ready",
      "build draft",
      "build report",
      "build reviewer",
      "catalog discard-pending",
      "fmt",
      "ledger sheet",
      "migrate",
    ]);
  });

  test("a failing project-writing command converts nothing (validates the target first)", async () => {
    const root = project();
    const edit = patchFile({ set: { x: { exemplar: "Missing record edit" } } });
    const badEdit = await run(
      root,
      "record",
      "edit",
      "cit-doesnotexist0",
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(badEdit.code).toBe(5);
    expect(badEdit.err).toBe("");
    expect(isLegacy(root)).toBe(true);
    expect(git(root, "status", "--porcelain")).toBe("");

    const badRetire = await run(
      root,
      "retire",
      "cit-doesnotexist0",
      "--reason",
      "Retired in test",
      "--actor",
      "person:Fixture",
      json,
    );
    expect(badRetire.code).toBe(5);
    expect(badRetire.err).toBe("");
    expect(isLegacy(root)).toBe(true);
    expect(git(root, "status", "--porcelain")).toBe("");

    const pageMap = patchFile({ pages: [{ index: 1, label: "i" }] });
    const badLabel = await run(
      root,
      "source",
      "label",
      "txt-doesnotexist0",
      "--page-map",
      pageMap,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(badLabel.code).toBe(5);
    expect(badLabel.err).toBe("");
    expect(isLegacy(root)).toBe(true);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test("retiring a source text on a legacy project re-plans against the converted manifest and keeps text.md intact", async () => {
    const root = project();
    const retired = await run(
      root,
      "retire",
      "txt-volumetext01",
      "--reason",
      "Invented duplicate",
      "--actor",
      "person:Fixture",
      json,
    );
    expect(retired.code, retired.out + retired.err).toBe(0);
    // Conversion runs once and prints one notice, then retire re-plans against the converted manifest.
    expect(
      retired.err.match(
        /Converted this project to Stemma's new storage format/g,
      ),
    ).toHaveLength(1);
    expect(isConverted(root)).toBe(true);

    const manifest = readFileSync(
      join(root, "sources/volume1850/source.md"),
      "utf8",
    );
    expect(manifest).toContain('"file": "text.md"');
    expect(manifest).not.toContain("pages/p");
    expect(manifest).toContain('"retired"');

    const checked = await run(root, "check", "--all", json);
    expect(checked.out).not.toContain("does not belong there");
    const corpus = loadCorpus(readProject(root));
    expect(corpus.catalog?.problems).toEqual([]);
    expect(corpus.texts.get("txt-volumetext01")?.usable).toBe(true);
  });

  test("conversion raises stemma.json format to 1 so Stemma 0.0.29 exits version_unsupported while 0.0.30+ reads 0 and 1", async () => {
    // 1. Legacy project starts at format 0 and is readable.
    const root = project();
    expect(
      JSON.parse(readFileSync(join(root, "stemma.json"), "utf8")).format,
    ).toBe(0);

    // 2. Auto-conversion raises stemma.json format to 1 (Stemma 0.0.29 rejects format > 0 with version_unsupported).
    const edit = patchFile({ set: { x: { exemplar: "Format 1 check" } } });
    const edited = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(edited.code, edited.out + edited.err).toBe(0);
    const settings = JSON.parse(
      readFileSync(join(root, "stemma.json"), "utf8"),
    ) as { format: number; schema: string };
    expect(settings.format).toBe(1);
    expect(settings.schema).toBe("stemma.project/0");
    expect((await run(root, "record", "show", SMALL_CITATION, json)).code).toBe(
      0,
    );

    const explicitRoot = project();
    const listed = await run(explicitRoot, "migrate", "--list", json);
    expect(listed.code, listed.out + listed.err).toBe(0);
    const plan = JSON.parse(listed.out) as { digest: string };
    const applied = await run(
      explicitRoot,
      "migrate",
      "--apply",
      plan.digest,
      json,
    );
    expect(applied.code, applied.out + applied.err).toBe(0);
    expect(
      JSON.parse(readFileSync(join(explicitRoot, "stemma.json"), "utf8"))
        .format,
    ).toBe(1);

    // 4. Higher formats (>= 2) are rejected as version_unsupported without changing files.
    const future = project();
    const raw = JSON.parse(
      readFileSync(join(future, "stemma.json"), "utf8"),
    ) as Record<string, unknown>;
    writeFileSync(
      join(future, "stemma.json"),
      JSON.stringify({ ...raw, format: 2 }, null, 2) + "\n",
    );
    const unsupported = await run(
      future,
      "record",
      "show",
      SMALL_CITATION,
      json,
    );
    expect(unsupported.code).toBe(3);
    expect(unsupported.out).toContain("version_unsupported");
  });

  test.skipIf(WINDOWS)(
    "the served explorer (`browse`) never converts a clean legacy checkout",
    async () => {
      const root = project();
      const one = await Browsing.start(root);
      try {
        const boot = await one.call("/api/boot");
        expect(boot.status).toBe(200);
        expect(isLegacy(root)).toBe(true);
      } finally {
        await one.stop();
      }
      expect(git(root, "status", "--porcelain")).toBe("");
      expect(isLegacy(root)).toBe(true);
    },
  );

  test.skipIf(WINDOWS)(
    "MCP tools (`status`, `search`, `source_view`) never convert a clean legacy checkout",
    async () => {
      const root = project();
      const { host } = await startMcp(root);
      await host.initialize();
      const st = await host.call("status");
      expect(st.isError).toBe(false);
      const found = await host.call("search", { text: "shore" });
      expect(found.isError).toBe(false);
      const view = await host.call("source_view", { record: SMALL_CITATION });
      expect(view.isError).toBe(false);
      await host.call("stop");
      expect(git(root, "status", "--porcelain")).toBe("");
      expect(isLegacy(root)).toBe(true);
    },
  );

  test.skipIf(WINDOWS || process.getuid?.() === 0)(
    "a checkout that is not writable allows reads and refuses writes cleanly without converting",
    async () => {
      const root = project();
      const working = join(root, ".stemma");
      mkdirSync(working, { mode: 0o555 });
      try {
        const shown = await run(root, "record", "show", SMALL_CITATION);
        expect(shown.code, shown.out + shown.err).toBe(0);
        expect(isLegacy(root)).toBe(true);

        const edit = patchFile({ set: { x: { exemplar: "Read-only edit" } } });
        const refused = await run(
          root,
          "record",
          "edit",
          SMALL_CITATION,
          "--input",
          edit,
          "--actor",
          "person:Fixture",
          json,
        );
        expect(refused.code).toBe(5);
        expect(refused.out).toContain("migration_storage");
        expect(refused.out).toContain("Make the folder writable");
        expect(isLegacy(root)).toBe(true);
        expect(git(root, "status", "--porcelain")).toBe("");
      } finally {
        chmodSync(working, 0o755);
      }
    },
  );

  test.skipIf(WINDOWS || process.getuid?.() === 0)(
    "a partly writable checkout refuses conversion before the first write and stays readable",
    async () => {
      const root = project();
      const locked = [
        join(root, "records/citations"),
        join(root, "records/passages"),
        join(root, "records/sources"),
      ];
      const listed = await run(root, "migrate", "--list", json);
      expect(listed.code, listed.out + listed.err).toBe(0);
      const plan = JSON.parse(listed.out) as { digest: string };

      for (const dir of locked) chmodSync(dir, 0o555);
      try {
        const applied = await run(
          root,
          "migrate",
          "--apply",
          plan.digest,
          json,
        );
        expect(applied.code).toBe(5);
        expect(applied.out).toContain("migration_storage");
        expect(isLegacy(root)).toBe(true);
        expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);

        const edit = patchFile({
          set: { x: { exemplar: "Partly read-only edit" } },
        });
        const refused = await run(
          root,
          "record",
          "edit",
          SMALL_CITATION,
          "--input",
          edit,
          "--actor",
          "person:Fixture",
          json,
        );
        expect(refused.code).not.toBe(0);
        expect(refused.err).toContain("not writable");
        expect(isLegacy(root)).toBe(true);
        expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);
        expect(git(root, "status", "--porcelain")).toBe("");

        const shown = await run(root, "record", "show", SMALL_CITATION, json);
        expect(shown.code, shown.out + shown.err).toBe(0);
      } finally {
        for (const dir of locked) chmodSync(dir, 0o755);
      }

      const edit = patchFile({ set: { x: { exemplar: "Writable again" } } });
      const recovered = await run(
        root,
        "record",
        "edit",
        SMALL_CITATION,
        "--input",
        edit,
        "--actor",
        "person:Fixture",
        json,
      );
      expect(recovered.code, recovered.out + recovered.err).toBe(0);
      expect(isConverted(root)).toBe(true);
      expect(
        loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
      ).toEqual({ exemplar: "Writable again" });
    },
  );

  test.skipIf(WINDOWS || process.getuid?.() === 0)(
    "one unwritable legacy folder refuses automatic conversion once and lets unrelated writes succeed",
    async () => {
      const root = project();
      const pagesDir = join(root, "sources/volume1850/pages");
      chmodSync(pagesDir, 0o555);
      try {
        const edit1 = patchFile({
          set: { x: { exemplar: "Edit with read-only source folder 1" } },
        });
        const first = await run(
          root,
          "record",
          "edit",
          SMALL_CITATION,
          "--input",
          edit1,
          "--actor",
          "person:Fixture",
          json,
        );
        expect(first.code, first.out + first.err).toBe(0);
        expect(first.err).toContain("Automatic storage conversion did not run");
        expect(first.err).toContain("sources/volume1850/pages");
        expect(first.err).toContain("not writable");
        expect(isLegacy(root)).toBe(true);
        expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);
        expect(
          loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
        ).toEqual({ exemplar: "Edit with read-only source folder 1" });

        const edit2 = patchFile({
          set: { x: { exemplar: "Edit with read-only source folder 2" } },
        });
        const second = await run(
          root,
          "record",
          "edit",
          SMALL_CITATION,
          "--input",
          edit2,
          "--actor",
          "person:Fixture",
          json,
        );
        expect(second.code, second.out + second.err).toBe(0);
        expect(second.err).toBe("");
        expect(isLegacy(root)).toBe(true);
        expect(
          loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
        ).toEqual({ exemplar: "Edit with read-only source folder 2" });
      } finally {
        chmodSync(pagesDir, 0o755);
      }

      commit(root, "Commit edits made while source folder was read-only");
      const edit3 = patchFile({
        set: { x: { exemplar: "Edit after source folder writable" } },
      });
      const third = await run(
        root,
        "record",
        "edit",
        SMALL_CITATION,
        "--input",
        edit3,
        "--actor",
        "person:Fixture",
        json,
      );
      expect(third.code, third.out + third.err).toBe(0);
      expect(isConverted(root)).toBe(true);
      expect(
        loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
      ).toEqual({ exemplar: "Edit after source folder writable" });
    },
  );
});

describe("automatic storage conversion: Git safety checks and one-time notices", () => {
  test("uncommitted changes refuse once, leave the project usable in the old format, and convert once committed", async () => {
    const root = project();
    writeFileSync(join(root, "notes.txt"), "Uncommitted draft\n");

    const edit1 = patchFile({ set: { x: { exemplar: "Edit while dirty 1" } } });
    const first = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit1,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(first.code, first.out + first.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(first.err).toContain("Automatic storage conversion did not run");
    expect(first.err).toContain("committed, clean Git checkout");
    expect(
      loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Edit while dirty 1" });

    const edit2 = patchFile({ set: { x: { exemplar: "Edit while dirty 2" } } });
    const second = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(second.code, second.out + second.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(second.err).toBe("");

    // Once committed and clean, the next write converts cleanly.
    commit(root, "Commit draft and edits");
    const edit3 = patchFile({
      set: { x: { exemplar: "Edit after clean commit" } },
    });
    const third = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit3,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(third.code, third.out + third.err).toBe(0);
    expect(isConverted(root)).toBe(true);
    expect(third.err).toContain(
      "Converted this project to Stemma's new storage format",
    );
    expect(
      loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Edit after clean commit" });
  });

  test("a merge in progress refuses both migrate and automatic conversion even when the merge has no conflicts", async () => {
    const root = project();
    git(root, "switch", "-c", "side");
    writeFileSync(join(root, "side.txt"), "Side branch note\n");
    commit(root, "Side branch change");
    git(root, "switch", "main");
    writeFileSync(join(root, "main.txt"), "Main branch note\n");
    commit(root, "Main branch change");
    // Start a merge without committing so MERGE_HEAD is present.
    git(root, "merge", "--no-commit", "--no-ff", "side");

    const listed = await run(root, "migrate", "--list", json);
    expect(listed.code).toBe(5);
    expect(listed.out).toContain("Git merge is in progress");

    const edit = patchFile({ set: { x: { exemplar: "During merge" } } });
    const edited = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(edited.code, edited.out + edited.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(edited.err).toContain("Git merge is in progress");

    const edit2 = patchFile({ set: { x: { exemplar: "Still during merge" } } });
    const second = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(second.code, second.out + second.err).toBe(0);
    expect(second.err).toBe("");

    // After aborting the merge and cleaning up, the next write converts.
    git(root, "merge", "--abort");
    git(root, "checkout", "--", ".");
    const edit3 = patchFile({ set: { x: { exemplar: "After merge abort" } } });
    const third = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit3,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(third.code, third.out + third.err).toBe(0);
    expect(isConverted(root)).toBe(true);
  });

  test("a rebase in progress with a clean working tree refuses both migrate and automatic conversion", async () => {
    const root = project();
    writeFileSync(join(root, "a.txt"), "First\n");
    commit(root, "Add a.txt");
    writeFileSync(join(root, "b.txt"), "Second\n");
    commit(root, "Add b.txt");

    // Pause an interactive rebase at `edit` on the first commit: working tree is clean, HEAD is detached, rebase-merge exists.
    // Git runs the editor string through its own shell, where a Windows path's backslashes are escapes, so hand it a quoted, forward-slashed path.
    const seq = join(temporary(), "seq.sh");
    writeFileSync(
      seq,
      '#!/bin/sh\nsed \'1s/^pick /edit /\' "$1" > "$1.tmp" && mv "$1.tmp" "$1"\n',
      { mode: 0o755 },
    );
    const rebased = Bun.spawnSync(
      [
        "git",
        "-C",
        root,
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "rebase",
        "-i",
        "HEAD~2",
      ],
      { env: { ...process.env, GIT_SEQUENCE_EDITOR: `"${slashed(seq)}"` } },
    );
    expect(rebased.exitCode, rebased.stderr.toString()).toBe(0);
    expect(git(root, "status", "--porcelain")).toBe("");

    const listed = await run(root, "migrate", "--list", json);
    expect(listed.code).toBe(5);
    expect(listed.out).toContain("Git rebase is in progress");

    const edit = patchFile({ set: { x: { exemplar: "During rebase" } } });
    const edited = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(edited.code, edited.out + edited.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(edited.err).toContain("Git rebase is in progress");

    git(root, "checkout", "--", ".");
    git(root, "rebase", "--abort");
    const edit2 = patchFile({ set: { x: { exemplar: "After rebase abort" } } });
    const after = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(after.code, after.out + after.err).toBe(0);
    expect(isConverted(root)).toBe(true);
  });

  test("sparse checkout hiding inputs or outputs refuses once, leaves old format usable, and converts once disabled", async () => {
    // 1. Sparse checkout hiding an input file (sources/).
    const hiddenRoot = project();
    git(hiddenRoot, "sparse-checkout", "set", "--cone", "records");
    const editHidden = patchFile({
      set: { x: { exemplar: "Under sparse input hide" } },
    });
    const refusedHidden = await run(
      hiddenRoot,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      editHidden,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(refusedHidden.code, refusedHidden.out + refusedHidden.err).toBe(0);
    expect(isLegacy(hiddenRoot)).toBe(true);
    expect(refusedHidden.err).toContain("hides files needed for migration");
    expect(refusedHidden.err).toContain("git sparse-checkout disable");

    // 2. Sparse checkout excluding new outputs (catalog/).
    const root = project();
    git(root, "sparse-checkout", "set", "--cone", "records", "sources");

    const edit1 = patchFile({
      set: { x: { exemplar: "Under sparse checkout" } },
    });
    const first = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit1,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(first.code, first.out + first.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(first.err).toContain("git sparse-checkout disable");

    const edit2 = patchFile({ set: { x: { exemplar: "Still sparse" } } });
    const second = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(second.code, second.out + second.err).toBe(0);
    expect(second.err).toBe("");

    commit(root, "Commit sparse edits");
    git(root, "sparse-checkout", "disable");
    const edit3 = patchFile({
      set: { x: { exemplar: "After disabling sparse" } },
    });
    const third = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit3,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(third.code, third.out + third.err).toBe(0);
    expect(isConverted(root)).toBe(true);
  });

  test("Git ignore rules hiding new files refuse once, leave old format usable, and convert once cleared", async () => {
    const root = project();
    const exclude = join(root, ".git", "info", "exclude");
    mkdirSync(join(root, ".git", "info"), { recursive: true });
    writeFileSync(exclude, "catalog/\n**/text.md\n");

    const edit1 = patchFile({ set: { x: { exemplar: "Under ignore rule" } } });
    const first = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit1,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(first.code, first.out + first.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(first.err).toContain("Git ignores files migration would add");
    expect(first.err).toContain("info/exclude");

    const edit2 = patchFile({ set: { x: { exemplar: "Still ignored" } } });
    const second = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(second.code, second.out + second.err).toBe(0);
    expect(second.err).toBe("");

    commit(root, "Commit edits under ignore");
    writeFileSync(exclude, "");
    const edit3 = patchFile({
      set: { x: { exemplar: "After clearing ignore" } },
    });
    const third = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit3,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(third.code, third.out + third.err).toBe(0);
    expect(isConverted(root)).toBe(true);
  });

  test("a detached HEAD refuses both migrate and automatic conversion, and switching to a branch allows conversion", async () => {
    const root = project();
    git(root, "switch", "--detach", "HEAD");

    const listed = await run(root, "migrate", "--list", json);
    expect(listed.code).toBe(5);
    expect(listed.out).toContain("HEAD is detached");

    const edit1 = patchFile({ set: { x: { exemplar: "On detached HEAD" } } });
    const first = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit1,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(first.code, first.out + first.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(first.err).toContain("HEAD is detached");

    const edit2 = patchFile({ set: { x: { exemplar: "Still detached" } } });
    const second = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(second.code, second.out + second.err).toBe(0);
    expect(second.err).toBe("");

    git(root, "checkout", "--", ".");
    git(root, "switch", "main");
    const edit3 = patchFile({ set: { x: { exemplar: "On branch" } } });
    const third = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit3,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(third.code, third.out + third.err).toBe(0);
    expect(isConverted(root)).toBe(true);
  });

  test("diverged branches refuse automatic conversion so merging separate edits causes no catalog clash", async () => {
    const root = project();
    // Create two diverged branches editing different records in legacy format.
    git(root, "switch", "-c", "topic");
    writeFileSync(join(root, "dirty.tmp"), "hold\n");
    const topicInit = patchFile({ set: { x: { exemplar: "Topic initial" } } });
    expect(
      (
        await run(
          root,
          "record",
          "edit",
          "src-letter000001",
          "--input",
          topicInit,
          "--actor",
          "person:Fixture",
          json,
        )
      ).code,
    ).toBe(0);
    rmSync(join(root, "dirty.tmp"));
    commit(root, "Topic legacy source edit");

    git(root, "switch", "main");
    writeFileSync(join(root, "dirty.tmp"), "hold\n");
    const mainInit = patchFile({ set: { x: { exemplar: "Main initial" } } });
    expect(
      (
        await run(
          root,
          "record",
          "edit",
          "src-other0000001",
          "--input",
          mainInit,
          "--actor",
          "person:Fixture",
          json,
        )
      ).code,
    ).toBe(0);
    rmSync(join(root, "dirty.tmp"));
    commit(root, "Main legacy source edit");

    // Clean write on main refuses automatic conversion because topic has diverged legacy changes.
    const mainEdit = patchFile({ set: { x: { exemplar: "Main clean edit" } } });
    const mainRun = await run(
      root,
      "record",
      "edit",
      "src-other0000001",
      "--input",
      mainEdit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(mainRun.code, mainRun.out + mainRun.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(mainRun.err).toContain("differ from topic");
    commit(root, "Main second edit");

    // Clean write on topic also refuses automatic conversion.
    git(root, "switch", "topic");
    const topicEdit = patchFile({
      set: { x: { exemplar: "Topic clean edit" } },
    });
    const topicRun = await run(
      root,
      "record",
      "edit",
      "src-letter000001",
      "--input",
      topicEdit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(topicRun.code, topicRun.out + topicRun.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(topicRun.err).toContain("differ from main");
    commit(root, "Topic second edit");

    // Merging topic into main succeeds cleanly with no clashes and both edits intact.
    git(root, "switch", "main");
    git(root, "merge", "--no-edit", "topic");
    expect(isLegacy(root)).toBe(true);
    const corpus = loadCorpus(readProject(root));
    expect(corpus.byId.get("src-other0000001")?.data?.x).toEqual({
      exemplar: "Main clean edit",
    });
    expect(corpus.byId.get("src-letter000001")?.data?.x).toEqual({
      exemplar: "Topic clean edit",
    });
    const checked = await run(root, "check", "--all", json);
    expect(checked.out).not.toContain("record.clash");

    // Once topic is merged and removed, the next write on main converts cleanly.
    git(root, "branch", "-d", "topic");
    const afterMerge = patchFile({
      set: { x: { exemplar: "After merge convert" } },
    });
    const converted = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      afterMerge,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(converted.code, converted.out + converted.err).toBe(0);
    expect(isConverted(root)).toBe(true);
  });

  test("a shared linked worktree on an undiverged branch converts only itself, while a detached or diverged worktree refuses", async () => {
    const main = project();
    const linked = join(temporary(), "linked-branch");
    const detached = join(temporary(), "linked-detached");
    git(main, "worktree", "add", "-b", "topic", linked);
    git(main, "worktree", "add", "--detach", detached);

    // Detached linked worktree refuses and leaves both worktrees untouched.
    const dEdit = patchFile({
      set: { x: { exemplar: "Detached worktree edit" } },
    });
    const dResult = await run(
      detached,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      dEdit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(dResult.code, dResult.out + dResult.err).toBe(0);
    expect(dResult.err).toContain("HEAD is detached");
    expect(isLegacy(detached)).toBe(true);
    expect(isLegacy(main)).toBe(true);

    // Diverged linked worktree refuses automatic conversion while main has an unmerged legacy edit.
    const divergedMain = project();
    const divergedLinked = join(temporary(), "linked-diverged");
    git(divergedMain, "worktree", "add", "-b", "topic", divergedLinked);
    writeFileSync(join(divergedMain, "dirty.tmp"), "hold\n");
    const mainOnly = patchFile({
      set: { x: { exemplar: "Main worktree edit" } },
    });
    expect(
      (
        await run(
          divergedMain,
          "record",
          "edit",
          "src-other0000001",
          "--input",
          mainOnly,
          "--actor",
          "person:Fixture",
          json,
        )
      ).code,
    ).toBe(0);
    rmSync(join(divergedMain, "dirty.tmp"));
    commit(divergedMain, "Main legacy edit ahead of topic");

    const wEdit = patchFile({
      set: { x: { exemplar: "Topic worktree edit" } },
    });
    const wRefused = await run(
      divergedLinked,
      "record",
      "edit",
      "src-letter000001",
      "--input",
      wEdit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(wRefused.code, wRefused.out + wRefused.err).toBe(0);
    expect(isLegacy(divergedLinked)).toBe(true);
    expect(wRefused.err).toContain("differ from main");

    // Linked worktree on its own undiverged branch converts cleanly without touching the main worktree.
    const lEdit = patchFile({
      set: { x: { exemplar: "Linked worktree edit" } },
    });
    const lResult = await run(
      linked,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      lEdit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(lResult.code, lResult.out + lResult.err).toBe(0);
    expect(lResult.err).toContain(
      "Converted this project to Stemma's new storage format",
    );
    expect(isConverted(linked)).toBe(true);
    expect(
      loadCorpus(readProject(linked)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Linked worktree edit" });
    expect(isLegacy(main)).toBe(true);
    expect(git(main, "status", "--porcelain")).toBe("");
  });

  test("an invalid legacy record refuses automatic conversion just as migrate does and keeps the project usable", async () => {
    const root = project((dir) => {
      // Non-canonical JSON (extra trailing whitespace) is valid JSON but refused by migrate.
      const file = readProject(dir).records.find(
        (r) => r.path.endsWith(".json") && !r.path.includes(SMALL_CITATION),
      )!;
      writeFileSync(
        join(dir, file.path),
        `${readFileSync(join(dir, file.path), "utf8")}\n`,
      );
    });
    const edit = patchFile({
      set: { x: { exemplar: "Edit with non-canonical peer" } },
    });
    const first = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(first.code, first.out + first.err).toBe(0);
    expect(isLegacy(root)).toBe(true);
    expect(first.err).toContain("not in canonical form");
  });
});

describe("automatic storage conversion: concurrency, full disk, and undo", () => {
  test("two processes at once serialize cleanly under the write lock without corrupting the catalog", async () => {
    const root = project();
    const edit = patchFile({ set: { x: { exemplar: "Concurrent edit" } } });
    const add = patchFile({
      citation_key: "concurrent1850",
      type: "book",
      title: { value: "Concurrent source" },
    });
    const cli = await executable;
    const spawn = (...args: string[]) =>
      Bun.spawn(
        [
          process.execPath,
          ...ISOLATION_FLAGS,
          cli,
          ...args,
          "--project",
          root,
          json,
        ],
        {
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
        },
      );

    const p1 = spawn(
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
    );
    const p2 = spawn(
      "record",
      "add",
      "source",
      "--input",
      add,
      "--actor",
      "person:Fixture",
    );
    const [c1, c2] = await Promise.all([p1.exited, p2.exited]);
    // At least one converts and succeeds; the other either exits 3 (busy) or runs after conversion and succeeds.
    expect([0, 3]).toContain(c1);
    expect([0, 3]).toContain(c2);
    expect(c1 === 0 || c2 === 0).toBe(true);
    expect(isConverted(root)).toBe(true);
    expect(loadCorpus(readProject(root)).catalog?.problems).toEqual([]);
    expect(existsSync(join(root, ".stemma/write.lock"))).toBe(false);
  });

  test("a full disk during staging leaves legacy files untouched and cleans partial staging", async () => {
    const root = project();
    const watched = await observeCli(`
      import fs from "node:fs";
      export * from "node:fs";
      export default fs;
      export function writeFileSync(target, ...rest) {
        if (String(target).replaceAll("\\\\", "/").includes("/.stemma/staging/")) {
          throw Object.assign(new Error("test disk is full"), { code: "ENOSPC" });
        }
        return fs.writeFileSync(target, ...rest);
      }
    `);
    const edit = patchFile({
      set: { x: { exemplar: "Full disk during staging" } },
    });
    const failed = Bun.spawnSync([
      process.execPath,
      ...ISOLATION_FLAGS,
      watched,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      "--project",
      root,
      json,
    ]);
    expect(failed.exitCode).toBe(5);
    expect(failed.stdout.toString()).toContain("migration_storage");
    expect(failed.stdout.toString()).toContain("Free some space");
    expect(isLegacy(root)).toBe(true);
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);
    expect(git(root, "status", "--porcelain")).toBe("");

    const retry = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(retry.code, retry.out + retry.err).toBe(0);
    expect(isConverted(root)).toBe(true);
    expect(
      loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Full disk during staging" });
  });

  test("a full disk during publication leaves the journal recoverable on the next command", async () => {
    const root = project();
    const watched = await observeCli(`
      import fs from "node:fs";
      export * from "node:fs";
      export default fs;
      export function renameSync(from, to) {
        if (String(to).replaceAll("\\\\", "/").includes("catalog/seg-")) {
          throw Object.assign(new Error("test disk is full"), { code: "ENOSPC" });
        }
        return fs.renameSync(from, to);
      }
    `);
    const edit = patchFile({
      set: { x: { exemplar: "Full disk during publish" } },
    });
    const failed = Bun.spawnSync([
      process.execPath,
      ...ISOLATION_FLAGS,
      watched,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      "--project",
      root,
      json,
    ]);
    expect(failed.exitCode).toBe(5);
    expect(failed.stdout.toString()).toContain("migration_storage");
    expect(failed.stdout.toString()).toContain(
      "No records or source text were lost",
    );
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(true);

    // Once space is free, rerunning the command recovers the journal and completes the edit.
    const retry = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(retry.code, retry.out + retry.err).toBe(0);
    expect(isConverted(root)).toBe(true);
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);
    expect(
      loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Full disk during publish" });
  });

  test("following the printed undo advice in a subfolder leaves unrelated files untouched and keeps the project readable, writable, and paused", async () => {
    // Subfolder project inside a larger Git repository with unrelated files outside the project.
    const repo = temporary();
    const book = join(repo, "book");
    smallProject(book);
    writeFileSync(
      join(repo, ".gitignore"),
      ".stemma/\nbook/.stemma/\nbook/build/\n",
    );
    writeFileSync(join(repo, "chapter.md"), "Chapter 1 draft\n");
    writeFileSync(join(repo, "notes.md"), "Reading notes\n");
    git(repo, "init", "-b", "main");
    commit(repo, "Repo with subfolder Stemma project");

    const edit1 = patchFile({
      set: { x: { exemplar: "First auto-converted edit" } },
    });
    const converted = await run(
      book,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit1,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(converted.code, converted.out + converted.err).toBe(0);
    expect(isConverted(book)).toBe(true);
    expect(converted.err).not.toContain("git reset --hard");
    expect(converted.err).not.toContain("git clean -fd");

    // Parse the exact printed git undo commands from stderr.
    const printedCommands = converted.err
      .split("\n")
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.startsWith("git restore ") || line.startsWith("git clean "),
      );
    expect(printedCommands).toHaveLength(2);

    // Add unrelated unstaged, staged, and untracked files outside book/, plus an author file inside book/catalog/.
    writeFileSync(join(repo, "chapter.md"), "Chapter 1 revised\n");
    writeFileSync(join(repo, "notes.md"), "Reading notes staged\n");
    git(repo, "add", "--", "notes.md");
    writeFileSync(join(repo, "idea.md"), "Untracked idea\n");
    writeFileSync(join(book, "catalog", "photo.png"), "author-file");

    // Follow the exact printed undo commands from the project folder (no catalog discard-pending!).
    for (const command of printedCommands) {
      const tokens = command
        .split(/\s+/)
        .slice(1)
        .map((token) => token.replace(/^'(.*)'$/, "$1"));
      git(book, ...tokens);
    }

    // Outside files and author-owned files in catalog/ are completely untouched.
    expect(readFileSync(join(repo, "chapter.md"), "utf8")).toBe(
      "Chapter 1 revised\n",
    );
    expect(git(repo, "diff", "--cached", "--name-only")).toBe("notes.md");
    expect(readFileSync(join(repo, "idea.md"), "utf8")).toBe(
      "Untracked idea\n",
    );
    expect(readFileSync(join(book, "catalog", "photo.png"), "utf8")).toBe(
      "author-file",
    );

    // The project is back in legacy format (format: 0), readable, clean of pending_save, and immediately writable.
    expect(isLegacy(book)).toBe(true);
    expect(
      JSON.parse(readFileSync(join(book, "stemma.json"), "utf8")).format,
    ).toBe(0);
    const shown = await run(book, "record", "show", SMALL_CITATION, json);
    expect(shown.code, shown.out + shown.err).toBe(0);
    const checked = await run(book, "check", "--all", json);
    expect(checked.out).not.toContain("pending_save");
    expect(checked.out).not.toContain("layout_both");

    git(repo, "checkout", "--", "chapter.md");
    git(repo, "restore", "--staged", "--worktree", "--", "notes.md");
    rmSync(join(repo, "idea.md"));
    rmSync(join(book, "catalog", "photo.png"));
    git(repo, "switch", "-c", "retry-after-undo");

    const edit2 = patchFile({
      set: { x: { exemplar: "Edit after undo on new branch" } },
    });
    const afterUndo = await run(
      book,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(afterUndo.code, afterUndo.out + afterUndo.err).toBe(0);
    expect(isLegacy(book)).toBe(true);
    expect(afterUndo.err).toContain("previous conversion was undone");
    expect(afterUndo.err).toContain("migrate --list");

    // Repeated write stays quiet.
    const edit3 = patchFile({
      set: { x: { exemplar: "Second edit after undo" } },
    });
    const again = await run(
      book,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit3,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(again.code, again.out + again.err).toBe(0);
    expect(again.err).toBe("");

    commit(repo, "Legacy edits after undo");
    const listed = await run(book, "migrate", "--list", json);
    expect(listed.code, listed.out + listed.err).toBe(0);
    const plan = JSON.parse(listed.out) as { digest: string };
    const applied = await run(book, "migrate", "--apply", plan.digest, json);
    expect(applied.code, applied.out + applied.err).toBe(0);
    expect(isConverted(book)).toBe(true);
    commit(repo, "Explicit conversion");

    // Reverting the committed conversion also pauses automatic re-conversion.
    git(repo, "revert", "--no-edit", "HEAD");
    expect(isLegacy(book)).toBe(true);
    const edit4 = patchFile({
      set: { x: { exemplar: "Edit after git revert" } },
    });
    const afterRevert = await run(
      book,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit4,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(afterRevert.code, afterRevert.out + afterRevert.err).toBe(0);
    expect(isLegacy(book)).toBe(true);
    expect(afterRevert.err).toContain("previous conversion was undone");
  });

  test("restoring a previously unheld source lets automatic conversion convert that source once committed", async () => {
    let missing: { path: string; bytes: Uint8Array } | undefined;
    const root = project((dir) => {
      missing = { path: part.path, bytes: part.bytes! };
      rmSync(join(dir, part.path));
    });
    const edit1 = patchFile({
      set: { x: { exemplar: "Convert records first" } },
    });
    const first = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit1,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(first.code, first.out + first.err).toBe(0);
    expect(first.err).toContain("Left 1 item(s) in place");
    commit(root, "Convert records while source is damaged");

    // Restore the missing part file and commit; next write auto-converts the source too.
    writeFileSync(join(root, missing!.path), missing!.bytes);
    commit(root, "Restore source part");
    const edit2 = patchFile({
      set: { x: { exemplar: "Convert restored source" } },
    });
    const second = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit2,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(second.code, second.out + second.err).toBe(0);
    expect(second.err).toContain(
      "Converted this project to Stemma's new storage format",
    );
    expect(isConverted(root)).toBe(true);
    expect(readdirSync(join(root, "sources/volume1850"))).toContain("text.md");
  });

  test("a project outside Git stays in the old format quietly on writes while explicit migrate refuses", async () => {
    const root = smallProject();
    const listed = await run(root, "migrate", "--list", json);
    expect(listed.code).toBe(5);
    expect(listed.out).toContain("committed, clean Git checkout");

    const edit = patchFile({ set: { x: { exemplar: "Non-git edit" } } });
    const edited = await run(
      root,
      "record",
      "edit",
      SMALL_CITATION,
      "--input",
      edit,
      "--actor",
      "person:Fixture",
      json,
    );
    expect(edited.code, edited.out + edited.err).toBe(0);
    expect(edited.err).toBe("");
    expect(isLegacy(root)).toBe(true);
    expect(
      loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x,
    ).toEqual({ exemplar: "Non-git edit" });
  });
});
