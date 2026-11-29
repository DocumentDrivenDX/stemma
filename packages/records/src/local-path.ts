// What looks like a path on someone's machine (CONTRACT-005 E). Every output
// that leaves out local paths uses these rules.

/** A value that is a path on someone's machine, in whatever field it was put. */
export const LOCAL_PATH = /^\s*(file:|~[\\/]|[A-Za-z]:[\\/]|\\\\|\/(Users|home|private|tmp|var|Volumes|mnt|media|nix|opt|root|etc|srv)\/)/i;
/** An absolute POSIX path of two or more segments, a drive or network path, a `~` path or a `file:` address. A URL is none of these. */
const WHOLE_PATH = /^\s*(file:|~[\w.-]*[\\/]|[A-Za-z]:[\\/]|\\\\|\/(?!\/)[^/\r\n]+\/+[^/\s])/i;
/** How Stemma writes an origin that is no web address into an upstream's note. */
const ORIGIN_NOTE = /^Obtained from: /;

/**
 * `location` is for a field where someone says where something is. There, any
 * value that is as a whole a path is one, whichever directory it begins in.
 */
export const isLocalPath = (value: string, location = false): boolean =>
  LOCAL_PATH.test(value) || (location && WHOLE_PATH.test(value.replace(ORIGIN_NOTE, "")));

/**
 * A path that names someone's own machine, anywhere in running text: a home
 * directory, a mounted or per-user temporary directory, a drive's or a share's
 * folder, or a `file:` address. Words about a system path such as /etc/hosts are
 * not one, and neither is a path inside a web address.
 */
const PATH_IN_TEXT = /(?:^|[\s"'`([{<=,;:|])(?:[Ff][Ii][Ll][Ee]:[\\/]|\/(?:Users|home|Volumes|root|var\/folders|private\/(?:var|tmp))\/[^\s/]|[A-Za-z]:[\\/][Uu]sers[\\/]|\\\\[\w.-]+\\[\w.$-]+)/;
/** The user name or password part of an address, wherever the address stands. */
const USERINFO = /:\/\/[^/\s?#"'<>\\]*@/;
/** Names under which an address commonly carries a key, a token, a signature or a password. */
const SECRET_NAME = /^(?:key|api[-_]?key|access[-_]?key|token|(?:access|refresh|id|auth|session)[-_]?token|auth|sig|signature|secret|client[-_]?secret|password|passwd|pwd|x-(?:amz|goog)-(?:signature|credential|security-token))$/i;
const PARAMETER = /[?&#;]([^\s=&#?;/"'<>]+)=(?=[^\s&#;"'<>])/g;

export type UnsafeText = "local_path" | "credentials" | "secret_parameter";

function secretParameter(text: string): boolean {
  return text.split(/\s+/).some((word) => /[?#]|:\/\//.test(word) && [...word.matchAll(PARAMETER)].some(([, name]) => {
    try {
      return SECRET_NAME.test(decodeURIComponent(name!));
    } catch {
      return SECRET_NAME.test(name!);
    }
  }));
}

/**
 * Why a text must not be saved into a project, which may be public, or nothing.
 * It knows these forms only, so a text it passes can still hold something
 * private. `location` is for a field that says where something is, where any
 * whole value that is a path counts as one.
 */
export function unsafeText(value: string, location = false): UnsafeText | undefined {
  const whole = value.trim();
  if (PATH_IN_TEXT.test(value) || (!/\s/.test(whole) && LOCAL_PATH.test(whole)) || (location && isLocalPath(value, true))) return "local_path";
  if (USERINFO.test(value)) return "credentials";
  return secretParameter(value) ? "secret_parameter" : undefined;
}
