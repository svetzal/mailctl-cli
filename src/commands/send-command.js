/**
 * Send command orchestrator: compose a new message from one of Stacey's own
 * addresses. Previews by default; sends only when opts.dryRun is false.
 */
import { basename, resolve } from "node:path";
import { deliverMessage, describeRoute, summarizeMessage } from "../deliver-message.js";
import { resolveFromAddress, resolveSendingAccount } from "../sending-identity.js";
import { resolveMessageText } from "./message-text.js";

/**
 * @typedef {Object} SendCommandDeps
 * @property {Object[]} accounts - every configured account, with credentials
 * @property {string} [accountFilter] - the global --account option
 * @property {string} [defaultFrom] - config.json `defaultFrom`
 * @property {{ readText(path: string): string, readBuffer(path: string): Buffer }} fsGateway
 * @property {Object} smtpGateway
 * @property {Object} editorGateway
 * @property {Object} confirmGateway
 * @property {Function} forEachAccount
 * @property {Function} listMailboxes
 */

/**
 * @typedef {Object} SendOptions
 * @property {string[]} to
 * @property {string[]} [cc]
 * @property {string[]} [bcc]
 * @property {string} subject
 * @property {string} [from]
 * @property {string[]} [attach]
 * @property {string} [message]
 * @property {string} [messageFile]
 * @property {boolean} [edit]
 * @property {boolean} [yes]
 * @property {boolean} [dryRun]
 */

/**
 * @param {string[] | undefined} list
 * @returns {string[] | undefined}
 */
function nonEmpty(list) {
  return list?.length ? list : undefined;
}

/**
 * @param {SendOptions} opts
 * @param {SendCommandDeps} deps
 * @returns {Promise<
 *   | { aborted: true }
 *   | { dryRun: true, account: string, smtpHost: string, saveToSent: boolean, message: Object }
 *   | (import("../deliver-message.js").DeliveryResult & { message: Object })
 * >}
 */
export async function sendCommand(opts, deps) {
  if (!opts.to?.length) throw new Error("Provide at least one recipient with --to.");

  const from = resolveFromAddress(opts.from, deps.defaultFrom);
  const account = resolveSendingAccount(/** @type {any} */ (deps.accounts), from, deps.accountFilter);
  const attachments = (opts.attach ?? []).map((path) => ({
    filename: basename(path),
    content: deps.fsGateway.readBuffer(resolve(path)),
  }));

  const buildTemplate = () =>
    [
      `# From: ${from}`,
      `# To: ${opts.to.join(", ")}`,
      `# Subject: ${opts.subject}`,
      "# Lines starting with # will be removed before sending.",
      "# Write your message below:",
      "",
      "",
    ].join("\n");
  const text = await resolveMessageText(opts, "message", buildTemplate, /** @type {any} */ (deps));
  if (text === null) return { aborted: true };

  const message = {
    from,
    to: opts.to,
    cc: nonEmpty(opts.cc),
    bcc: nonEmpty(opts.bcc),
    subject: opts.subject,
    text,
    attachments,
  };

  if (opts.dryRun) {
    return { dryRun: true, ...describeRoute(account), message: summarizeMessage(message) };
  }

  const delivery = await deliverMessage(account, message, /** @type {any} */ (deps));
  return { ...delivery, message: summarizeMessage(message) };
}
