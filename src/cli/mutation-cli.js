import { Command } from "commander";
import { simpleParser } from "mailparser";
import { collectValues, emitPlanHint, resolveCommandContext, resolvePlanApply } from "../cli-helpers.js";
import { flagCommand } from "../commands/flag-command.js";
import { moveCommand } from "../commands/move-command.js";
import { replyCommand } from "../commands/reply-command.js";
import { sendCommand } from "../commands/send-command.js";
import { getConfigDefaultFrom } from "../config.js";
import { formatFlagOutput, formatMoveOutput, formatReplyOutput, formatSendOutput } from "../format-mutation.js";
import { ConfirmGateway } from "../gateways/confirm-gateway.js";
import { EditorGateway } from "../gateways/editor-gateway.js";
import { FileSystemGateway } from "../gateways/fs-gateway.js";
import { SmtpGateway } from "../gateways/smtp-gateway.js";
import { forEachAccount, listMailboxes } from "../imap-client.js";

/**
 * @typedef {Object} MutationCliDeps
 * @property {Function} moveCommand
 * @property {Function} flagCommand
 * @property {Function} replyCommand
 * @property {Function} sendCommand
 * @property {Function} formatMoveOutput
 * @property {Function} formatFlagOutput
 * @property {Function} formatReplyOutput
 * @property {Function} formatSendOutput
 * @property {() => string|undefined} getDefaultFrom
 * @property {Function} forEachAccount
 * @property {Function} listMailboxes
 * @property {Function} simpleParser
 * @property {Object} _fs
 * @property {Object} smtpGateway
 * @property {Object} editorGateway
 * @property {Object} confirmGateway
 */

/** @type {MutationCliDeps} */
export const mutationDeps = {
  moveCommand,
  flagCommand,
  replyCommand,
  sendCommand,
  formatMoveOutput,
  formatFlagOutput,
  formatReplyOutput,
  formatSendOutput,
  getDefaultFrom: () => getConfigDefaultFrom(),
  forEachAccount,
  listMailboxes,
  simpleParser,
  _fs: new FileSystemGateway(),
  smtpGateway: new SmtpGateway(),
  editorGateway: new EditorGateway(),
  confirmGateway: new ConfirmGateway(),
};

/**
 * Register the mutating message commands: move, flag, reply, send.
 * All commands default to preview mode; pass `--apply` to execute.
 *
 * Adding a new mutating command means editing this file only.
 *
 * @param {import("commander").Command} program
 * @param {import("../cli-context.js").CliContext} ctx
 * @param {MutationCliDeps} [deps]
 */
export function registerMutationCommands(program, ctx, deps = mutationDeps) {
  const { wrapAction, mutating, contextDeps } = ctx;

  mutating(
    program
      .command("move")
      .description("Move emails by UID to a specified IMAP folder [Mutates with --apply]")
      .argument("<uids...>", "message UIDs (space or comma-separated; prefix with account: if --account omitted)")
      .requiredOption("--to <folder>", "destination IMAP folder (e.g. Junk, [Gmail]/Spam, Archive)")
      .option("--mailbox <source>", "source mailbox to move from", "INBOX"),
  ).action(
    wrapAction(async (uids, opts) => {
      const { json, account, accounts } = resolveCommandContext(opts, contextDeps);
      const applied = resolvePlanApply(opts);

      const result = await deps.moveCommand(uids, opts, {
        accounts,
        account: account || null,
        forEachAccount: deps.forEachAccount,
        listMailboxes: deps.listMailboxes,
      });

      console.log(deps.formatMoveOutput(json, result.stats, result.results));
      emitPlanHint(applied, json);

      return result;
    }),
  );

  mutating(
    program
      .command("flag")
      .description("Set or clear flags on messages (read, unread, star, unstar) [Mutates with --apply]")
      .argument("<uids...>", "message UIDs (space or comma-separated; prefix with account: if --account omitted)")
      .option("--read", "mark as read (add \\Seen)")
      .option("--unread", "mark as unread (remove \\Seen)")
      .option("--star", "add star/flag (add \\Flagged)")
      .option("--unstar", "remove star/flag (remove \\Flagged)")
      .option("--mailbox <path>", "mailbox containing the messages (auto-detects if omitted)"),
  ).action(
    wrapAction(async (uids, opts) => {
      const { json, account, accounts } = resolveCommandContext(opts, contextDeps);
      const applied = resolvePlanApply(opts);

      const result = await deps.flagCommand(uids, opts, {
        accounts,
        account: account || null,
        forEachAccount: deps.forEachAccount,
        listMailboxes: deps.listMailboxes,
      });

      console.log(deps.formatFlagOutput(json, result.stats, result.results));
      emitPlanHint(applied, json);

      return result;
    }),
  );

  mutating(
    program
      .command("reply")
      .description("Reply to an email by UID via SMTP [Mutates with --apply]")
      .argument("<uid>", "message UID to reply to")
      .option("--message <text>", "reply message text (inline)")
      .option("--message-file <path>", "read reply text from a file")
      .option("--edit", "open $EDITOR to compose the reply", false)
      .option("--mailbox <path>", "mailbox containing the message (auto-detects if omitted)")
      .option("--cc <addresses>", "CC recipients (comma-separated)")
      .option("--from <address>", "send as this address (default: the address the original was sent to, if ours)")
      .option("-y, --yes", "skip confirmation when using --edit --apply", false),
  ).action(
    wrapAction(async (uid, opts) => {
      const { json, accounts, targetAccounts } = resolveCommandContext(opts, contextDeps);
      const applied = resolvePlanApply(opts);

      const replyDeps = {
        targetAccounts,
        accounts,
        defaultFrom: deps.getDefaultFrom(),
        forEachAccount: deps.forEachAccount,
        listMailboxes: deps.listMailboxes,
        simpleParser: deps.simpleParser,
        fsGateway: deps._fs,
        smtpGateway: deps.smtpGateway,
        editorGateway: deps.editorGateway,
        confirmGateway: deps.confirmGateway,
      };
      const result = await deps.replyCommand(uid, opts, replyDeps);
      if ("aborted" in result) return void console.error("Aborted.");
      console.log(deps.formatReplyOutput(json, result));
      emitPlanHint(applied, json);

      return result;
    }),
  );

  mutating(
    program
      .command("send")
      .description("Send a new message from one of your own addresses via SMTP [Mutates with --apply]")
      .option("--to <addresses>", "recipient (repeatable or comma-separated)", collectValues, [])
      .option("--cc <addresses>", "CC recipient (repeatable or comma-separated)", collectValues, [])
      .option("--bcc <addresses>", "BCC recipient (repeatable or comma-separated)", collectValues, [])
      .requiredOption("--subject <text>", "subject line")
      .option("--from <address>", "send as this address (default: defaultFrom in config.json)")
      .option("--message <text>", "message text (inline)")
      .option("--message-file <path>", "read message text from a file")
      .option("--edit", "open $EDITOR to compose the message", false)
      .option(
        "--attach <path>",
        "attach a file (repeatable)",
        (/** @type {string} */ path, /** @type {string[]} */ previous) => previous.concat(path),
        [],
      )
      .option("-y, --yes", "skip confirmation when using --edit --apply", false),
  ).action(
    wrapAction(async (opts) => {
      const { json, account, accounts } = resolveCommandContext(opts, contextDeps);
      const applied = resolvePlanApply(opts);

      const result = await deps.sendCommand(opts, {
        accounts,
        accountFilter: account,
        defaultFrom: deps.getDefaultFrom(),
        fsGateway: deps._fs,
        smtpGateway: deps.smtpGateway,
        editorGateway: deps.editorGateway,
        confirmGateway: deps.confirmGateway,
        forEachAccount: deps.forEachAccount,
        listMailboxes: deps.listMailboxes,
      });
      if ("aborted" in result) return void console.error("Aborted.");
      console.log(deps.formatSendOutput(json, result));
      emitPlanHint(applied, json);

      return result;
    }),
  );
}
