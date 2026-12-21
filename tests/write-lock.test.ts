// The project's write lock (Data Design, Consistency; CONTRACT-002 A): every
// command that writes holds it from its first read, and a conversion is one
// staged write. All records are invented.
import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "@stemma/records";
import { createLock, holdWriteLock, initProject, ProjectBusy, StoreBusy, type LockStep, withEntryLock, withWriteLock, writeProjectFile, writeSourceDirectory, writeStaged } from "@stemma/workspace";
import { GROUPS } from "../packages/cli/src/main.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";

let cli = "";
beforeAll(async () => {
  cli = await builtCli();
});

const argv = (root: string, args: string[]) => [process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root];
const command = (root: string, ...args: string[]) => {
  const done = Bun.spawnSync(argv(root, args), { stdin: "ignore" });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
};

const project = (): string => {
  const root = join(temporary(), "reef");
  mkdirSync(root);
  initProject(root);
  return root;
};
const lockPath = (root: string) => join(root, ".stemma/write.lock");
/** As another command that is still running would leave it: this test's own process. */
const lockedByAnother = (root: string) => {
  mkdirSync(join(root, ".stemma"), { recursive: true });
  writeFileSync(lockPath(root), `${process.pid}\n`);
};
/** Every file of the project, hidden ones left out. */
const files = (root: string, directory = ""): string[] => readdirSync(join(root, directory), { withFileTypes: true })
  .filter((e) => !e.name.startsWith("."))
  .flatMap((e) => (e.isDirectory() ? files(root, join(directory, e.name)) : [`${join(directory, e.name)}\n${readFileSync(join(root, directory, e.name), "utf8")}`]))
  .sort();

/** The commands that write the project. `init` takes the lock itself, as there is no project before it. */
const WRITERS = [
  "annotate", "build camera-ready", "build draft", "build report", "catalog discard-pending", "fmt", "import", "ingest", "key rename", "migrate", "passage capture", "passage link","record add", "record edit", "resolve", "retire",
  "review add", "reviewed", "build reviewer", "review import","rounds choose", "source admit", "source capture", "source compare", "source convert", "source enrich", "source label", "source locate", "source refetch",
  "source reject", "source seal", "source tag", "source title", "source verify", "support record", "takeover", "setup", "log add", "ruling record", "voice record",
  "research record", "research admit", "research reject", "research corpus",
  "plan record", "activity record", "suggestion record", "report record", "restricted mark", "audit record", "ledger sheet", "specialist import",
];

describe("every command that writes takes the lock first", () => {
  const commands = Object.assign({}, ...GROUPS.map((g) => g.commands)) as (typeof GROUPS)[number]["commands"];

  test("these commands declare that they write", () => {
    // A command added later that writes records or source files without saying so fails where it writes.
    expect(WRITERS.filter((name) => !commands[name]?.writes)).toEqual([]);
  });

  test("CONTRACT-002 names exactly these as holding it, and `init`", () => {
    const contract = readFileSync(join(ROOT, "docs/stemma/02-design/contracts/CONTRACT-002-checks-and-command-line.md"), "utf8");
    const listed = /These do:([\s\S]*?)without `--check`\./.exec(contract)![1]!;
    const named = [...`${listed}`.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.replace(/\s+/g, " "));
    expect(contract).toContain("The three catalog maintenance commands\nalso take the project lock when implemented.");
    expect(named.sort()).toEqual(["init", ...WRITERS.filter((name) => !name.startsWith("catalog ") && name !== "migrate")].sort());
    expect(Object.keys(commands).filter((name) => commands[name]!.writes).sort()).toEqual([...WRITERS].sort());
  });

  /** What each command that reads --input before it takes the lock needs, to get as far as asking for it. */
  const afterInput = (input: string): Record<string, string[]> => ({
    "record add": ["claim", "--input", input],
    "record edit": ["clm-aaaaaaaaaaaa", "--input", input, "--actor", "person:A"],
    "support record": ["--input", input],
    "setup": ["--input", input, "--actor", "person:A"],
    "voice record": ["--input", input, "--actor", "person:A"],
    "plan record": ["--input", input, "--actor", "person:A"],
    "activity record": ["--input", input],
    "audit record": ["--input", input, "--actor", "model:m"],
    "suggestion record": ["--input", input, "--actor", "model:m"],
    "log add": ["--record", "gvr-aaaaaaaaaaaa", "--input", input, "--actor", "person:A"],
    "ruling record": ["--input", input, "--actor", "person:A"],
    "research record": ["--input", input, "--actor", "person:A"],
    "report record": ["--input", input, "--actor", "person:A"],
  });
  /** The options that make a command write, for one that writes only with them. */
  const toWrite: Record<string, string[]> = { "research corpus": ["--save"], migrate: ["--apply", "0".repeat(64)] };

  test("a command waiting for its input holds no lock", async () => {
    const root = project();
    const waiting = Object.entries(afterInput("-")).map(([name, args]) =>
      Bun.spawn(argv(root, [...name.split(" "), ...args, "--format", "json"]), { stdin: "pipe", stdout: "pipe", stderr: "ignore" }));
    // Long enough for each to have started and to be reading.
    await Bun.sleep(750);
    expect(existsSync(lockPath(root))).toBe(false);
    expect(command(root, "fmt").code).toBe(0);
    // Once the input ends, each asks for the lock, which another command holds by then.
    lockedByAnother(root);
    for (const child of waiting) child.stdin.end();
    for (const child of waiting) {
      const out = await new Response(child.stdout).text();
      expect([await child.exited, (JSON.parse(out) as { error?: { code?: string } }).error?.code]).toEqual([3, "busy"]);
    }
  });

  test("while another command holds it, each is refused as busy and writes nothing", async () => {
    const root = project();
    const input = join(temporary(), "input.json");
    writeFileSync(input, "{}\n");
    lockedByAnother(root);
    const before = files(root);
    // No arguments: the lock is asked for before anything about the request is looked at, except by those that first read --input.
    const codes = await Promise.all(WRITERS.map(async (name) => {
      const child = Bun.spawn(argv(root, [...name.split(" "), ...(afterInput(input)[name] ?? toWrite[name] ?? []), "--format", "json"]), { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const out = await new Response(child.stdout).text();
      return [name, await child.exited, (JSON.parse(out) as { error?: { code?: string } }).error?.code];
    }));
    expect(codes).toEqual(WRITERS.map((name) => [name, 3, "busy"]));
    expect(files(root)).toEqual(before);
    expect(readFileSync(lockPath(root), "utf8")).toBe(`${process.pid}\n`);
  });

  test("commands that only read still run, and so does `check`", () => {
    const root = project();
    lockedByAnother(root);
    for (const args of [["source", "list"], ["validate"], ["review", "list"], ["unreviewed", "list"], ["annotate", "list"]]) {
      expect([args, command(root, ...args).code]).toEqual([args, 0]);
    }
    expect([0, 1]).toContain(command(root, "check").code);
    expect(command(root, "build", "report", "--check").err).toContain("report.json does not exist");
  });

  test("a command gives the lock back, also when its request is refused", () => {
    const root = project();
    expect(command(root, "record", "add", "nothing").code).toBe(2);
    expect(command(root, "key", "rename", "nobody", "somebody", "--actor", "person:A").code).toBe(5);
    expect(existsSync(lockPath(root))).toBe(false);
  });

  test("where there is no project, nothing is made", () => {
    const empty = temporary();
    expect(command(empty, "fmt").code).toBe(3);
    expect(readdirSync(empty)).toEqual([]);
  });

  test("`record add` and `key rename` at once cannot both give a source the same key", async () => {
    const root = project();
    const source = (key: string) => canonical({ citation_key: key, type: "book", intake: "raw", admission: "candidate", title: { value: "An invented book" } });
    const input = (name: string, text: string) => {
      const path = join(root, ".stemma", name);
      mkdirSync(join(root, ".stemma"), { recursive: true });
      writeFileSync(path, text);
      return path;
    };
    const first = command(root, "record", "add", "source", "--input", input("first.json", source("brel")), "--actor", "person:A", "--format", "json");
    const held = (JSON.parse(first.out) as { added: { id: string } }).added.id;
    const run = (...args: string[]) => Bun.spawn(argv(root, args), { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited;
    const [added, renamed] = await Promise.all([
      run("record", "add", "source", "--input", input("second.json", source("shared")), "--actor", "person:A"),
      run("key", "rename", held, "shared", "--actor", "person:A"),
    ]);
    // The one that comes second is refused as busy (3) or sees the other's key: the
    // rename then refuses it (5), and `record add` writes and reports it (1).
    expect([first.code, [0, 3, 5].includes(renamed), [0, 1, 3].includes(added)]).toEqual([0, true, true]);
    // Both exiting 0 would be two sources holding one key with neither command having seen it.
    expect(added === 0 && renamed === 0).toBe(false);
    expect(existsSync(lockPath(root))).toBe(false);
  });
});

describe("the lock", () => {
  test("is held until asynchronous work ends, may be taken again inside it, and is given back after a failure", async () => {
    const root = project();
    let during = false;
    await holdWriteLock(root, async () => {
      withWriteLock(realpathSync.native(root), () => {});
      await Bun.sleep(1);
      during = existsSync(lockPath(root));
    });
    expect([during, existsSync(lockPath(root))]).toEqual([true, false]);
    await expect(holdWriteLock(root, async () => { throw new Error("failed"); })).rejects.toThrow("failed");
    expect(existsSync(lockPath(root))).toBe(false);
  });

  test("another process's lock is not taken again", () => {
    const root = project();
    lockedByAnother(root);
    expect(() => withWriteLock(root, () => {})).toThrow(ProjectBusy);
    expect(existsSync(lockPath(root))).toBe(true);
  });

  test("records and source files cannot be written without it; generated files can", () => {
    const root = project();
    for (const path of ["records/claims/clm-aaaaaaaa.json", "sources/adair/source.md", "manuscript/one.md", "stemma.json", "rules.md"]) {
      const before = existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined;
      expect(() => writeProjectFile(root, path, "x")).toThrow("without the project's write lock");
      expect(existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined).toBe(before);
    }
    expect(() => writeStaged(root, [{ path: "manuscript/one.md", text: "x" }], new Map())).toThrow("without the project's write lock");
    writeProjectFile(root, ".stemma/reports/check.json", "{}\n");
  });
});

describe("taking over the lock of a command that has ended", () => {
  const ended = (): string => {
    const child = Bun.spawnSync([process.execPath, "-e", ""]);
    return `${child.pid}\n`;
  };
  const mine = `${process.pid}\n`;
  const takes = (path: string, reached?: (step: LockStep) => void): boolean => {
    try {
      createLock(path, reached);
      return true;
    } catch (error) {
      if (!(error instanceof ProjectBusy)) throw error;
      return false;
    }
  };

  // The one that arrives runs in this process, so a lock it makes names a running one.
  test.each<LockStep>(["guarded", "stale", "removed", "taken"])("a third command arriving at `%s` leaves one holder", (step) => {
    const path = join(temporary(), "write.lock");
    writeFileSync(path, ended());
    let third: boolean | undefined;
    const second = takes(path, (at) => {
      if (at === step) third = takes(path);
    });
    expect(third).toBeDefined();
    expect([second, third].filter(Boolean)).toHaveLength(1);
    expect(readFileSync(path, "utf8")).toBe(mine);
    expect(existsSync(`${path}.reclaim`)).toBe(false);
  });

  test("a holder that gives its lock back and ends while it is being checked leaves one holder", () => {
    const path = join(temporary(), "write.lock");
    const stale = ended();
    writeFileSync(path, stale);
    let third: boolean | undefined;
    const kill = process.kill.bind(process);
    // Between the read of the holder and the answer that it has ended: it releases, and a third command arrives.
    const spy = spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid === Number(stale) && third === undefined && existsSync(`${path}.reclaim`)) {
        rmSync(path);
        third = takes(path);
      }
      return kill(pid, signal);
    });
    try {
      const second = takes(path);
      expect(third).toBeDefined();
      expect([second, third].filter(Boolean)).toHaveLength(1);
      expect(readFileSync(path, "utf8")).toBe(mine);
    } finally {
      spy.mockRestore();
    }
  });

  test("an incomplete record is not taken over", () => {
    const path = join(temporary(), "write.lock");
    for (const record of ["", ended().trim(), "1x\n"]) {
      writeFileSync(path, record);
      expect([record, takes(path), readFileSync(path, "utf8")]).toEqual([record, false, record]);
    }
  });

  test("a guard left behind is not taken over, and the refusal names it, with a lock or without", () => {
    const root = project();
    const stale = ended();
    mkdirSync(join(root, ".stemma"), { recursive: true });
    writeFileSync(lockPath(root), stale);
    writeFileSync(`${lockPath(root)}.reclaim`, stale);
    const refused = command(root, "fmt", "--format", "json");
    expect([refused.code, refused.out.includes("delete .stemma/write.lock.reclaim.")]).toEqual([3, true]);
    expect([readFileSync(lockPath(root), "utf8"), readFileSync(`${lockPath(root)}.reclaim`, "utf8")]).toEqual([stale, stale]);
    rmSync(lockPath(root));
    expect(command(root, "fmt", "--format", "json").out).toContain("delete .stemma/write.lock.reclaim.");
    expect(existsSync(lockPath(root))).toBe(false);
    writeFileSync(lockPath(root), stale);
    rmSync(`${lockPath(root)}.reclaim`);
    expect(command(root, "fmt").code).toBe(0);
    expect(existsSync(lockPath(root))).toBe(false);
  });

  test("giving a lock back leaves one that names another process", () => {
    const root = project();
    const other = `${process.ppid}\n`;
    withWriteLock(root, () => writeFileSync(lockPath(root), other));
    expect(readFileSync(lockPath(root), "utf8")).toBe(other);
  });

  test("an entry of the restricted store is given back only by its holder, and names a guard left behind", () => {
    const store = temporary();
    const id = "loc-aaaaaaaa";
    const path = join(store, `${id}.lock`);
    withEntryLock(store, id, () => {});
    expect(existsSync(path)).toBe(false);
    const other = `${process.ppid}\n`;
    withEntryLock(store, id, () => writeFileSync(path, other));
    expect(readFileSync(path, "utf8")).toBe(other);
    writeFileSync(path, ended());
    writeFileSync(`${path}.reclaim`, ended());
    expect(() => withEntryLock(store, id, () => {})).toThrow(new StoreBusy(`${path}.reclaim`));
  });
});

describe("a conversion is one staged write", () => {
  const RECORD = "records/sources/src-aaaaaaaa.json";
  const PARTS = ["sources/adair/pages/p0001.md", "sources/adair/sections/s0002.md", "sources/adair/source.md"];
  const parts = () => PARTS.map((path) => ({ path, text: `${path}\n` }));

  test("writes the new records and every file of the source directory", () => {
    const root = project();
    withWriteLock(root, () => writeSourceDirectory(root, "sources/adair", parts(), [{ path: RECORD, text: "{}\n" }]));
    for (const path of [RECORD, ...PARTS]) expect(existsSync(join(root, path))).toBe(true);
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);
    expect(() => withWriteLock(root, () => writeSourceDirectory(root, "sources/adair", parts()))).toThrow("already exists");
  });

  test("writes nothing, the record included, when one file cannot be written", () => {
    const root = project();
    for (const bad of ["sources/adair/notes.md", "sources/adair/pages/../source.md", "rules.md"]) {
      expect(() => withWriteLock(root, () => writeSourceDirectory(root, "sources/adair", [...parts(), { path: bad, text: "x" }], [{ path: RECORD, text: "{}\n" }]))).toThrow();
    }
    expect([existsSync(join(root, RECORD)), existsSync(join(root, "sources/adair"))]).toEqual([false, false]);
  });

  test("interrupted after its journal was saved, it is finished by the next command", () => {
    const root = project();
    const all = [RECORD, ...PARTS];
    // One file already in place, the rest still staged.
    mkdirSync(join(root, "records/sources"), { recursive: true });
    writeFileSync(join(root, RECORD), "{}\n");
    for (const path of PARTS) {
      const staged = join(root, ".stemma/staging/abcdefgh", path);
      mkdirSync(join(staged, ".."), { recursive: true });
      writeFileSync(staged, `${path}\n`);
    }
    writeFileSync(join(root, ".stemma/journal.json"), JSON.stringify({ token: "abcdefgh", files: all }));
    command(root, "source", "list");
    expect(PARTS.map((path) => existsSync(join(root, path)) && readFileSync(join(root, path), "utf8"))).toEqual(PARTS.map((path) => `${path}\n`));
    expect([existsSync(join(root, ".stemma/journal.json")), existsSync(join(root, ".stemma/staging"))]).toEqual([false, false]);
  });

  test("`source convert` goes through it", () => {
    const root = project();
    const original = join(temporary(), "reef.md");
    writeFileSync(original, "# An invented reef\n\nThe reef grows slowly.\n");
    const done = command(root, "source", "convert", original, "--acquired-at", "2026-01-05T09:00:00Z", "--actor", "person:A", "--format", "json");
    expect(done.err).toBe("");
    const { directory } = JSON.parse(done.out) as { directory: string };
    expect(existsSync(join(root, directory, "source.md"))).toBe(true);
    expect([existsSync(join(root, ".stemma/journal.json")), existsSync(lockPath(root))]).toEqual([false, false]);
  });
});
