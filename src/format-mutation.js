// Combined formatter module for mutating mail commands (mutation-cli.js consumers).
// Previously split across format-move, format-flag, and format-reply.

import { createFormatOutput, formatOutput } from "./cli-helpers.js";
import { formatKB } from "./format-date.js";

// ── format-move ───────────────────────────────────────────────────────────────

/**
 * @typedef {Object} MoveStats
 * @property {number} moved - number of messages successfully moved
 * @property {number} failed - number of messages that failed to move
 * @property {number} skipped - number of messages skipped (e.g. dry-run)
 */

/**
 * @param {MoveStats} stats
 * @param {Object[]} [_results]
 * @returns {string}
 */
export function formatMoveText(stats, _results) {
  return `\nSummary: ${stats.moved} moved, ${stats.failed} failed, ${stats.skipped} skipped`;
}

/** @type {(json: boolean, stats: MoveStats, results: Object[]) => string} */
export const formatMoveOutput = createFormatOutput((stats, results) => ({ ...stats, results }), formatMoveText);

// ── format-flag ───────────────────────────────────────────────────────────────

/**
 * @typedef {import("./commands/flag-command.js").FlagResult} FlagResult
 * @typedef {import("./commands/flag-command.js").FlagStats} FlagStats
 */

/**
 * @param {FlagStats} stats
 * @param {FlagResult[]} results - array of per-account flag results
 * @returns {string}
 */
export function formatFlagText(stats, results) {
  const lines = [];

  for (const flagResult of results) {
    if (flagResult.status === "failed") {
      lines.push(`Error (${flagResult.account}): ${flagResult.error}`);
      continue;
    }
    const uidRange = (flagResult.uids ?? []).join(",");
    const parts = [...(flagResult.added ?? []).map((f) => `+${f}`), ...(flagResult.removed ?? []).map((f) => `-${f}`)];
    const label = (flagResult.uids ?? []).length === 1 ? `UID ${uidRange}` : `UIDs ${uidRange}`;

    if (flagResult.dryRun) {
      lines.push(`[DRY RUN] Would flag ${label}: ${parts.join(" ")}`);
    } else {
      lines.push(`Flagged ${label}: ${parts.join(" ")}`);
    }
  }

  lines.push(`\nSummary: ${stats.flagged} flagged, ${stats.failed} failed, ${stats.skipped} skipped`);
  return lines.join("\n");
}

/**
 * @param {FlagStats} stats
 * @param {FlagResult[]} results
 * @returns {Object}
 */
export function buildFlagJson(stats, results) {
  return { ...stats, results };
}

/** @type {(json: boolean, stats: FlagStats, results: FlagResult[]) => string} */
export const formatFlagOutput = createFormatOutput(buildFlagJson, formatFlagText);

// ── format-send / format-reply ────────────────────────────────────────────────

/**
 * @typedef {Object} OutgoingSummary
 * @property {string} from
 * @property {string | string[]} to
 * @property {string | string[]} [cc]
 * @property {string | string[]} [bcc]
 * @property {string} subject
 * @property {string} text
 * @property {string} [inReplyTo]
 * @property {string} [references]
 * @property {Array<{ filename: string, size: number }>} [attachments]
 */

/**
 * @typedef {Object} OutgoingPreview
 * @property {true} dryRun
 * @property {string} account
 * @property {string} smtpHost
 * @property {boolean} saveToSent
 * @property {OutgoingSummary} message
 */

/**
 * @typedef {import("./deliver-message.js").DeliveryResult & { message: OutgoingSummary }} OutgoingSent
 */

/**
 * @param {string | string[] | undefined} value
 * @returns {string}
 */
function addressList(value) {
  return Array.isArray(value) ? value.join(", ") : (value ?? "");
}

/**
 * @param {"Reply" | "Message"} noun
 * @param {OutgoingPreview} preview
 * @returns {string}
 */
export function formatOutgoingPreviewText(noun, preview) {
  const { message } = preview;
  const lines = [`--- Dry Run: Composed ${noun} ---`];
  lines.push(`From: ${message.from}`);
  lines.push(`To: ${addressList(message.to)}`);
  if (message.cc) lines.push(`CC: ${addressList(message.cc)}`);
  if (message.bcc) lines.push(`BCC: ${addressList(message.bcc)}`);
  lines.push(`Subject: ${message.subject}`);
  if (message.inReplyTo) lines.push(`In-Reply-To: ${message.inReplyTo}`);
  if (message.references) lines.push(`References: ${message.references}`);
  for (const attachment of message.attachments ?? []) {
    const size = attachment.size < 1024 ? `${attachment.size} B` : formatKB(attachment.size);
    lines.push(`Attachment: ${attachment.filename} (${size})`);
  }
  lines.push(`Via: ${preview.account} (${preview.smtpHost})`);
  lines.push(`Save to Sent: ${preview.saveToSent ? "yes" : "no"}`);
  lines.push(`\n${message.text}`);
  return lines.join("\n");
}

/**
 * @param {"Reply" | "Message"} noun
 * @param {OutgoingSent} result
 * @returns {string}
 */
export function formatOutgoingSentText(noun, result) {
  const lines = [
    `${noun} sent from ${result.message.from} to ${addressList(result.message.to)} via ${result.account} (Message-ID: ${result.messageId})`,
  ];
  if (result.rejected.length > 0) lines.push(`⚠ Rejected recipients: ${result.rejected.join(", ")}`);
  const saved = result.savedToSent;
  if (saved.status === "saved") lines.push(`Saved to ${saved.mailbox}.`);
  if (saved.status === "skipped") lines.push(`Not saved to Sent: ${saved.reason}.`);
  if (saved.status === "failed") {
    lines.push(`⚠ The message was sent, but saving it to Sent failed: ${saved.error}. Do not resend.`);
  }
  return lines.join("\n");
}

/**
 * @param {OutgoingSent} result
 * @returns {Object}
 */
export function buildOutgoingSentJson(result) {
  return {
    sent: result.sent,
    messageId: result.messageId,
    from: result.message.from,
    account: result.account,
    accepted: result.accepted,
    rejected: result.rejected,
    savedToSent: result.savedToSent,
  };
}

/**
 * @param {"Reply" | "Message"} noun
 * @returns {(json: boolean, result: OutgoingPreview | OutgoingSent) => string}
 */
function createOutgoingFormatter(noun) {
  return (json, result) => {
    if ("dryRun" in result) {
      return formatOutput(json, result, formatOutgoingPreviewText(noun, result));
    }
    return formatOutput(json, buildOutgoingSentJson(result), formatOutgoingSentText(noun, result));
  };
}

export const formatReplyOutput = createOutgoingFormatter("Reply");
export const formatSendOutput = createOutgoingFormatter("Message");
