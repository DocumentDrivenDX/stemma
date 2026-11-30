// The memory guard of a process that reads a PDF. Reading a small PDF can take
// gigabytes in about a second (streams and images that unpack far larger than
// the file), and the library unpacks them without yielding, so a timer beside it
// would not run. This looks from a thread of its own, and ends the whole process
// at once.
import { MEMORY_EXIT } from "../../core/src/memory-end.ts";

// On Windows a signal would leave exit code 1, which any failure leaves, so the
// system is asked to end the process with MEMORY_EXIT. process.exit would end
// only this thread.
const END = process.platform === "win32"
  ? `const { dlopen } = require("bun:ffi");
const system = dlopen("kernel32.dll", { GetCurrentProcess: { args: [], returns: "i64" }, TerminateProcess: { args: ["i64", "u32"], returns: "i32" } }).symbols;
const end = () => system.TerminateProcess(system.GetCurrentProcess(), ${MEMORY_EXIT});`
  : `const end = () => process.kill(process.pid, "SIGKILL");`;

const GUARD = `${END}
const look = () => { if (process.memoryUsage.rss() > most) end(); };
let most;
onmessage = (event) => {
  const first = most === undefined;
  most = event.data;
  look();
  if (first) {
    setInterval(look, 5);
    postMessage("watching");
  }
};`;

/**
 * Resolves once the guard is looking. A PDF is never read without it. What it
 * resolves to changes the bound.
 */
export function guard(most: number): Promise<(most: number) => void> {
  return new Promise((resolve, reject) => {
    if (!(most > 0)) return reject(new Error("no bound"));
    const thread = new Worker(URL.createObjectURL(new Blob([GUARD], { type: "text/javascript" })));
    let watching = false;
    const lost = () => (watching ? process.kill(process.pid, "SIGKILL") : reject(new Error("no guard")));
    thread.addEventListener("error", lost);
    thread.addEventListener("close", lost);
    thread.addEventListener("message", () => {
      watching = true;
      resolve((next) => thread.postMessage(next));
    });
    thread.postMessage(most);
  });
}
