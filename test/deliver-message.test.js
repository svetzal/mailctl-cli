import { describe, expect, it, mock } from "bun:test";
import { composeMessage, deliverMessage, findSentMailbox, redactSecret } from "../src/deliver-message.js";
import { makeMailFake, makeSendingAccounts } from "./helpers.js";

const message = {
  from: "me@work.test",
  to: ["friend@example.com"],
  bcc: ["quiet@example.com"],
  subject: "Status",
  text: "All good.",
};

/** @param {ReturnType<typeof makeMailFake>} fake */
function depsFrom(fake) {
  return { smtpGateway: fake.smtpGateway, forEachAccount: fake.forEachAccount, listMailboxes: fake.listMailboxes };
}

describe("composeMessage", () => {
  it("leaves Bcc out of the transmitted message", async () => {
    const { raw } = await composeMessage(message);

    expect(raw.toString()).not.toContain("quiet@example.com");
  });

  it("keeps Bcc in the Sent copy", async () => {
    const { sentCopy } = await composeMessage(message);

    expect(sentCopy.toString()).toContain("Bcc: quiet@example.com");
  });

  it("gives the Sent copy the same Message-ID as the transmitted message", async () => {
    const { sentCopy, messageId } = await composeMessage(message);

    expect(sentCopy.toString()).toContain(`Message-ID: ${messageId}`);
  });
});

describe("composeMessage with malformed addresses", () => {
  it("reports a malformed recipient next to a valid one", async () => {
    const { refusedRecipients } = await composeMessage({ ...message, cc: ["jane@example.com Jane"] });

    expect(refusedRecipients).toEqual(["jane@example.com Jane"]);
  });

  it("refuses a message without any valid recipient", async () => {
    await expect(composeMessage({ ...message, to: ["jane@example.com Jane"], bcc: undefined })).rejects.toMatchObject({
      code: "EENVELOPE",
      message: 'No valid recipient address: "jane@example.com Jane"',
    });
  });

  it("refuses a malformed sender", async () => {
    await expect(composeMessage({ ...message, from: "me@work.test Me" })).rejects.toMatchObject({
      code: "EENVELOPE",
      message: 'Invalid sender "me@work.test Me"',
    });
  });
});

describe("findSentMailbox", () => {
  it("finds the mailbox flagged \\Sent whatever its name", () => {
    expect(findSentMailbox([{ path: "INBOX" }, { path: "Sent Messages", specialUse: "\\Sent" }])).toBe("Sent Messages");
  });
});

describe("redactSecret", () => {
  it("replaces every occurrence of the secret", () => {
    expect(redactSecret("bad pw hunter2 / hunter2", "hunter2")).toBe("bad pw [redacted] / [redacted]");
  });
});

describe("deliverMessage", () => {
  it("reports malformed recipients as rejected along with those the server rejected", async () => {
    const fake = makeMailFake();
    fake.smtpGateway.sendRaw.mockImplementation(async () => ({ accepted: [], rejected: ["friend@example.com"] }));
    const result = await deliverMessage(
      makeSendingAccounts().work,
      { ...message, cc: ["jane@example.com Jane"] },
      depsFrom(fake),
    );

    expect(result.rejected).toEqual(["friend@example.com", "jane@example.com Jane"]);
  });

  it("does not send when no recipient is a valid address", async () => {
    const fake = makeMailFake();
    await deliverMessage(
      makeSendingAccounts().work,
      { ...message, to: ["jane@example.com Jane"], bcc: undefined },
      depsFrom(fake),
    ).catch(() => {});

    expect(fake.smtpGateway.sendRaw).not.toHaveBeenCalled();
  });

  it("appends the Sent copy marked \\Seen", async () => {
    const fake = makeMailFake();
    await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake));

    expect(fake.appended[0].flags).toEqual(["\\Seen"]);
  });

  it("appends after the send, not before", async () => {
    const fake = makeMailFake();
    /** @type {string[]} */
    const order = [];
    fake.smtpGateway.sendRaw.mockImplementation(async () => {
      order.push("send");
      return { accepted: [], rejected: [] };
    });
    fake.client.append.mockImplementation(async () => {
      order.push("append");
    });
    await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake));

    expect(order).toEqual(["send", "append"]);
  });

  it("does not append when the send fails", async () => {
    const fake = makeMailFake({ sendError: new Error("550 relay denied") });
    await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake)).catch(() => {});

    expect(fake.client.append).not.toHaveBeenCalled();
  });

  it("names the SMTP server in a send failure", async () => {
    const fake = makeMailFake({ sendError: new Error("535 auth failed") });

    await expect(deliverMessage(makeSendingAccounts().work, message, depsFrom(fake))).rejects.toThrow(
      "Send failed via mail.work.test: 535 auth failed",
    );
  });

  it("keeps the error code of a send failure", async () => {
    const err = /** @type {Error & { code?: string }} */ (new Error("535 auth failed"));
    err.code = "EAUTH";
    const fake = makeMailFake({ sendError: err });

    await expect(deliverMessage(makeSendingAccounts().work, message, depsFrom(fake))).rejects.toMatchObject({
      code: "EAUTH",
    });
  });

  it("redacts the password from a send failure", async () => {
    const fake = makeMailFake({ sendError: new Error("rejected credentials work-secret-pw") });
    const error = await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake)).catch((e) => e);

    expect(error.message).not.toContain("work-secret-pw");
  });

  it("reports the send as succeeded when the APPEND fails", async () => {
    const fake = makeMailFake({ appendError: new Error("NO [OVERQUOTA]") });
    const result = await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake));

    expect(result).toMatchObject({ sent: true, savedToSent: { status: "failed", error: "NO [OVERQUOTA]" } });
  });

  it("sends exactly once when the APPEND fails", async () => {
    const fake = makeMailFake({ appendError: new Error("NO [OVERQUOTA]") });
    await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake));

    expect(fake.smtpGateway.sendRaw).toHaveBeenCalledTimes(1);
  });

  it("redacts the password from an APPEND failure", async () => {
    const fake = makeMailFake({ appendError: new Error("login work-secret-pw refused") });
    const result = await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake));

    expect(JSON.stringify(result)).not.toContain("work-secret-pw");
  });

  it("reports a failed save when the account has no \\Sent mailbox", async () => {
    const fake = makeMailFake({ sentMailbox: null });
    const result = await deliverMessage(makeSendingAccounts().work, message, depsFrom(fake));

    expect(result.savedToSent.status).toBe("failed");
  });

  it("reports a failed save when IMAP cannot connect", async () => {
    const fake = makeMailFake();
    const deps = {
      ...depsFrom(fake),
      forEachAccount: mock(async () => ({ accountFailures: [{ account: "Work", error: "ECONNREFUSED" }] })),
    };
    const result = await deliverMessage(makeSendingAccounts().work, message, deps);

    expect(result.savedToSent).toEqual({ status: "failed", error: "IMAP connect failed: ECONNREFUSED" });
  });

  it("skips the Sent copy when saveToSent is false", async () => {
    const fake = makeMailFake();
    const result = await deliverMessage(makeSendingAccounts().gmail, message, depsFrom(fake));

    expect(result.savedToSent.status).toBe("skipped");
  });
});
