/**
 * Compose, send and file one outgoing message. Shared by `send` and `reply`.
 *
 * The message is composed once, so the copy appended to the Sent mailbox has
 * the same Message-ID, Date and body as the one the SMTP server accepted. The
 * Sent copy keeps the Bcc header, which the transmitted message must not carry.
 */
import MailComposer from "nodemailer/lib/mail-composer";

const SENT_SPECIAL_USE = "\\Sent";
const SEEN_FLAG = "\\Seen";
const INVALID_ENVELOPE = "EENVELOPE";
const REDACTED = "[redacted]";

/**
 * @typedef {Object} OutgoingAttachment
 * @property {string} filename
 * @property {Buffer} content
 */

/**
 * @typedef {Object} OutgoingMessage
 * @property {string} from
 * @property {string | string[]} to
 * @property {string | string[]} [cc]
 * @property {string | string[]} [bcc]
 * @property {string} subject
 * @property {string} text
 * @property {string} [inReplyTo]
 * @property {string} [references]
 * @property {OutgoingAttachment[]} [attachments]
 */

/**
 * @typedef {{ status: "saved", mailbox: string }
 *   | { status: "skipped", reason: string }
 *   | { status: "failed", error: string }} SentCopyOutcome
 */

/**
 * @typedef {Object} DeliveryResult
 * @property {true} sent
 * @property {string} messageId
 * @property {string[]} accepted
 * @property {string[]} rejected - refused by the server, or not a valid address
 * @property {string} account - name of the account the message left through
 * @property {SentCopyOutcome} savedToSent
 */

/**
 * @typedef {Object} DeliveryDeps
 * @property {{ sendRaw(account: Object, envelope: { from: string | false, to: string[] }, raw: Buffer): Promise<{ accepted: string[], rejected: string[] }> }} smtpGateway
 * @property {Function} forEachAccount - (accounts, fn) → Promise<{ accountFailures }>
 * @property {Function} listMailboxes - (client) → Promise<Array<{ path: string, specialUse?: string }>>
 */

/**
 * @param {string} message
 * @returns {Error & { code: string }}
 */
function envelopeError(message) {
  return Object.assign(new Error(message), { code: INVALID_ENVELOPE });
}

/**
 * nodemailer leaves malformed addresses out of the envelope. Its own check for
 * them runs inside `sendMail`, which cannot see them here because it receives
 * the finished envelope, so apply the same rules before sending.
 *
 * @param {{ to: string[] }} envelope
 * @param {{ from: string | false, to: string[] }} refused
 * @throws {Error} with code EENVELOPE for an invalid sender, or when no recipient is valid
 */
function assertDeliverable(envelope, refused) {
  if (refused.from) throw envelopeError(`Invalid sender ${JSON.stringify(refused.from)}`);
  if (refused.to.length > 0 && envelope.to.length === 0) {
    const listed = refused.to.map((recipient) => JSON.stringify(recipient)).join(", ");
    throw envelopeError(`No valid recipient address: ${listed}`);
  }
}

/**
 * @param {OutgoingMessage} message
 * @returns {Promise<{ raw: Buffer, sentCopy: Buffer, envelope: { from: string | false, to: string[] }, refusedRecipients: string[], messageId: string }>}
 * @throws {Error} with code EENVELOPE when the sender, or every recipient, is malformed
 */
export async function composeMessage(message) {
  const node = new MailComposer({
    from: message.from,
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    text: message.text,
    inReplyTo: message.inReplyTo,
    references: message.references,
    attachments: message.attachments,
  }).compile();
  const envelope = node.getEnvelope();
  const refused = node.getRefusedAddresses();
  assertDeliverable(envelope, refused);
  const messageId = node.messageId();
  const raw = await node.build();
  node.keepBcc = true;
  const sentCopy = await node.build();
  return { raw, sentCopy, envelope, refusedRecipients: refused.to, messageId };
}

/**
 * The account's sending route, as shown in previews and results.
 * @param {{ name: string, smtp: { host: string, port: number, saveToSent?: boolean } }} account
 * @returns {{ account: string, smtpHost: string, saveToSent: boolean }}
 */
export function describeRoute(account) {
  return {
    account: account.name,
    smtpHost: `${account.smtp.host}:${account.smtp.port}`,
    saveToSent: account.smtp.saveToSent !== false,
  };
}

/**
 * Attachments without their content, for previews and JSON output.
 * @param {Object} message
 * @returns {Object}
 */
export function summarizeMessage(message) {
  const { attachments, ...headersAndBody } = message;
  if (!attachments?.length) return headersAndBody;
  return {
    ...headersAndBody,
    attachments: attachments.map((/** @type {{ filename: string, content: Buffer }} */ a) => ({
      filename: a.filename,
      size: a.content.length,
    })),
  };
}

/**
 * @param {Array<{ path: string, specialUse?: string | null }>} mailboxes
 * @returns {string | undefined}
 */
export function findSentMailbox(mailboxes) {
  return mailboxes.find((mailbox) => mailbox.specialUse === SENT_SPECIAL_USE)?.path;
}

/**
 * Servers and libraries do not normally echo credentials, but an error message
 * is about to reach a terminal or an agent context, so remove the secret anyway.
 *
 * @param {string} text
 * @param {string | undefined} secret
 * @returns {string}
 */
export function redactSecret(text, secret) {
  return secret ? text.split(secret).join(REDACTED) : text;
}

/**
 * @param {{ name: string, pass?: string, smtp: { host: string, saveToSent?: boolean } }} account
 * @param {Buffer} sentCopy
 * @param {DeliveryDeps} deps
 * @returns {Promise<SentCopyOutcome>}
 */
async function saveSentCopy(account, sentCopy, deps) {
  if (account.smtp.saveToSent === false) {
    return { status: "skipped", reason: `saveToSent is off for account "${account.name}"` };
  }
  try {
    /** @type {string | undefined} */
    let mailbox;
    const { accountFailures = [] } =
      (await deps.forEachAccount([account], async (/** @type {any} */ client) => {
        mailbox = findSentMailbox(await deps.listMailboxes(client));
        if (!mailbox) throw new Error(`no mailbox with the \\Sent special-use flag in account "${account.name}"`);
        await client.append(mailbox, sentCopy, [SEEN_FLAG]);
      })) ?? {};
    if (accountFailures.length > 0) {
      return {
        status: "failed",
        error: redactSecret(`IMAP connect failed: ${accountFailures[0].error}`, account.pass),
      };
    }
    return { status: "saved", mailbox: /** @type {string} */ (mailbox) };
  } catch (err) {
    return { status: "failed", error: redactSecret(/** @type {Error} */ (err).message, account.pass) };
  }
}

/**
 * Send through the account's SMTP server, then file the copy in its Sent mailbox.
 * A failed send throws. A failed save after a successful send is reported in
 * `savedToSent` and never causes a resend.
 *
 * @param {{ name: string, user: string, pass?: string, smtp: { host: string, port: number, secure?: boolean, saveToSent?: boolean } }} account
 * @param {OutgoingMessage} message
 * @param {DeliveryDeps} deps
 * @returns {Promise<DeliveryResult>}
 */
export async function deliverMessage(account, message, deps) {
  const { raw, sentCopy, envelope, refusedRecipients, messageId } = await composeMessage(message);

  let outcome;
  try {
    outcome = await deps.smtpGateway.sendRaw(account, envelope, raw);
  } catch (err) {
    const typed = /** @type {Error & { code?: string }} */ (err);
    const wrapped = /** @type {Error & { code?: string }} */ (
      new Error(`Send failed via ${account.smtp.host}: ${redactSecret(typed.message, account.pass)}`)
    );
    if (typed.code !== undefined) wrapped.code = typed.code;
    throw wrapped;
  }

  const savedToSent = await saveSentCopy(account, sentCopy, deps);
  return {
    sent: true,
    messageId,
    accepted: outcome.accepted,
    rejected: [...outcome.rejected, ...refusedRecipients],
    account: account.name,
    savedToSent,
  };
}
