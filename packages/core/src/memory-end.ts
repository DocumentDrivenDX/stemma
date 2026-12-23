export const MEMORY_EXIT = 137;

export const endedForMemory = (signal: unknown, code: number | null, platform: string = process.platform): boolean =>
  signal === "SIGKILL" || (platform === "win32" && code === MEMORY_EXIT);
