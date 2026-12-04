/**
 * Reply command orchestrator.
 *
 * Finds the original by UID in any target account, then sends the reply from
 * the address the original was sent to (when we own it) through the account
 * that owns that address. All I/O is injected via deps.
 */
import { deliverMessage, describeRoute } from "../deliver-message.js";
import { withMessage } from "../find-message.js";
import { streamToBuffer } from "../imap-orchestration.js";
import { buildEditorTemplate, buildReplyBody, buildReplyHeaders } from "../reply.js";
import { chooseReplyFrom, resolveSendingAccount } from "../sending-identity.js";
import { requireMessageSource, resolveMessageText } from "./message-text.js";

/**
 * @typedef {Object} ReplyCommandDeps
 * @property {Object[]} targetAccounts - accounts to search for the original (after --account)
 * @property {Object[]} accounts - every configured account; the sender is chosen from these
 * @property {string} [defaultFrom] - config.json `defaultFrom`
 * @property {Function} forEachAccount - (accounts, fn) → Promise<{ accountFailures }>
 * @property {Function} listMailboxes - (client) → Promise<Array>
 * @property {Function} simpleParser - mailparser simpleParser function
 * @property {Object} fsGateway - { readText(path: string): string }
 * @property {Object} smtpGateway - { sendRaw(account, envelope, raw): Promise<{ accepted, rejected }> }
 * @property {Object} editorGateway - { editTempFile(content: string): string }
 * @property {Object} confirmGateway - { confirm(prompt: string): Promise<string> }
 */

/**
 * @param {string} uid
 * @param {Object} opts - CLI options (may include opts.mailbox)
 * @param {ReplyCommandDeps} deps
 * @returns {Promise<{ parsed: Object, account: Object }>}
 */
async function fetchOriginalMessage(uid, opts, deps) {
  const { simpleParser } = deps;

  const { result: parsed, account } = await withMessage(uid, opts, deps, async (client) => {
    const raw = await client.download(uid, undefined, { uid: true });
    const buf = await streamToBuffer(raw.content);
    return simpleParser(buf);
  });

  return { parsed, account };
}

/**
 * @param {string} uid
 * @param {Object} opts - CLI options (message, messageFile, edit, cc, from, dryRun, yes, mailbox)
 * @param {ReplyCommandDeps} deps - injected dependencies
 * @throws {Error} when none of --message, --message-file, or --edit are provided
 * @throws {import("../sending-identity.js").SendingIdentityError} when no account can send as the chosen From
 * @returns {Promise<
 *   | { aborted: true }
 *   | { dryRun: true, account: string, smtpHost: string, saveToSent: boolean, message: Object }
 *   | (import("../deliver-message.js").DeliveryResult & { message: Object })
 * >}
 */
export async function replyCommand(uid, opts, deps) {
  requireMessageSource(opts, "reply");

  const { parsed: originalParsed, account: foundIn } = await fetchOriginalMessage(uid, opts, deps);

  const from =
    opts.from ?? chooseReplyFrom(originalParsed, /** @type {any} */ (deps.accounts), deps.defaultFrom) ?? foundIn.user;
  const sender = resolveSendingAccount(/** @type {any} */ (deps.accounts), from);

  const headers = buildReplyHeaders(originalParsed, from);
  const buildTemplate = () => buildEditorTemplate(headers, buildReplyBody("", originalParsed));
  const userMessage = await resolveMessageText(opts, "reply", buildTemplate, /** @type {any} */ (deps));

  if (userMessage === null) {
    return { aborted: true };
  }

  const message = {
    from,
    to: headers.to,
    cc: opts.cc || undefined,
    subject: headers.subject,
    text: buildReplyBody(userMessage, originalParsed),
    inReplyTo: headers.inReplyTo,
    references: headers.references,
  };

  if (opts.dryRun) {
    return { dryRun: true, ...describeRoute(sender), message };
  }

  const delivery = await deliverMessage(sender, message, /** @type {any} */ (deps));
  return { ...delivery, message };
}
