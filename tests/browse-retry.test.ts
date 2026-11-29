// The served page's tries when its server cannot be reached (CONTRACT-005 M,
// rule 9), with an invented network in place of one: no browser, no waiting.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac, createHash } from "node:crypto";
import { MAC_SHAPE, NONCE_HEADER, PROOF_HEADER, responseMessage, TAGS } from "../packages/core/src/browse-proof.ts";

const SECRET = "S".repeat(43);
const kept = new Map<string, string>([["stemma.secret", SECRET]]);
const real = { window: (globalThis as { window?: unknown }).window, fetch: globalThis.fetch };
type Remote = typeof import("../packages/explorer/src/remote.ts");
let remote: Remote;

beforeAll(async () => {
  (globalThis as { window?: unknown }).window = {
    addEventListener() {},
    sessionStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  };
  remote = await import("../packages/explorer/src/remote.ts");
});
afterAll(() => {
  (globalThis as { window?: unknown }).window = real.window;
  globalThis.fetch = real.fetch;
});

/** An answer proved as the server proves it. */
function proved(init: RequestInit): Response {
  const body = '{"state":"current"}';
  const nonce = new Headers(init.headers).get(NONCE_HEADER)!;
  const message = responseMessage(TAGS.call, nonce, "/api/status", 200, createHash("sha256").update(body).digest());
  const proof = createHmac("sha256", SECRET).update(message).digest("base64url");
  expect(proof).toMatch(MAC_SHAPE);
  return new Response(body, { headers: { [PROOF_HEADER]: proof } });
}

/** A page whose network fails the first `failures` tries, and then answers as `answer` does. */
function page(failures: number, answer: (init: RequestInit) => Response = proved) {
  kept.set("stemma.secret", SECRET);
  const nonces: string[] = [];
  const waits: number[] = [];
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    nonces.push(new Headers(init.headers).get(NONCE_HEADER)!);
    if (nonces.length <= failures) throw new TypeError("connection closed");
    return answer(init);
  }) as unknown as typeof fetch;
  const server = new remote.Server(async (ms) => void waits.push(ms));
  return { server, nonces, waits };
}

describe("a call that cannot reach the server", () => {
  test("is tried again, signed anew, and a proved answer carries on with the same secret", async () => {
    const { server, nonces, waits } = page(5);
    expect(await server.status()).toEqual({ state: "current" });
    expect(waits).toEqual([1000, 2000, 4000, 8000, 15_000]);
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(30_000);
    expect(new Set(nonces).size).toBe(6);
    expect([server.open, kept.get("stemma.secret")]).toEqual([true, SECRET]);
  });

  test("ends the session only when the last try fails too", async () => {
    const { server, nonces } = page(6);
    await expect(server.status()).rejects.toMatchObject({ trouble: "stopped" });
    expect([nonces.length, server.open, kept.has("stemma.secret")]).toEqual([6, false, false]);
    await expect(server.status()).rejects.toMatchObject({ trouble: "stopped" });
    expect(nonces.length).toBe(6);
  });

  test("an answer that cannot prove itself ends the session at once, on a first try or a later one", async () => {
    for (const failures of [0, 2]) {
      const { server, nonces, waits } = page(failures, () => new Response('{"state":"current"}'));
      await expect(server.status()).rejects.toMatchObject({ trouble: "stopped" });
      expect([nonces.length, waits.length, server.open]).toEqual([failures + 1, failures, false]);
    }
  });
});
