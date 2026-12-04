/**
 * Body text for an outgoing message, from --message, --message-file or --edit.
 * Shared by `send` and `reply` so both accept the same three sources.
 */
import { resolve } from "node:path";
import { parseEditorContent } from "../reply.js";

/**
 * @typedef {Object} MessageTextDeps
 * @property {{ readText(path: string): string }} fsGateway
 * @property {{ editTempFile(content: string): string }} editorGateway
 * @property {{ confirm(prompt: string): Promise<string> }} confirmGateway
 */

/**
 * @param {{ message?: string, messageFile?: string, edit?: boolean }} opts
 * @param {"reply" | "message"} noun - names the thing being composed in errors and prompts
 * @throws {Error} when no source is given
 */
export function requireMessageSource(opts, noun) {
  if (!opts.message && !opts.messageFile && !opts.edit) {
    throw new Error(`Provide --message, --message-file, or --edit to compose a ${noun}.`);
  }
}

/**
 * Returns null when the user declines the send confirmation after editing.
 *
 * @param {{ message?: string, messageFile?: string, edit?: boolean, yes?: boolean, dryRun?: boolean }} opts
 * @param {"reply" | "message"} noun
 * @param {() => string} buildTemplate - editor template, built only for --edit
 * @param {MessageTextDeps} deps
 * @returns {Promise<string | null>}
 */
export async function resolveMessageText(opts, noun, buildTemplate, deps) {
  requireMessageSource(opts, noun);

  if (opts.message) return opts.message;
  if (opts.messageFile) return deps.fsGateway.readText(resolve(opts.messageFile)).trim();

  const text = parseEditorContent(deps.editorGateway.editTempFile(buildTemplate()));
  if (!text) throw new Error(`Empty ${noun} — aborting.`);
  if (!opts.yes && !opts.dryRun) {
    const answer = await deps.confirmGateway.confirm(`Send this ${noun}? [y/N] `);
    if (answer.toLowerCase() !== "y") return null;
  }
  return text;
}
