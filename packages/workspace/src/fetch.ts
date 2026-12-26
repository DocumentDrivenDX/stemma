import { lookup } from "node:dns/promises";
import { isIP, isIPv6 } from "node:net";

export const FETCH_LIMITS = { bytes: 200 * 1024 * 1024, milliseconds: 300_000, redirects: 5 };

export const FETCH_RETRY = {
  statuses: [429, 502, 503, 504],
  delay_seconds: 2,
  longest_wait_seconds: 60,
  wait: (seconds: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
    if (signal.aborted) return fail(signal.reason);
    const stop = () => {
      clearTimeout(timer);
      fail(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      done();
    }, seconds * 1000);
    signal.addEventListener("abort", stop, { once: true });
  }),
};

const KEPT_START = 4096;

export class FetchRefused extends Error {}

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
      failure = error;
      if (signal.aborted) break;
    }
  }
  throw failure;
}

const timedOut = (url: URL) => new FetchRefused(`The request to ${url.host} ran past the limit of ${FETCH_LIMITS.milliseconds / 1000} seconds.`);

function secondsToWait(response: Response | undefined): number {
  const asked = response?.headers.get("retry-after")?.trim();
  const cap = FETCH_RETRY.longest_wait_seconds;
  if (asked && /^\d+$/.test(asked)) return Math.min(Number(asked), cap);
  const at = asked ? Date.parse(asked) : Number.NaN;
  if (!Number.isNaN(at)) return Math.min(Math.max(0, Math.ceil((at - Date.now()) / 1000)), cap);
  return FETCH_RETRY.delay_seconds;
}

async function askOnce(url: URL, addresses: string[], userAgent: string, signal: AbortSignal): Promise<{ response?: Response; failure?: unknown }> {
  try {
    return { response: await fetchChecked(url, addresses, userAgent, signal) };
  } catch (failure) {
    return { failure };
  }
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
  const signal = AbortSignal.timeout(FETCH_LIMITS.milliseconds);
  let retried = false;
  for (let hop = 0; hop <= FETCH_LIMITS.redirects; hop++) {
    const addresses = await checkAddress(url);
    let answer = await askOnce(url, addresses, userAgent, signal);
    if (signal.aborted && !answer.response) throw timedOut(url);
    if (!retried && (answer.response ? FETCH_RETRY.statuses.includes(answer.response.status) : true)) {
      retried = true;
      const seconds = secondsToWait(answer.response);
      await answer.response?.body?.cancel();
      try {
        await FETCH_RETRY.wait(seconds, signal);
      } catch {
        throw timedOut(url);
      }
      answer = await askOnce(url, addresses, userAgent, signal);
      if (signal.aborted && !answer.response) throw timedOut(url);
    }
    const response = answer.response;
    if (!response) throw new FetchRefused(`The request to ${url.host} failed: ${answer.failure instanceof Error ? answer.failure.message : "no response"}.`);
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url);
      continue;
    }
    if (!kept.includes(response.status) && !response.ok) throw new FetchRefused(`${url.host} answered ${response.status}, so nothing was fetched.`);
    try {
      return { bytes: await readBody(response, kept.includes(response.status), limit), status: response.status, url: url.href };
    } catch (error) {
      if (error instanceof FetchRefused) throw error;
      if (signal.aborted) throw timedOut(url);
      throw new FetchRefused(`The response from ${url.host} broke off: ${error instanceof Error ? error.message : "no reason given"}.`);
    }
  }
  throw new FetchRefused("Too many redirects.");
}
