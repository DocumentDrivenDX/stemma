// The runtime guard (CONTRACT-002 A, SD-010 BR-1005 and BR-1006).
export const PINNED_BUN = "1.4.5";

/** The file that holds nothing. Bun on Windows cannot open `/dev/null`. */
export const NO_CONFIG_FLAG = `--config=${process.platform === "win32" ? "NUL" : "/dev/null"}`;

/** The documented flags. The last two stop Bun loading a working directory's .env and bunfig.toml. */
export const ISOLATION_FLAGS = ["--no-install", "--no-env-file", NO_CONFIG_FLAG] as const;

/**
 * Whether Bun was started with one of those flags. Windows names its empty file
 * in either case, and Git Bash turns `/dev/null` into `nul` on the way.
 */
export function startedWith(flag: string, flags: readonly string[], platform: string = process.platform): boolean {
  if (platform !== "win32") return flags.includes(flag);
  return flags.some((given) => given.toLowerCase() === flag.toLowerCase());
}

export const LAUNCHER_HELP = `Run it through the plugin's launcher, scripts/stemma.sh, which fetches and uses Bun ${PINNED_BUN}. Nothing was checked.`;

/** Returns what is wrong with how Bun was started, or undefined. */
export function runtimeProblem(version: string, flags: readonly string[]): string | undefined {
  if (version !== PINNED_BUN) return `This is Bun ${version}; Stemma needs Bun ${PINNED_BUN}. ${LAUNCHER_HELP}`;
  if (!flags.includes("--no-install")) {
    return `Bun was started without --no-install, so it could download packages while running. Start it as: bun ${ISOLATION_FLAGS.join(" ")} <plugin root>/dist/stemma.js. Nothing was checked.`;
  }
  return undefined;
}
