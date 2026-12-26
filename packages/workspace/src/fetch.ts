import { lookup } from "node:dns/promises";
import { isIP, isIPv6 } from "node:net";

export const FETCH_LIMITS = { bytes: 200 * 1024 * 1024, milliseconds: 300_000, redirects: 5, attempts: 3, wait: 60_000 };

const KEPT_START = 4096;

export class FetchRefused extends Error {}

class Transient extends FetchRefused {
  constructor(message: string, readonly after?: number) {
    super(message);
  }
}

const TRANSIENT_ERRORS = ["ECONNRESET", "ETIMEDOUT"];

const CERTIFICATE_ERROR = /CERT|TLS|SSL|SIGNATURE/;

const transient = (error: unknown): boolean => {
  const { name, code } = error as { name?: string; code?: string };
  return name === "TimeoutError" || TRANSIENT_ERRORS.includes(code ?? "");
};

const weight = (error: unknown): number =>
  CERTIFICATE_ERROR.test((error as { code?: string }).code ?? "") ? 2 : transient(error) ? 1 : 0;

const failed = (url: URL, error: unknown, signal: AbortSignal, said: string): FetchRefused => {
  if (signal.aborted && weight(error) < 2) return new Transient(`The request to ${url.host} ran past the limit of ${FETCH_LIMITS.milliseconds / 1000} seconds.`);
  const { message } = error as { message?: string };
  const Kind = transient(error) ? Transient : FetchRefused;
  return new Kind(`${said}: ${message ?? "no reason given"}.`);
};

const retryAfter = (value: string | null): number | undefined => {
  if (value === null) return undefined;
  const wait = /^\d+$/.test(value) ? Number(value) * 1000
    : /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(value) ? Date.parse(value) - Date.now() : NaN;
  return Number.isNaN(wait) ? undefined : Math.max(wait, 0);
};

export const privateAddress = (address: string): boolean => {
  const embedded = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (embedded) {
    const [high, low] = [parseInt(embedded[1]!, 16), parseInt(embedded[2]!, 16)];
    return privateAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  const v4 =/^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/i.exec(address);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
  }
  return /^(::1?$|f[cd]|fe[89ab]|ff)/i.test(address);
};

async function checkAddress(url: URL): Promise<string[]> {
  if (url.protocol !== "https:") throw new FetchRefused(`Only https addresses are fetched, not ${url.protocol}//.`);
  if (url.username || url.password) throw new FetchRefused("An address with a user name or password is not fetched.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    throw new FetchRefused(`The host ${host} could not be found.`);
  }
  if (addresses.some(privateAddress)) throw new FetchRefused(`${host} is a local or private address, which is not fetched.`);
  return addresses;
}

async function fetchChecked(url: URL, addresses: string[], userAgent: string, signal: AbortSignal): Promise<Response> {
  const options = { redirect: "manual", signal } as const;
  if (isIP(url.hostname.replace(/^\[|\]$/g, ""))) return fetch(url, { ...options, headers: { "user-agent": userAgent } });
  let failure: unknown;
  for (const address of addresses) {
    const target = new URL(url);
    target.hostname = isIPv6(address) ? `[${address}]` : address;
    try {
      return await fetch(target, { ...options, headers: { "user-agent": userAgent, host: url.host }, tls: { serverName: url.hostname } });
    } catch (error) {
      if (failure === undefined || weight(error) >= weight(failure)) failure = error;
      if (signal.aborted) break;
    }
  }
  throw failure;
}

async function readBody(response: Response, kept: boolean, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    if (kept) {
      const piece = chunk.subarray(0, KEPT_START - size);
      chunks.push(piece);
      size += piece.length;
      if (size >= KEPT_START) break;
      continue;
    }
    size += chunk.length;
    if (size > limit) throw new FetchRefused(`The response passed the limit of ${Math.round(limit / 1048576)} MiB.`);
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function fetchBytes(address: string, userAgent: string, limit = FETCH_LIMITS.bytes, kept: readonly number[] = [404]): Promise<{ bytes: Uint8Array; status: number; url: string }> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new FetchRefused("That is not a web address.");
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchOnce(url, userAgent, limit, kept);
    } catch (error) {
      if (error instanceof Transient && attempt < FETCH_LIMITS.attempts) {
        await Bun.sleep(Math.min(error.after ?? 1000 * 2 ** (attempt - 1), FETCH_LIMITS.wait));
        continue;
      }
      if (error instanceof FetchRefused && attempt > 1) throw new FetchRefused(`${error.message} It was asked ${attempt} times.`);
      throw error;
    }
  }
}

async function fetchOnce(url: URL, userAgent: string, limit: number, kept: readonly number[]): Promise<{ bytes: Uint8Array; status: number; url: string }> {
  const signal = AbortSignal.timeout(FETCH_LIMITS.milliseconds);
  for (let hop = 0; hop <= FETCH_LIMITS.redirects; hop++) {
    const addresses = await checkAddress(url);
    let response: Response;
    try {
      response = await fetchChecked(url, addresses, userAgent, signal);
    } catch (error) {
      throw failed(url, error, signal, `The request to ${url.host} failed`);
    }
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url);
      continue;
    }
    const keep = kept.includes(response.status);
    if (!keep && !response.ok) {
      const message = `${url.host} answered ${response.status}, so nothing was fetched.`;
      if (response.status !== 429 && response.status < 500) throw new FetchRefused(message);
      await response.body?.cancel().catch(() => {});
      throw new Transient(message, retryAfter(response.headers.get("retry-after")));
    }
    try {
      return { bytes: await readBody(response, keep, limit), status: response.status, url: url.href };
    } catch (error) {
      if (error instanceof FetchRefused) throw error;
      throw failed(url, error, signal, `The response from ${url.host} broke off`);
    }
  }
  throw new FetchRefused("Too many redirects.");
}
