import { describe, expect, it } from "bun:test";
import {
  buildFlagJson,
  buildOutgoingSentJson,
  formatFlagText,
  formatMoveText,
  formatOutgoingPreviewText,
  formatOutgoingSentText,
  formatReplyOutput,
  formatSendOutput,
} from "../src/format-mutation.js";

// ── format-move ───────────────────────────────────────────────────────────────

describe("formatMoveText", () => {
  describe("formats a single account move summary", () => {
    const text = formatMoveText({ moved: 3, failed: 0, skipped: 0 });

    it("shows moved count", () => {
      expect(text).toContain("3 moved");
    });

    it("shows failed count", () => {
      expect(text).toContain("0 failed");
    });

    it("shows skipped count", () => {
      expect(text).toContain("0 skipped");
    });
  });

  describe("formats a multi-account move summary with failures", () => {
    const text = formatMoveText({ moved: 5, failed: 2, skipped: 0 });

    it("shows moved count", () => {
      expect(text).toContain("5 moved");
    });

    it("shows failed count", () => {
      expect(text).toContain("2 failed");
    });
  });

  describe("formats a result with all messages skipped", () => {
    const text = formatMoveText({ moved: 0, failed: 0, skipped: 4 });

    it("shows moved count", () => {
      expect(text).toContain("0 moved");
    });

    it("shows skipped count", () => {
      expect(text).toContain("4 skipped");
    });
  });
});

// ── format-flag ───────────────────────────────────────────────────────────────

function makeStats(overrides = {}) {
  return { flagged: 1, failed: 0, skipped: 0, ...overrides };
}

describe("formatFlagText", () => {
  it("uses singular 'UID' label for a single UID", () => {
    const result = formatFlagText(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("UID 42");
  });

  it("uses plural 'UIDs' label for multiple UIDs", () => {
    const result = formatFlagText(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42, 43],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("UIDs 42,43");
  });

  it("shows [DRY RUN] prefix when dryRun is true", () => {
    const result = formatFlagText(makeStats({ flagged: 0, skipped: 1 }), [
      {
        status: "skipped",
        dryRun: true,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("[DRY RUN]");
  });

  it("shows 'Flagged' prefix when not a dry run", () => {
    const result = formatFlagText(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("Flagged");
  });

  it("shows added flags with + prefix", () => {
    const result = formatFlagText(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("+\\Seen");
  });

  it("shows removed flags with - prefix", () => {
    const result = formatFlagText(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: [],
        removed: ["\\Seen"],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("-\\Seen");
  });

  it("produces multiple lines for multiple results", () => {
    const result = formatFlagText(makeStats({ flagged: 2 }), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
      {
        status: "flagged",
        dryRun: false,
        uids: [99],
        added: ["\\Flagged"],
        removed: [],
        account: "Gmail",
        mailbox: "INBOX",
      },
    ]);

    expect(result).toContain("\n");
  });

  it("shows error line for failed results", () => {
    const result = formatFlagText(makeStats({ flagged: 0, failed: 1 }), [
      { status: "failed", account: "test", uids: [42], error: 'Account "test" not found.' },
    ]);

    expect(result).toContain("Error (test):");
  });

  it("includes summary line with counts", () => {
    const result = formatFlagText(makeStats({ flagged: 2, failed: 1 }), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
      { status: "failed", account: "test", uids: [99], error: "Not found" },
    ]);

    expect(result).toContain("Summary:");
  });
});

describe("buildFlagJson", () => {
  it("includes flagged count in output", () => {
    const result = buildFlagJson(makeStats({ flagged: 2 }), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result.flagged).toBe(2);
  });

  it("includes failed count in output", () => {
    const result = buildFlagJson(makeStats({ failed: 1 }), []);

    expect(result.failed).toBe(1);
  });

  it("includes results array", () => {
    const result = buildFlagJson(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result.results).toHaveLength(1);
  });

  it("preserves per-item fields in results", () => {
    const result = buildFlagJson(makeStats(), [
      {
        status: "flagged",
        dryRun: false,
        uids: [42],
        added: ["\\Seen"],
        removed: [],
        account: "iCloud",
        mailbox: "INBOX",
      },
    ]);

    expect(result.results[0].uids).toEqual([42]);
  });

  it("includes failed result in results array", () => {
    const result = buildFlagJson(makeStats({ flagged: 0, failed: 1 }), [
      { status: "failed", account: "test", uids: [42], error: "Account not found" },
    ]);

    expect(result.results[0].status).toBe("failed");
  });

  it("returns one results entry per account group", () => {
    const result = buildFlagJson(makeStats({ flagged: 2 }), [
      { status: "flagged", dryRun: false, uids: [42], added: [], removed: [], account: "iCloud", mailbox: "INBOX" },
      { status: "flagged", dryRun: false, uids: [99], added: [], removed: [], account: "Gmail", mailbox: "INBOX" },
    ]);

    expect(result.results).toHaveLength(2);
  });
});

// ── format-send / format-reply ────────────────────────────────────────────────

const baseMessage = {
  from: "me@example.com",
  to: "them@example.com",
  subject: "Re: Hello",
  text: "Thank you for your message.",
  inReplyTo: "<original-id@example.com>",
  references: "<original-id@example.com>",
};

/** @param {Object} [overrides] */
function makePreview(overrides = {}) {
  return {
    dryRun: /** @type {true} */ (true),
    account: "Mojility",
    smtpHost: "mail.example.com:465",
    saveToSent: true,
    message: baseMessage,
    ...overrides,
  };
}

/** @param {Object} [overrides] */
function makeSent(overrides = {}) {
  return {
    sent: /** @type {true} */ (true),
    messageId: "<sent-id@example.com>",
    accepted: ["them@example.com"],
    rejected: [],
    account: "Mojility",
    savedToSent: /** @type {any} */ ({ status: "saved", mailbox: "Sent Items" }),
    message: baseMessage,
    ...overrides,
  };
}

describe("formatOutgoingPreviewText", () => {
  it("names what is being composed", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview())).toContain("--- Dry Run: Composed Reply ---");
  });

  it("shows the From address", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview())).toContain("From: me@example.com");
  });

  it("joins a list of To addresses", () => {
    const preview = makePreview({ message: { ...baseMessage, to: ["a@example.com", "b@example.com"] } });

    expect(formatOutgoingPreviewText("Message", preview)).toContain("To: a@example.com, b@example.com");
  });

  it("shows In-Reply-To for a reply", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview())).toContain("In-Reply-To: <original-id@example.com>");
  });

  it("shows the account and SMTP server the message will leave through", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview())).toContain("Via: Mojility (mail.example.com:465)");
  });

  it("says whether a copy will be saved to Sent", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview({ saveToSent: false }))).toContain("Save to Sent: no");
  });

  it("shows BCC when present", () => {
    const preview = makePreview({ message: { ...baseMessage, bcc: ["hidden@example.com"] } });

    expect(formatOutgoingPreviewText("Message", preview)).toContain("BCC: hidden@example.com");
  });

  it("omits CC line when cc is undefined", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview())).not.toContain("CC:");
  });

  it("lists attachments with their size", () => {
    const preview = makePreview({ message: { ...baseMessage, attachments: [{ filename: "a.pdf", size: 2048 }] } });

    expect(formatOutgoingPreviewText("Message", preview)).toContain("Attachment: a.pdf (2 KB)");
  });

  it("shows the body text", () => {
    expect(formatOutgoingPreviewText("Reply", makePreview())).toContain("Thank you for your message.");
  });
});

describe("formatOutgoingSentText", () => {
  it("names the sending account and Message-ID", () => {
    expect(formatOutgoingSentText("Message", makeSent())).toContain("via Mojility (Message-ID: <sent-id@example.com>)");
  });

  it("reports the Sent mailbox the copy went to", () => {
    expect(formatOutgoingSentText("Message", makeSent())).toContain("Saved to Sent Items.");
  });

  it("explains a skipped Sent copy", () => {
    const result = makeSent({ savedToSent: { status: "skipped", reason: 'saveToSent is off for account "Gmail"' } });

    expect(formatOutgoingSentText("Message", result)).toContain(
      'Not saved to Sent: saveToSent is off for account "Gmail"',
    );
  });

  it("says the message was sent and must not be resent when saving fails", () => {
    const result = makeSent({ savedToSent: { status: "failed", error: "APPEND refused" } });

    expect(formatOutgoingSentText("Message", result)).toContain(
      "The message was sent, but saving it to Sent failed: APPEND refused. Do not resend.",
    );
  });

  it("warns about rejected recipients", () => {
    expect(formatOutgoingSentText("Message", makeSent({ rejected: ["x@example.com"] }))).toContain(
      "Rejected recipients: x@example.com",
    );
  });
});

describe("buildOutgoingSentJson", () => {
  it("reports the Sent-copy outcome", () => {
    const result = buildOutgoingSentJson(makeSent({ savedToSent: { status: "failed", error: "boom" } }));

    expect(result).toMatchObject({ sent: true, savedToSent: { status: "failed", error: "boom" } });
  });

  it("names the From address and account", () => {
    expect(buildOutgoingSentJson(makeSent())).toMatchObject({ from: "me@example.com", account: "Mojility" });
  });
});

describe("formatSendOutput and formatReplyOutput", () => {
  it("return the whole preview in JSON mode", () => {
    expect(JSON.parse(formatSendOutput(true, makePreview()))).toMatchObject({ dryRun: true, account: "Mojility" });
  });

  it("return preview text in text mode", () => {
    expect(formatReplyOutput(false, makePreview())).toContain("Composed Reply");
  });

  it("return sent JSON in JSON mode", () => {
    expect(JSON.parse(formatSendOutput(true, makeSent())).messageId).toBe("<sent-id@example.com>");
  });

  it("return sent text in text mode", () => {
    expect(formatSendOutput(false, makeSent())).toStartWith("Message sent from me@example.com to them@example.com");
  });
});
