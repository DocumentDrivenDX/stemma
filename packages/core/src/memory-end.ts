// How a process that reads a PDF says that its memory guard ended it. Elsewhere
// it kills itself and its parent sees SIGKILL. Windows has no signals, and a
// process ended there shows only an exit code, so the guard ends it with this one.
export const MEMORY_EXIT = 137;

/** Whether a reading process that its parent did not end was ended for its memory, or by the system. */
export const endedForMemory = (signal: unknown, code: number | null, platform: string = process.platform): boolean =>
  signal === "SIGKILL" || (platform === "win32" && code === MEMORY_EXIT);
