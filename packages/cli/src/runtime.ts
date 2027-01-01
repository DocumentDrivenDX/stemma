export const PINNED_BUN = "1.4.5";

export const NO_CONFIG_FLAG = `--config=${process.platform === "win32" ? "NUL" : "/dev/null"}`;

export const ISOLATION_FLAGS = ["--no-install", "--no-env-file", NO_CONFIG_FLAG] as const;

export function startedWith(flag: string, flags: readonly string[], platform: string = process.platform): boolean {
  if (platform !== "win32") return flags.includes(flag);
  return flags.some((given) => given.toLowerCase() === flag.toLowerCase());
}

export const LAUNCHER_HELP = `Run it through the plugin's launcher, scripts/stemma.sh, which fetches and uses Bun ${PINNED_BUN}. Nothing was checked.`;

export function runtimeProblem(version: string, flags: readonly string[]): string | undefined {
  if (version !== PINNED_BUN) return `This is Bun ${version}; Stemma needs Bun ${PINNED_BUN}. ${LAUNCHER_HELP}`;
  if (!flags.includes("--no-install")) {
    return `Bun was started without --no-install, so it could download packages while running. Start it as: bun ${ISOLATION_FLAGS.join(" ")} <plugin root>/dist/stemma.js. Nothing was checked.`;
  }
  return undefined;
}
