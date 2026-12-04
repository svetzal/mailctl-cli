/**
 * Pure rules for writing a macOS keychain secret through `security -i`.
 *
 * The command travels on stdin, never argv. The secret is hex-encoded for
 * `add-generic-password -X`, so the interactive parser never sees a quote,
 * backslash or space from the secret.
 */

/** Account name on every Newt keychain item that mailctl writes. */
export const KEYCHAIN_ACCOUNT = "mailctl";

/**
 * `security -i` splits a longer line into separate commands. The fragment that
 * remains can lose its keychain argument and write to the login keychain.
 * Measured on macOS 27: 4096 characters run as one command, 4097 split.
 */
export const MAX_INTERACTIVE_LINE = 4096;

/**
 * `security find-generic-password -w` prints a value verbatim only when every
 * byte is printable ASCII; otherwise it prints hex. The read path also trims.
 * Only values that survive both unchanged can round-trip.
 * @param {string} secret
 * @returns {boolean}
 */
export function isRoundTrippableMacSecret(secret) {
  return /^[\x20-\x7e]+$/.test(secret) && secret === secret.trim();
}

/**
 * The path is sent inside double quotes without escaping (verified with a space).
 * A quote, backslash or control character could change how `security -i` parses it.
 * @param {string} path
 * @returns {boolean}
 */
function isQuotablePath(path) {
  return [...path].every((char) => char !== '"' && char !== "\\" && char >= " " && char !== "\u007f");
}

/**
 * Builds the single `security -i` line that creates or updates the item.
 * @param {string} service - validated credential service name
 * @param {string} secret - value accepted by isRoundTrippableMacSecret
 * @param {string} keychainPath - absolute keychain file path
 * @returns {string} the command line without its trailing newline
 */
export function addGenericPasswordLine(service, secret, keychainPath) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(service)) throw new Error("Invalid credential service name.");
  if (!isQuotablePath(keychainPath)) throw new Error("Unsupported keychain path.");
  const hex = Buffer.from(secret, "utf8").toString("hex");
  return `add-generic-password -U -a ${KEYCHAIN_ACCOUNT} -s ${service} -X ${hex} "${keychainPath}"`;
}
