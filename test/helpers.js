import { mock } from "bun:test";

/**
 * Creates a mock IMAP mailbox lock with a mocked release function.
 * Universal across all tests that interact with IMAP mailbox locking.
 */
export function makeLock() {
  return { release: mock(() => {}) };
}

/**
 * Creates a base test account object. Override individual fields as needed.
 * For SMTP-capable accounts (e.g., reply-command), pass smtp in overrides.
 */
export function makeAccount(overrides = {}) {
  return { name: "Test Account", user: "user@test.com", ...overrides };
}

/**
 * Creates a standard forEachAccount mock that calls fn with the given client and account.
 * This is the most common pattern across all command orchestrator tests.
 */
export function makeForEachAccount(client, account) {
  return mock(async (_accounts, fn) => {
    await fn(client, account);
  });
}

/**
 * Creates a standard listMailboxes mock returning INBOX and Sent by default.
 * Override the mailbox list by passing a custom array.
 */
export function makeListMailboxes(mailboxes = [{ path: "INBOX" }, { path: "Sent" }]) {
  return mock(() => Promise.resolve(mailboxes));
}

/**
 * Accounts with distinct sending identities, for send and reply tests.
 * Each password is unique so tests can assert it never reaches output.
 */
export function makeSendingAccounts() {
  return {
    icloud: {
      name: "iCloud",
      user: "me@icloud.test",
      pass: "icloud-secret-pw",
      fromAddresses: ["stacey@custom.test", "me@icloud.test"],
      smtp: { host: "smtp.icloud.test", port: 587, secure: false },
    },
    work: {
      name: "Work",
      user: "me@work.test",
      pass: "work-secret-pw",
      fromAddresses: ["me@work.test", "hello@work.test"],
      smtp: { host: "mail.work.test", port: 465, secure: true, saveToSent: true },
    },
    gmail: {
      name: "Gmail",
      user: "me@gmail.test",
      pass: "gmail-secret-pw",
      smtp: { host: "smtp.gmail.test", port: 465, secure: true, saveToSent: false },
    },
  };
}

/**
 * In-memory IMAP and SMTP doubles for send/reply orchestration tests.
 * `forEachAccount` visits each given account with one shared client, the way
 * the real helper visits each account with its own connection.
 *
 * @param {{ sentMailbox?: string | null, appendError?: Error, sendError?: Error, rawEmail?: Buffer }} [opts]
 */
export function makeMailFake({
  sentMailbox = "Sent Items",
  appendError,
  sendError,
  rawEmail = Buffer.from("raw"),
} = {}) {
  /** @type {Array<{ account: string, mailbox: string, content: Buffer, flags: string[] }>} */
  const appended = [];
  /** @type {Array<{ account: Object, envelope: Object, raw: Buffer }>} */
  const sends = [];
  let currentAccount = /** @type {any} */ (null);

  const client = {
    getMailboxLock: mock(() => Promise.resolve(makeLock())),
    search: mock(() => Promise.resolve([42])),
    download: mock(() => ({
      content: (async function* () {
        yield rawEmail;
      })(),
    })),
    append: mock(async (mailbox, content, flags) => {
      if (appendError) throw appendError;
      appended.push({ account: currentAccount.name, mailbox, content, flags });
    }),
  };

  const forEachAccount = mock(async (accounts, fn) => {
    for (const account of accounts) {
      currentAccount = account;
      await fn(client, account);
    }
    return { accountFailures: [] };
  });

  const mailboxes = [{ path: "INBOX", specialUse: "\\Inbox" }];
  if (sentMailbox) mailboxes.push({ path: sentMailbox, specialUse: "\\Sent" });
  const listMailboxes = mock(() => Promise.resolve(mailboxes));

  const smtpGateway = {
    sendRaw: mock(async (account, envelope, raw) => {
      if (sendError) throw sendError;
      sends.push({ account, envelope, raw });
      return { accepted: envelope.to, rejected: /** @type {string[]} */ ([]) };
    }),
  };

  return { client, forEachAccount, listMailboxes, smtpGateway, appended, sends };
}
