// Which project the MCP tools use when the session's directory is not in one
// (US-122-AC9; CONTRACT-005 N, "The project"): a bounded search below, the only
// project found is used and named, several are listed and none is picked until
// one is named, and the command line names what is below the --project it got.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findProjectsBelow } from "@stemma/workspace";
import { CommandError, requireProject } from "../packages/cli/src/context.ts";
import { mcpTools } from "../packages/cli/src/mcp.ts";
import { temporary, WINDOWS } from "./helpers.ts";
import { endMcp, quotedData } from "./mcp-run.ts";
import { smallProject } from "./small-project.ts";

afterAll(endMcp);

const marker = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "stemma.json"), "{}");
};

/** The tools for a session started in `session`, and a call that gives the words, the data and whether it failed. */
function session(session: string) {
  const tools = mcpTools({ sessionDirectory: session, dataDirectory: join(temporary(), "data"), open: async () => false });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const got = await tools.call(name, args);
    return { error: got.isError === true, code: got.text.split(":")[0], words: got.text.split("\n")[0]!, data: quotedData(got.text) };
  };
  return { tools, call };
}

describe("the search below a directory", () => {
  test("finds projects up to three levels down in name order, and skips hidden and package folders, links, and a project's own folders", () => {
    const root = temporary();
    marker(join(root, "evidence"));
    marker(join(root, "evidence/inner"));
    marker(join(root, "books/first"));
    marker(join(root, "a/b/c"));
    marker(join(root, "a/b/c/d/e"));
    marker(join(root, "deep/one/two/three"));
    marker(join(root, ".hidden"));
    marker(join(root, "node_modules/package"));
    marker(join(root, "venv/x"));
    if (!WINDOWS) symlinkSync(join(root, "evidence"), join(root, "linked"));
    writeFileSync(join(root, "stemma.txt"), "");
    expect(findProjectsBelow(root)).toEqual({ names: ["evidence", "books/first", "a/b/c"], complete: true });
    expect(findProjectsBelow(join(root, "evidence"))).toEqual({ names: ["inner"], complete: true });
    expect(findProjectsBelow(join(root, "missing"))).toEqual({ names: [], complete: true });
  });

  test("stops at its bound on folders and says so", () => {
    const root = temporary();
    for (let i = 0; i < 5; i++) mkdirSync(join(root, `folder${i}`));
    marker(join(root, "folder3/project"));
    expect(findProjectsBelow(root, { folders: 3 })).toEqual({ names: [], complete: false });
    expect(findProjectsBelow(root, { folders: 6 })).toEqual({ names: ["folder3/project"], complete: true });
  });
});

describe("US-122-AC9: the MCP tools in a directory above the project", () => {
  test("the only project below is used, and status and search name it", async () => {
    const repository = temporary();
    const project = smallProject(join(repository, "evidence"));
    mkdirSync(join(repository, "docs"));
    const { tools, call } = session(repository);
    try {
      const status = await call("status");
      expect([status.error, status.data]).toMatchObject([false, { project, found: "below", name: "evidence", data: "not_read" }]);
      expect(status.words).toContain("only one found in the folders below");
      const search = await call("search", { text: "reef", limit: 1 });
      expect([search.error, search.data.project, search.data.project_found]).toEqual([false, "evidence", "below"]);
      expect(search.words).toContain("in a folder below the session's directory");
      // The name of the only project may be given too.
      expect((await call("status", { project: "evidence" })).data).toMatchObject({ project, found: "named" });
    } finally {
      await tools.close();
    }
  }, 60_000);

  test("several are listed and none is picked until one is named; a name not listed, or a path, is refused", async () => {
    const repository = temporary();
    marker(join(repository, "evidence"));
    marker(join(repository, "books/first"));
    const { tools, call } = session(repository);
    try {
      const status = await call("status");
      expect([status.error, status.data]).toEqual([false, { stemma: expect.any(String), project: null, projects: ["evidence", "books/first"], search_complete: true }]);
      expect(status.words).toContain("Ask the author which project is meant");
      for (const [name, args] of [["search", { text: "reef" }], ["source_view", { record: "cit-1" }], ["open", {}]] as const) {
        const got = await call(name, args);
        expect([name, got.error, got.code, got.data]).toEqual([name, true, "several_projects", { projects: ["evidence", "books/first"], search_complete: true }]);
      }
      expect((await call("status", { project: "books/first" })).data).toMatchObject({ project: join(repository, "books", "first"), found: "named", name: "books/first" });
      const unknown = await call("search", { text: "reef", project: "books" });
      expect([unknown.code, unknown.data.projects]).toEqual(["unknown_project", ["evidence", "books/first"]]);
      for (const project of ["/", repository, "../evidence", "./evidence", "evidence/", "books//first", "books\\first", "C:evidence", "", 3, ["evidence"], "x".repeat(257)]) {
        expect([project, (await call("status", { project })).code]).toEqual([project, "bad_arguments"]);
      }
      // stop takes the name too, and stops whatever runs.
      expect((await call("stop", { project: "evidence" })).error).toBe(false);
    } finally {
      await tools.close();
    }
  });

  test("a session in a project uses it as before, and takes no name", async () => {
    const project = temporary();
    marker(project);
    marker(join(project, "chapters/other"));
    const { tools, call } = session(join(project, "chapters"));
    try {
      expect((await call("status")).data).toMatchObject({ project, found: "here_or_above" });
      const named = await call("status", { project: "other" });
      expect([named.error, named.code, named.data]).toEqual([true, "unknown_project", { project }]);
    } finally {
      await tools.close();
    }
  });

  test("with no project there, above or below, every tool says so", async () => {
    const { tools, call } = session(temporary());
    try {
      expect((await call("status")).words).toContain("in the folders up to 3 levels below it");
      expect((await call("search", { text: "reef" })).code).toBe("no_project");
    } finally {
      await tools.close();
    }
  });
});

describe("the command line's --project", () => {
  test("a directory above projects names them and picks none; a project or an empty directory is as before", () => {
    const repository = temporary();
    marker(join(repository, "evidence"));
    let error: unknown;
    try {
      requireProject({ project: repository, format: "text" });
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(CommandError);
    expect(error).toMatchObject({ exit: 3, code: "no_project", paths: ["evidence"], message: expect.stringContaining("this folder below it holds a project: evidence") });
    expect(requireProject({ project: join(repository, "evidence"), format: "text" })).toBe(join(repository, "evidence"));
    const empty = temporary();
    expect(requireProject({ project: empty, format: "text" })).toBe(empty);
  });
});
