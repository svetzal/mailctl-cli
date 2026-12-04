import { afterEach, describe, expect, it, mock } from "bun:test";

// ── helpers ───────────────────────────────────────────────────────────────────

/** @param {{ sendMailFn?: Function }} [opts] */
function makeSmtp({ sendMailFn } = {}) {
  const transportConfig = { captured: null };
  const closedTransport = { closed: false };
  const resolvedSendMail = sendMailFn ?? (async () => ({ accepted: ["to@test.com"], rejected: [] }));

  mock.module("nodemailer", () => ({
    createTransport: (config) => {
      transportConfig.captured = config;
      closedTransport.closed = false;
      return {
        sendMail: resolvedSendMail,
        close: () => {
          closedTransport.closed = true;
        },
      };
    },
  }));

  const { SmtpGateway } = require("../../src/gateways/smtp-gateway.js");
  return { gateway: new SmtpGateway(), transportConfig, closedTransport };
}

function baseAccount(smtpOverrides = {}) {
  return {
    user: "sender@test.com",
    pass: "password",
    smtp: { host: "smtp.test.com", port: 587, ...smtpOverrides },
  };
}

const envelope = { from: "f@test.com", to: ["t@test.com"] };
const raw = Buffer.from("From: f@test.com\r\n\r\nHello");

afterEach(() => {
  mock.restore();
});

// ── sendRaw ───────────────────────────────────────────────────────────────────

describe("SmtpGateway sendRaw", () => {
  it("requires STARTTLS when the port is not implicit TLS", async () => {
    const { gateway, transportConfig } = makeSmtp();

    await gateway.sendRaw(baseAccount(), envelope, raw);

    expect(/** @type {any} */ (transportConfig.captured).requireTLS).toBe(true);
  });

  it("does not demand STARTTLS on an implicit-TLS port", async () => {
    const { gateway, transportConfig } = makeSmtp();

    await gateway.sendRaw(baseAccount({ port: 465, secure: true }), envelope, raw);

    expect(/** @type {any} */ (transportConfig.captured).requireTLS).toBe(false);
  });

  it("normalizes undefined accepted to empty array", async () => {
    const { gateway } = makeSmtp({ sendMailFn: async () => ({ accepted: undefined }) });

    const result = await gateway.sendRaw(baseAccount(), envelope, raw);

    expect(result.accepted).toEqual([]);
  });

  it("throws when sendMail throws", async () => {
    const { gateway } = makeSmtp({
      sendMailFn: async () => {
        throw new Error("SMTP failure");
      },
    });

    await expect(gateway.sendRaw(baseAccount(), envelope, raw)).rejects.toThrow("SMTP failure");
  });

  it("closes transport even when sendMail throws", async () => {
    const { gateway, closedTransport } = makeSmtp({
      sendMailFn: async () => {
        throw new Error("SMTP failure");
      },
    });

    await gateway.sendRaw(baseAccount(), envelope, raw).catch(() => {});

    expect(closedTransport.closed).toBe(true);
  });
});
