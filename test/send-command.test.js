import { describe, expect, it, mock } from "bun:test";
import { simpleParser } from "mailparser";
import { sendCommand } from "../src/commands/send-command.js";
import { makeFakeFs } from "./fake-fs.js";
import { makeMailFake, makeSendingAccounts } from "./helpers.js";

/**
 * @param {Object} [overrides]
 * @param {ReturnType<typeof makeMailFake>} [fake]
 */
function makeDeps(overrides = {}, fake = makeMailFake()) {
  const { icloud, work, gmail } = makeSendingAccounts();
  const fsGateway = makeFakeFs();
  fsGateway.writeFile("/work/invoice.pdf", Buffer.from("%PDF-1.7 fake"));
  fsGateway.writeFile("/work/notes.txt", "Body from a file\n");
  const deps = {
    accounts: [icloud, work, gmail],
    defaultFrom: "stacey@custom.test",
    fsGateway,
    smtpGateway: fake.smtpGateway,
    editorGateway: { editTempFile: mock(() => "# From: x\nTyped in the editor") },
    confirmGateway: { confirm: mock(() => Promise.resolve("y")) },
    forEachAccount: fake.forEachAccount,
    listMailboxes: fake.listMailboxes,
    ...overrides,
  };
  return { deps, fake };
}

/** @param {Object} [overrides] */
function makeOpts(overrides = {}) {
  return { to: ["friend@example.com"], subject: "Hello", message: "Hi there", dryRun: false, ...overrides };
}

/** @param {Promise<unknown>} promise */
async function run(promise) {
  return /** @type {any} */ (await promise);
}

describe("sendCommand", () => {
  describe("validation", () => {
    it("requires at least one --to", async () => {
      const { deps } = makeDeps();
      await expect(sendCommand(makeOpts({ to: [] }), deps)).rejects.toThrow(
        "Provide at least one recipient with --to.",
      );
    });

    it("requires a message source", async () => {
      const { deps } = makeDeps();
      await expect(sendCommand(makeOpts({ message: undefined }), deps)).rejects.toThrow(
        "Provide --message, --message-file, or --edit to compose a message.",
      );
    });

    it("refuses a --from address that no account owns", async () => {
      const { deps } = makeDeps();
      await expect(sendCommand(makeOpts({ from: "ceo@bigcorp.test" }), deps)).rejects.toMatchObject({
        code: "UNOWNED_FROM",
      });
    });

    it("does not send when the From address is refused", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ from: "ceo@bigcorp.test" }), deps).catch(() => {});

      expect(fake.smtpGateway.sendRaw).not.toHaveBeenCalled();
    });

    it("requires a From address when there is no default", async () => {
      const { deps } = makeDeps({ defaultFrom: undefined });
      await expect(sendCommand(makeOpts(), deps)).rejects.toThrow(
        "No From address. Pass --from or set defaultFrom in config.json.",
      );
    });

    it("refuses a From address that belongs to an account other than --account", async () => {
      const { deps } = makeDeps({ accountFilter: "Work" });
      await expect(sendCommand(makeOpts(), deps)).rejects.toMatchObject({ code: "ACCOUNT_MISMATCH" });
    });
  });

  describe("account selection", () => {
    it("sends the default From through the account that owns it", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts(), deps);

      expect(fake.sends[0].account.smtp.host).toBe("smtp.icloud.test");
    });

    it("sends an explicit --from through its owning account", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ from: "hello@work.test" }), deps);

      expect(fake.sends[0].account.name).toBe("Work");
    });

    it("matches the From address case-insensitively", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ from: "Hello@WORK.test" }), deps);

      expect(fake.sends[0].account.name).toBe("Work");
    });

    it("treats an account's login as owned when it lists no fromAddresses", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ from: "me@gmail.test" }), deps);

      expect(fake.sends[0].account.name).toBe("Gmail");
    });
  });

  describe("preview", () => {
    it("shows the route without sending", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts({ dryRun: true }), deps));

      expect(result).toMatchObject({ dryRun: true, account: "iCloud", smtpHost: "smtp.icloud.test:587" });
    });

    it("never calls SMTP", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ dryRun: true }), deps);

      expect(fake.smtpGateway.sendRaw).not.toHaveBeenCalled();
    });

    it("never writes to the Sent mailbox", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ dryRun: true }), deps);

      expect(fake.forEachAccount).not.toHaveBeenCalled();
    });

    it("summarizes attachments by name and size", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts({ dryRun: true, attach: ["/work/invoice.pdf"] }), deps));

      expect(result.message.attachments).toEqual([{ filename: "invoice.pdf", size: 13 }]);
    });

    it("reports that a Gmail send will not be saved to Sent", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts({ dryRun: true, from: "me@gmail.test" }), deps));

      expect(result.saveToSent).toBe(false);
    });
  });

  describe("message content", () => {
    it("reads the body from --message-file", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts({ message: undefined, messageFile: "/work/notes.txt" }), deps));

      expect(result.message.text).toBe("Body from a file");
    });

    it("strips editor comment lines from an --edit body", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts({ message: undefined, edit: true }), deps));

      expect(result.message.text).toBe("Typed in the editor");
    });

    it("returns aborted when the edited message is not confirmed", async () => {
      const { deps } = makeDeps({ confirmGateway: { confirm: mock(() => Promise.resolve("n")) } });
      const result = await run(sendCommand(makeOpts({ message: undefined, edit: true }), deps));

      expect(result).toEqual({ aborted: true });
    });

    it("transmits each attachment", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ attach: ["/work/invoice.pdf", "/work/notes.txt"] }), deps);
      const parsed = await simpleParser(fake.sends[0].raw);

      expect(parsed.attachments.map((a) => a.filename)).toEqual(["invoice.pdf", "notes.txt"]);
    });

    it("fails before sending when an attachment is missing", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ attach: ["/work/missing.pdf"] }), deps).catch(() => {});

      expect(fake.smtpGateway.sendRaw).not.toHaveBeenCalled();
    });

    it("delivers to Cc and Bcc recipients", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ cc: ["c@example.com"], bcc: ["b@example.com"] }), deps);

      expect(fake.sends[0].envelope.to).toEqual(["friend@example.com", "c@example.com", "b@example.com"]);
    });
  });

  describe("after sending", () => {
    it("files the copy in the sending account's Sent mailbox", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts({ from: "me@work.test" }), deps));

      expect(result.savedToSent).toEqual({ status: "saved", mailbox: "Sent Items" });
    });

    it("skips the Sent copy for an account whose server files one itself", async () => {
      const { deps, fake } = makeDeps();
      await sendCommand(makeOpts({ from: "me@gmail.test" }), deps);

      expect(fake.appended).toEqual([]);
    });

    it("leaves passwords out of the result", async () => {
      const { deps } = makeDeps();
      const result = await run(sendCommand(makeOpts(), deps));

      expect(JSON.stringify(result)).not.toContain("secret-pw");
    });
  });
});
