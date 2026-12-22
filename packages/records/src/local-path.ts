
export const LOCAL_PATH = /^\s*(file:|~[\\/]|[A-Za-z]:[\\/]|\\\\|\/(Users|home|private|tmp|var|Volumes|mnt|media|nix|opt|root|etc|srv)\/)/i;
const WHOLE_PATH = /^\s*(file:|~[\w.-]*[\\/]|[A-Za-z]:[\\/]|\\\\|\/(?!\/)[^/\r\n]+\/+[^/\s])/i;
const ORIGIN_NOTE = /^Obtained from: /;

export const isLocalPath = (value: string, location = false): boolean =>
  LOCAL_PATH.test(value) || (location && WHOLE_PATH.test(value.replace(ORIGIN_NOTE, "")));

const PATH_IN_TEXT = /(?:^|[\s"'`([{<=,;:|])(?:[Ff][Ii][Ll][Ee]:[\\/]|\/(?:Users|home|Volumes|root|var\/folders|private\/(?:var|tmp))\/[^\s/]|[A-Za-z]:[\\/][Uu]sers[\\/]|\\\\[\w.-]+\\[\w.$-]+)/;
const USERINFO = /:\/\/[^/\s?#"'<>\\]*@/;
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

export function unsafeText(value: string, location = false): UnsafeText | undefined {
  const whole = value.trim();
  if (PATH_IN_TEXT.test(value) || (!/\s/.test(whole) && LOCAL_PATH.test(whole)) || (location && isLocalPath(value, true))) return "local_path";
  if (USERINFO.test(value)) return "credentials";
  return secretParameter(value) ? "secret_parameter" : undefined;
}
