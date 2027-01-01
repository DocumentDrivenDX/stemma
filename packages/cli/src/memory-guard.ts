import { MEMORY_EXIT } from "../../core/src/memory-end.ts";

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
