/**
 * Which configured account may send as which From address.
 *
 * An account owns the addresses in its `fromAddresses` list, or only its
 * login `user` when the list is absent. Sending always goes through the SMTP
 * server of the account that owns the From address, because a custom-domain
 * address only passes DKIM and DMARC when it leaves through the provider that
 * signs for that domain.
 */

/**
 * @typedef {Object} SendingAccount
 * @property {string} name
 * @property {string} user
 * @property {string} [pass]
 * @property {string[]} [fromAddresses]
 * @property {{ host: string, port: number, secure?: boolean, saveToSent?: boolean } | null} [smtp]
 */

/**
 * Error raised when no configured account can send as the requested address,
 * or the owning account cannot send at all. `code` lets `--json` callers branch.
 */
export class SendingIdentityError extends Error {
  /**
   * @param {string} message
   * @param {"UNOWNED_FROM" | "NO_SMTP" | "NO_FROM" | "ACCOUNT_MISMATCH"} code
   */
  constructor(message, code) {
    super(message);
    this.name = "SendingIdentityError";
    this.code = code;
  }
}

/**
 * @param {string} address
 * @returns {string}
 */
export function normalizeAddress(address) {
  return address.trim().toLowerCase();
}

/**
 * @param {SendingAccount} account
 * @returns {string[]}
 */
export function ownedAddresses(account) {
  return account.fromAddresses ?? (account.user ? [account.user] : []);
}

/**
 * @param {SendingAccount[]} accounts
 * @param {string} address
 * @returns {SendingAccount | undefined}
 */
export function findOwningAccount(accounts, address) {
  const wanted = normalizeAddress(address);
  return accounts.find((account) => ownedAddresses(account).some((owned) => normalizeAddress(owned) === wanted));
}

/**
 * @param {string | undefined} explicitFrom - the --from option
 * @param {string | undefined} defaultFrom - config.json `defaultFrom`
 * @returns {string}
 * @throws {SendingIdentityError} when neither is set
 */
export function resolveFromAddress(explicitFrom, defaultFrom) {
  const from = explicitFrom ?? defaultFrom;
  if (!from) {
    throw new SendingIdentityError("No From address. Pass --from or set defaultFrom in config.json.", "NO_FROM");
  }
  return from;
}

/**
 * @param {SendingAccount[]} accounts
 * @param {string} from
 * @param {string} [accountFilter] - the global --account option, when given
 * @returns {SendingAccount & { smtp: { host: string, port: number, secure?: boolean, saveToSent?: boolean } }}
 * @throws {SendingIdentityError} when no account owns `from`, the owner has no smtp section,
 *   or the owner is not the account named by --account
 */
export function resolveSendingAccount(accounts, from, accountFilter) {
  const account = findOwningAccount(accounts, from);
  if (!account) {
    throw new SendingIdentityError(
      `No configured account can send as ${from}. Add it to an account's fromAddresses in config.json.`,
      "UNOWNED_FROM",
    );
  }
  if (accountFilter && account.name.toLowerCase() !== accountFilter.toLowerCase()) {
    throw new SendingIdentityError(
      `${from} belongs to account "${account.name}", not "${accountFilter}". Drop --account or pick a From address that "${accountFilter}" owns.`,
      "ACCOUNT_MISMATCH",
    );
  }
  if (!account.smtp) {
    throw new SendingIdentityError(
      `Account "${account.name}" owns ${from} but has no smtp section in config.json.`,
      "NO_SMTP",
    );
  }
  return /** @type {any} */ (account);
}

/**
 * Addresses the original message was delivered to, in preference order:
 * explicit envelope headers first, then To, then Cc.
 *
 * @param {Object} original - parsed email (from mailparser)
 * @returns {string[]}
 */
function recipientAddresses(original) {
  const headerValues = ["delivered-to", "x-original-to"].flatMap((name) => {
    const value = original.headers?.get?.(name);
    if (!value) return [];
    return (Array.isArray(value) ? value : [value]).map(String);
  });
  const listed = [original.to, original.cc].flatMap((field) =>
    (Array.isArray(field) ? field : field ? [field] : []).flatMap((entry) =>
      (entry.value ?? []).map((/** @type {{ address?: string }} */ v) => v.address ?? ""),
    ),
  );
  return [...headerValues, ...listed].filter(Boolean);
}

/**
 * Pick the From address for a reply: the address the original was sent to when
 * one of our accounts owns it, otherwise the configured default.
 *
 * @param {Object} original - parsed email (from mailparser)
 * @param {SendingAccount[]} accounts
 * @param {string | undefined} defaultFrom
 * @returns {string | undefined}
 */
export function chooseReplyFrom(original, accounts, defaultFrom) {
  for (const address of recipientAddresses(original)) {
    const owner = findOwningAccount(accounts, address);
    if (owner) {
      return ownedAddresses(owner).find((owned) => normalizeAddress(owned) === normalizeAddress(address));
    }
  }
  return defaultFrom;
}
