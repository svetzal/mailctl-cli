import { describe, expect, it } from "bun:test";
import { decodeSecretProtocol, encodeSecretProtocol, validateAccounts } from "../src/secrets-protocol.js";

// `secrets push --config` carries account metadata between hosts. Both ends run
// this module, so the round trip below is the contract: a 2.1 sender's sending
// fields must decode on a 2.1 receiver, and a pre-2.1 payload must still decode.

const baseAccount = {
  prefix: "WORK",
  name: "Work",
  user: "me@work.test",
  host: "imap.work.test",
  port: 993,
  keychainService: "newt-work-imap",
};

const sendingAccount = {
  ...baseAccount,
  fromAddresses: ["me@work.test", "hello@work.test"],
  smtp: { host: "mail.work.test", port: 465, secure: true, saveToSent: true },
};

const entries = [{ name: "newt-work-imap", value: "pw" }];

describe("secrets protocol account metadata", () => {
  it("round-trips an account with From addresses and saveToSent", () => {
    const decoded = decodeSecretProtocol(encodeSecretProtocol(entries, [sendingAccount]));

    expect(decoded.accounts).toEqual([sendingAccount]);
  });

  it("still decodes an account without sending fields", () => {
    const decoded = decodeSecretProtocol(encodeSecretProtocol(entries, [baseAccount]));

    expect(decoded.accounts).toEqual([baseAccount]);
  });

  it("rejects a From address list that is not all non-empty strings", () => {
    expect(() => validateAccounts([{ ...sendingAccount, fromAddresses: ["ok@work.test", ""] }])).toThrow(
      "Invalid From addresses.",
    );
  });

  it("rejects a non-boolean saveToSent", () => {
    const smtp = { ...sendingAccount.smtp, saveToSent: "yes" };
    expect(() => validateAccounts([{ ...sendingAccount, smtp }])).toThrow("Invalid SMTP metadata.");
  });
});
