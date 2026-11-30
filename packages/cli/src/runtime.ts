// The runtime guard (CONTRACT-002 A, SD-010 BR-1005 and BR-1006).
export const PINNED_BUN = "1.4.5";

/**
 * The documented flags. The last two stop Bun loading a working directory's .env
 * and bunfig.toml. Bun on Windows refuses to read /dev/null and takes NUL, the
 * name of the empty device there. Elsewhere NUL would name a file.
 */
export const isolationFlags = (platform: string) => ["--no-install", "--no-env-file", `--config=${platform === "win32" ? "NUL" : "/dev/null"}`] as const;
export const ISOLATION_FLAGS = isolationFlags(process.platform);

/** Whether Bun was started with a flag. Git Bash hands /dev/null to a Windows program as `nul`, and Windows takes either case. */
export const startedWith = (flag: string, flags: readonly string[], platform: string): boolean =>
  flags.some((given) => (platform === "win32" ? given.toLowerCase() === flag.toLowerCase() : given === flag));

export const LAUNCHER_HELP = `Run it through the plugin's launcher, scripts/stemma.sh, which fetches and uses Bun ${PINNED_BUN}. Nothing was checked.`;

/** Returns what is wrong with how Bun was started, or undefined. */
export function runtimeProblem(version: string, flags: readonly string[]): string | undefined {
  if (version !== PINNED_BUN) return `This is Bun ${version}; Stemma needs Bun ${PINNED_BUN}. ${LAUNCHER_HELP}`;
  if (!flags.includes("--no-install")) {
    return `Bun was started without --no-install, so it could download packages while running. Start it as: bun ${ISOLATION_FLAGS.join(" ")} <plugin root>/dist/stemma.js. Nothing was checked.`;
  }
  return undefined;
}
