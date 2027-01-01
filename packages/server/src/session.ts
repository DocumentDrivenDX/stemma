import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { MAC_SHAPE, NONCE_SHAPE, requestMessage, responseMessage, TAGS, type TagPair } from "../../core/src/browse-proof.ts";

export const CODE_MINUTES = 10;
export const NONCES = { windowMs: 60_000, most: 50_000 };

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();
const hmac = (key: string, message: Uint8Array) => createHmac("sha256", key).update(message).digest();

export interface Signed {
  method: string;
  path: string;
  body: Uint8Array;
  nonce: string;
  mac: string;
}

export type Prove = (status: number, body: string | Uint8Array) => string;

function signedWith(key: string, tags: TagPair, request: Signed): boolean {
  if (!NONCE_SHAPE.test(request.nonce) || !MAC_SHAPE.test(request.mac)) return false;
  const right = hmac(key, requestMessage(tags, request.method, request.path, sha256(request.body), request.nonce));
  const given = Buffer.from(request.mac, "base64url");
  return given.length === right.length && timingSafeEqual(given, right);
}

const proverOf = (key: string, tags: TagPair, { nonce, path }: Signed): Prove =>
  (status, body) => hmac(key, responseMessage(tags, nonce, path, status, sha256(typeof body === "string" ? Buffer.from(body, "utf8") : body))).toString("base64url");

export type Redeemed = { prove: Prove } & ({ secret: string } | { refused: "code_used" | "code_expired" });
export interface Admitted {
  prove: Prove;
  verdict: "accepted" | "replayed" | "too_many";
}

const MOST_CODES = 32;

export interface Session {
  readonly code: string;
  issue(): string;
  redeem(request: Signed): Redeemed | undefined;
  admit(request: Signed): Admitted | undefined;
  expire(): void;
}

export function createSession(
  onCodeGone: (how: "used" | "expired", at: number, code: string) => void = () => {},
  lifeMs = CODE_MINUTES * 60_000, now: () => number = Date.now, nonces = NONCES,
): Session {
  const secret = randomBytes(32).toString("base64url");
  interface Code {
    code: string;
    until: number;
    gone?: "used" | "expired";
    timer: ReturnType<typeof setTimeout>;
  }
  const end = (one: Code, how: "used" | "expired") => {
    if (one.gone) return;
    one.gone = how;
    clearTimeout(one.timer);
    onCodeGone(how, now(), one.code);
  };
  const codes: Code[] = [];
  const issue = (): Code => {
    for (const earlier of codes) end(earlier, "expired");
    const one = { code: randomBytes(32).toString("base64url"), until: now() + lifeMs } as Code;
    one.timer = setTimeout(() => end(one, "expired"), lifeMs);
    one.timer.unref();
    codes.push(one);
    if (codes.length > MOST_CODES) codes.shift();
    return one;
  };
  const first = issue().code;

  const seen = new Map<string, number>();
  let forgotten = -1;
  function fresh(nonce: string): Admitted["verdict"] {
    const oldest = now() - nonces.windowMs;
    for (const [old, at] of seen) {
      if (at >= oldest) break;
      seen.delete(old);
      forgotten = Math.max(forgotten, at);
    }
    const at = Number(NONCE_SHAPE.exec(nonce)![1]);
    if (at < oldest || at > now() + nonces.windowMs || at <= forgotten || seen.has(nonce)) return "replayed";
    if (seen.size >= nonces.most) return "too_many";
    seen.set(nonce, at);
    return "accepted";
  }

  return {
    code: first,
    issue: () => issue().code,
    redeem(request) {
      const one = codes.find((each) => signedWith(each.code, TAGS.code, request));
      if (!one) return undefined;
      const prove = proverOf(one.code, TAGS.code, request);
      if (now() >= one.until) end(one, "expired");
      if (one.gone) return { prove, refused: one.gone === "used" ? "code_used" : "code_expired" };
      end(one, "used");
      return { prove, secret };
    },
    admit(request) {
      if (!signedWith(secret, TAGS.call, request)) return undefined;
      return { prove: proverOf(secret, TAGS.call, request), verdict: fresh(request.nonce) };
    },
    expire() {
      for (const one of codes) end(one, "expired");
    },
  };
}
