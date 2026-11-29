// The bounds on the previews the local server typesets (CONTRACT-005 M,
// "Preview"), with a stand-in worker that starts a process of its own as the real
// one starts Typst; and the real worker where no Typst is installed. All text is
// invented.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { dirname, join } from "node:path";
import type { PagesAnswer } from "@stemma/core";
import { dataIdentity } from "@stemma/graph";
import { sha256 } from "@stemma/records";
import { createPreviewer, type Previewer, PREVIEW_LIMITS } from "@stemma/server";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { ROOT, temporary } from "./helpers.ts";
import { typesetCorpus, typesetFiles } from "./typeset-fixture.ts";

const PDF = "%PDF-1.7 an invented preview";

/** What the stand-in does is named in the data identity it is asked for; it notes each start in `log`. */
const standIn = (log: string): string[] => {
  const path = join(temporary(), "worker.ts");
  writeFileSync(path, `
    import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    process.once("message", (work) => {
      const typesetter = Bun.spawn(["sleep", "60"]);
      appendFileSync(${JSON.stringify(log)}, JSON.stringify({ identity: work.identity, pid: process.pid, typesetter: typesetter.pid, directory: work.directory }) + "\\n");
      if (work.identity.startsWith("hang")) return;
      if (work.identity.startsWith("dies")) return process.exit(3);
      typesetter.kill();
      if (work.identity.startsWith("none")) return process.send({ unavailable: { reason: "typst_not_installed", why: "None." } });
      mkdirSync(work.directory);
      writeFileSync(join(work.directory, "linked.pdf"), ${JSON.stringify(PDF)});
      process.send({ made: { parity: { state: "cannot_tell", reasons: [] }, problems: [], pages: {
        linked_pdf: { file: "linked.pdf", sha256: ${JSON.stringify(sha256(PDF))} }, pages: [{ width: 1, height: 1 }],
        comparison: { state: "same_lines", pages_differing: [] }, typst: "0.15.1", loci: [] } } });
    });
  `);
  return [process.execPath, ...ISOLATION_FLAGS, path];
};

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until<T>(what: () => T | undefined | false, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = what();
    if (found) return found;
    if (Date.now() > end) throw new Error("waited in vain");
    await Bun.sleep(25);
  }
}
const answer = (previewer: Previewer, identity: string): Promise<Exclude<PagesAnswer, { state: "compiling" }>> => until(() => {
  const made = previewer.pages(identity);
  return made.state === "compiling" ? undefined : made;
});

function stand(limits: Partial<typeof PREVIEW_LIMITS> = {}) {
  const log = join(temporary(), "log");
  writeFileSync(log, "");
  const scratch = temporary();
  const previewer = createPreviewer(standIn(log), { root: temporary(), data: undefined }, limits, () => scratch);
  const starts = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { identity: string; pid: number; typesetter: number; directory: string });
  return { previewer, starts, scratch };
}

describe.skipIf(platform() === "win32")("when a preview is typeset", () => {
  test("once for one snapshot, however often it is asked for; its PDF comes only for that snapshot and digest, and nothing is left behind", async () => {
    const { previewer, starts, scratch } = stand();
    expect(previewer.pages("made-1")).toMatchObject({ state: "compiling" });
    for (let n = 0; n < 20; n++) previewer.pages("made-1");
    expect(await answer(previewer, "made-1")).toMatchObject({ state: "ready", kind: "preview", pdf_sha256: sha256(PDF), preview: { parity: { state: "cannot_tell" } } });
    previewer.pages("made-1");
    expect(starts().length).toBe(1);
    expect(new TextDecoder().decode(previewer.pdf("made-1", sha256(PDF))!)).toBe(PDF);
    expect([previewer.pdf("made-2", sha256(PDF)), previewer.pdf("made-1", "0".repeat(64))]).toEqual([undefined, undefined]);
    expect(readdirSync(scratch)).toEqual([]);
    await previewer.close();
    expect(previewer.pdf("made-1", sha256(PDF))).toBeUndefined();
    expect(previewer.pages("made-1")).toMatchObject({ state: "unavailable" });
    expect(starts().length).toBe(1);
  });

  test("a failure is kept too, so that asking again runs nothing; one that setup can change is kept only briefly", async () => {
    const { previewer, starts } = stand({ againMs: 150 });
    expect(await answer(previewer, "dies-1")).toMatchObject({ state: "unavailable", reason: "failed" });
    await Bun.sleep(200);
    expect(previewer.pages("dies-1")).toMatchObject({ reason: "failed" });
    expect(starts().length).toBe(1);
    await until(() => !alive(starts()[0]!.typesetter));
    expect(await answer(previewer, "none-1")).toMatchObject({ reason: "typst_not_installed" });
    await Bun.sleep(200);
    expect(previewer.pages("none-1")).toMatchObject({ state: "compiling" });
    await previewer.close();
  }, 30_000);

  test("one at a time: other data ends the one running, its typesetter with it", async () => {
    const { previewer, starts, scratch } = stand();
    previewer.pages("hang-1");
    const first = await until(() => starts()[0]);
    previewer.pages("made-2");
    await until(() => !alive(first.pid) && !alive(first.typesetter));
    expect(await answer(previewer, "made-2")).toMatchObject({ state: "ready" });
    await previewer.close();
    expect(readdirSync(scratch)).toEqual([]);
  }, 30_000);

  test("one that takes too long is ended with its typesetter, and shows no pages", async () => {
    const { previewer, starts } = stand({ ms: 1500 });
    expect(await answer(previewer, "hang-1")).toMatchObject({ state: "unavailable", reason: "too_slow" });
    await until(() => !alive(starts()[0]!.typesetter));
    await previewer.close();
  }, 30_000);

  test("closing the server ends the one running and removes what it wrote", async () => {
    const { previewer, starts, scratch } = stand();
    previewer.pages("hang-1");
    const first = await until(() => starts()[0]);
    await previewer.close();
    await until(() => !alive(first.pid) && !alive(first.typesetter));
    expect(readdirSync(scratch)).toEqual([]);
  }, 30_000);
});

describe("the preview's own process", () => {
  test("downloads nothing: where the pinned Typst is not installed it says so, and writes in neither the data directory nor the project", async () => {
    const root = join(temporary(), "book");
    for (const file of typesetFiles()) {
      mkdirSync(dirname(join(root, file.path)), { recursive: true });
      writeFileSync(join(root, file.path), file.bytes);
    }
    const data = temporary();
    const held = () => (readdirSync(root, { recursive: true }) as string[]).sort();
    const before = held();
    const previewer = createPreviewer([process.execPath, ...ISOLATION_FLAGS, join(ROOT, "packages/cli/src/preview-worker.ts")], { root, data });
    const made = await answer(previewer, dataIdentity(typesetCorpus()).data_identity);
    expect(made).toMatchObject({ state: "unavailable", reason: "typst_not_installed" });
    expect((made as { why: string }).why).toContain("downloads nothing");
    expect([readdirSync(data), held(), existsSync(join(root, "build"))]).toEqual([[], before, false]);
    await previewer.close();
  }, 30_000);
});
