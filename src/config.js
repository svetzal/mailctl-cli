import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { debug } from "./debug.js";
import { validateConfig } from "./validate-json.js";

const DEFAULT_CONFIG_PATH = join(homedir(), ".config", "mailctl", "config.json");

/** @type {Object|null|undefined} */
let cachedConfig;

/**
 * A minimal filesystem interface used by loadConfig.
 * @typedef {{ readJson: (path: string) => unknown }} ConfigFs
 */

/**
 * The real filesystem implementation used when no mock is injected.
 * @type {ConfigFs}
 */
const realFs = {
  readJson(path) {
    return JSON.parse(readFileSync(path, "utf-8"));
  },
};

/**
 * Load the mailctl config file from ~/.config/mailctl/config.json.
 * Caches the result after first read.
 *
 * @param {ConfigFs} [fs] - optional filesystem gateway (defaults to real fs)
 * @param {string} [configPath] - optional path override (defaults to ~/.config/mailctl/config.json)
 * @returns {Object|null} validated config or null if not found
 */
export function loadConfig(fs = realFs, configPath = DEFAULT_CONFIG_PATH) {
  if (cachedConfig !== undefined) return cachedConfig;
  let raw;
  try {
    raw = fs.readJson(configPath);
  } catch (err) {
    // Config file missing or unreadable — return null
    debug("config", "config file unreadable, using null", err);
    cachedConfig = null;
    return cachedConfig;
  }
  // Validate shape; ValidationError propagates to the caller rather than being silenced
  cachedConfig = validateConfig(raw);
  return cachedConfig;
}

/**
 * Reset the cached config (useful for testing).
 * @returns {void}
 */
export function resetConfigCache() {
  cachedConfig = undefined;
}

/**
 * Get the accounts array from config.json.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {Array<{prefix: string, name: string, user?: string, keychainService?: string, host?: string, port?: number, fromAddresses?: string[], smtp?: {host: string, port: number, secure?: boolean, saveToSent?: boolean}}>}
 */
export function getConfigAccounts(config = loadConfig()) {
  return config?.accounts ?? [];
}

/**
 * Get self-addressed email addresses (for forwarded email detection).
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {string[]}
 */
export function getConfigSelfAddresses(config = loadConfig()) {
  return config?.selfAddresses ?? [];
}

/**
 * Get invoice number blocklist.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {string[]}
 */
export function getConfigInvoiceBlocklist(config = loadConfig()) {
  return config?.invoiceBlocklist ?? [];
}

/**
 * Get vendor address → display name map.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {Record<string, string>}
 */
export function getConfigVendorAddressMap(config = loadConfig()) {
  return config?.vendorAddressMap ?? {};
}

/**
 * Get vendor domain → display name map.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {Record<string, string>}
 */
export function getConfigVendorDomainMap(config = loadConfig()) {
  return config?.vendorDomainMap ?? {};
}

/**
 * Get SMTP config for an account by name (case-insensitive match).
 * @param {string} accountName
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {{ host: string, port: number, secure?: boolean, saveToSent?: boolean } | null}
 */
export function getConfigSmtp(accountName, config = loadConfig()) {
  const accounts = getConfigAccounts(config);
  const lower = accountName.toLowerCase();
  const acct = accounts.find((a) => a.name?.toLowerCase() === lower || a.prefix?.toLowerCase() === lower);
  return acct?.smtp ?? null;
}

/**
 * Get the From address used when a command is not given --from.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {string|undefined}
 */
export function getConfigDefaultFrom(config = loadConfig()) {
  return config?.defaultFrom;
}

/**
 * Get Canadian merchant domains.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @returns {string[]}
 */
export function getConfigCanadianDomains(config = loadConfig()) {
  return config?.canadianDomains ?? [];
}

/**
 * Get the download directory for receipt PDFs.
 * @param {Object|null} [config] - optional pre-loaded config (loads from disk when omitted)
 * @param {string} [homeDir] - optional home directory override (defaults to os.homedir())
 * @returns {string}
 */
export function getConfigDownloadDir(config = loadConfig(), homeDir = homedir()) {
  const dir = config?.downloadDir;
  if (dir) {
    return dir.replace(/^~/, homeDir);
  }
  return join(homeDir, "mailctl-receipts");
}
