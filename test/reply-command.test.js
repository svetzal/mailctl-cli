import { describe, expect, it, mock } from "bun:test";
import { replyCommand } from "../src/commands/reply-command.js";
import { makeMailFake, makeSendingAccounts } from "./helpers.js";

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeParsedEmail(overrides = {}) {
  return {
    from: { text: "Alice <alice@example.com>" },
    to: { value: [{ address: "someone-else@example.com" }] },
    replyTo: null,
    subject: "Hello world",
    messageId: "<msg-1@example.com>",
    headers: new Map(),
    text: "Original body text.",
    html: null,
    date: new Date("2025-01-15"),
    ...overrides,
  };
}

/**
 * @param {Object} [overrides]
 * @param {{ parsed?: Object, fake?: ReturnType<typeof makeMailFake> }} [setup]
 */
function makeDeps(overrides = {}, { parsed = makeParsedEmail(), fake = makeMailFake() } = {}) {
  const { icloud, work, gmail } = makeSendingAccounts();
  const accounts = [icloud, work, gmail];
  const deps = {
    targetAccounts: accounts,
    accounts,
    defaultFrom: "stacey@custom.test",
    forEachAccount: fake.forEachAccount,
    listMailboxes: fake.listMailboxes,
    simpleParser: mock(() => Promise.resolve(parsed)),
    fsGateway: { readText: mock(() => "Message from file") },
    smtpGateway: fake.smtpGateway,
    editorGateway: { editTempFile: mock(() => "Message from editor") },
    confirmGateway: { confirm: mock(() => Promise.resolve("y")) },
    ...overrides,
  };
  return { deps, fake };
}

/** @param {Promise<unknown>} promise */
async function run(promise) {
  return /** @type {any} */ (await promise);
}

// ── replyCommand ───────────────────────────────────────────────────────────────

describe("replyCommand", () => {
  describe("input validation", () => {
    it("throws when no message source is provided", async () => {
      const { deps } = makeDeps();
      await expect(replyCommand("42", {}, deps)).rejects.toThrow(
        "Provide --message, --message-file, or --edit to compose a reply.",
      );
    });

    it("throws when UID is not found in any account", async () => {
      const { deps } = makeDeps({ forEachAccount: mock(async () => ({ accountFailures: [] })) });
      await expect(replyCommand("99", { message: "hello" }, deps)).rejects.toThrow(
        "Could not find UID 99 in any account.",
      );
    });

    it("refuses a --from address that no account owns", async () => {
      const { deps } = makeDeps();
      await expect(replyCommand("42", { message: "hi", from: "stranger@nowhere.test" }, deps)).rejects.toThrow(
        "No configured account can send as stranger@nowhere.test",
      );
    });

    it("refuses when the owning account has no smtp section", async () => {
      const { icloud } = makeSendingAccounts();
      const noSmtp = { ...icloud, smtp: undefined };
      const { deps } = makeDeps({ accounts: [noSmtp], targetAccounts: [noSmtp] });
      await expect(replyCommand("42", { message: "hi" }, deps)).rejects.toThrow(
        'Account "iCloud" owns stacey@custom.test but has no smtp section',
      );
    });
  });

  describe("choosing the From address", () => {
    it("replies from the owned address the original was sent to", async () => {
      const parsed = makeParsedEmail({ to: { value: [{ address: "Hello@Work.test" }] } });
      const { deps } = makeDeps({}, { parsed });

      const result = await run(replyCommand("42", { message: "Reply" }, deps));

      expect(result.message.from).toBe("hello@work.test");
    });

    it("sends through the account that owns that address, not the one holding the original", async () => {
      const parsed = makeParsedEmail({ to: { value: [{ address: "hello@work.test" }] } });
      const { deps, fake } = makeDeps({}, { parsed });

      await replyCommand("42", { message: "Reply" }, deps);

      expect(fake.sends[0].account.name).toBe("Work");
    });

    it("prefers a Delivered-To header over the To list", async () => {
      const parsed = makeParsedEmail({
        headers: new Map([["delivered-to", "me@icloud.test"]]),
        to: { value: [{ address: "hello@work.test" }] },
      });
      const { deps } = makeDeps({}, { parsed });

      const result = await run(replyCommand("42", { message: "Reply", dryRun: true }, deps));

      expect(result.message.from).toBe("me@icloud.test");
    });

    it("falls back to the configured default From when no recipient is ours", async () => {
      const { deps } = makeDeps();

      const result = await run(replyCommand("42", { message: "Reply", dryRun: true }, deps));

      expect(result.message.from).toBe("stacey@custom.test");
    });

    it("falls back to the found account's login when there is no default From", async () => {
      const { deps } = makeDeps({ defaultFrom: undefined });

      const result = await run(replyCommand("42", { message: "Reply", dryRun: true }, deps));

      expect(result.message.from).toBe("me@icloud.test");
    });

    it("uses --from when given", async () => {
      const { deps } = makeDeps();

      const result = await run(replyCommand("42", { message: "Reply", from: "me@work.test", dryRun: true }, deps));

      expect(result.account).toBe("Work");
    });
  });

  describe("composing the reply", () => {
    it("addresses the reply to the original sender", async () => {
      const { deps } = makeDeps();
      const result = await run(replyCommand("42", { message: "Reply" }, deps));

      expect(result.message.to).toBe("Alice <alice@example.com>");
    });

    it("prepends Re: to subject when not already present", async () => {
      const { deps } = makeDeps();
      const result = await run(replyCommand("42", { message: "Reply" }, deps));

      expect(result.message.subject).toBe("Re: Hello world");
    });

    it("does not double-prepend Re: when subject already starts with Re:", async () => {
      const { deps } = makeDeps({}, { parsed: makeParsedEmail({ subject: "Re: Hello world" }) });
      const result = await run(replyCommand("42", { message: "Reply" }, deps));

      expect(result.message.subject).toBe("Re: Hello world");
    });

    it("threads the reply with In-Reply-To in the transmitted message", async () => {
      const { deps, fake } = makeDeps();
      await replyCommand("42", { message: "Reply" }, deps);

      expect(fake.sends[0].raw.toString()).toContain("In-Reply-To: <msg-1@example.com>");
    });

    it("includes CC when --cc is set", async () => {
      const { deps } = makeDeps();
      const result = await run(replyCommand("42", { message: "Reply", cc: "bob@example.com" }, deps));

      expect(result.message.cc).toBe("bob@example.com");
    });

    it("omits CC when --cc is not set", async () => {
      const { deps } = makeDeps();
      const result = await run(replyCommand("42", { message: "Reply" }, deps));

      expect(result.message.cc).toBeUndefined();
    });
  });

  describe("sending", () => {
    it("reports the send as succeeded", async () => {
      const { deps } = makeDeps();
      const result = await run(replyCommand("42", { message: "Hello back!" }, deps));

      expect(result.sent).toBe(true);
    });

    it("files a copy in the sending account's Sent mailbox", async () => {
      const { deps, fake } = makeDeps();
      await replyCommand("42", { message: "Hello back!" }, deps);

      expect(fake.appended.map((a) => `${a.account}:${a.mailbox}`)).toEqual(["iCloud:Sent Items"]);
    });
  });

  describe("--message-file", () => {
    it("puts the trimmed file content in the reply body", async () => {
      const { deps } = makeDeps();
      deps.fsGateway.readText = mock(() => "  File message  ");
      const result = await run(replyCommand("42", { messageFile: "/tmp/msg.txt" }, deps));

      expect(result.message.text).toStartWith("File message\n");
    });
  });

  describe("--edit", () => {
    it("opens the editor once", async () => {
      const { deps } = makeDeps();
      await replyCommand("42", { edit: true }, deps);

      expect(deps.editorGateway.editTempFile).toHaveBeenCalledTimes(1);
    });

    it("throws when editor produces empty content", async () => {
      const { deps } = makeDeps();
      deps.editorGateway.editTempFile = mock(() => "# Just a comment\n# Another comment");

      await expect(replyCommand("42", { edit: true }, deps)).rejects.toThrow("Empty reply — aborting.");
    });

    it("prompts for confirmation before sending", async () => {
      const { deps } = makeDeps();
      await replyCommand("42", { edit: true }, deps);

      expect(deps.confirmGateway.confirm).toHaveBeenCalledTimes(1);
    });

    it("returns aborted result when user declines confirmation", async () => {
      const { deps } = makeDeps({ confirmGateway: { confirm: mock(() => Promise.resolve("n")) } });
      const result = await run(replyCommand("42", { edit: true }, deps));

      expect(result.aborted).toBe(true);
    });

    it("does not send when the user declines confirmation", async () => {
      const { deps, fake } = makeDeps({ confirmGateway: { confirm: mock(() => Promise.resolve("n")) } });
      await replyCommand("42", { edit: true }, deps);

      expect(fake.smtpGateway.sendRaw).not.toHaveBeenCalled();
    });

    it("skips confirmation when --yes is set", async () => {
      const { deps } = makeDeps();
      await replyCommand("42", { edit: true, yes: true }, deps);

      expect(deps.confirmGateway.confirm).not.toHaveBeenCalled();
    });

    it("skips confirmation in preview", async () => {
      const { deps } = makeDeps();
      await replyCommand("42", { edit: true, dryRun: true }, deps);

      expect(deps.confirmGateway.confirm).not.toHaveBeenCalled();
    });
  });

  describe("preview", () => {
    it("returns the composed message and route", async () => {
      const { deps } = makeDeps();
      const result = await run(replyCommand("42", { message: "Preview", dryRun: true }, deps));

      expect(result).toMatchObject({ dryRun: true, account: "iCloud", smtpHost: "smtp.icloud.test:587" });
    });

    it("never sends", async () => {
      const { deps, fake } = makeDeps();
      await replyCommand("42", { message: "Preview", dryRun: true }, deps);

      expect(fake.smtpGateway.sendRaw).not.toHaveBeenCalled();
    });

    it("never writes to the Sent mailbox", async () => {
      const { deps, fake } = makeDeps();
      await replyCommand("42", { message: "Preview", dryRun: true }, deps);

      expect(fake.appended).toEqual([]);
    });
  });

  describe("finding the original", () => {
    it("stops after the UID is found in the first account", async () => {
      const { deps } = makeDeps();
      await replyCommand("42", { message: "Reply", dryRun: true }, deps);

      expect(deps.simpleParser).toHaveBeenCalledTimes(1);
    });
  });
});
