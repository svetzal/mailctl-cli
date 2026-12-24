# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Changed

- Upgraded Mojentic from 3.0.0 to 4.0.0. Receipt extraction now uses OpenAI's Responses API. If `OPENAI_API_ENDPOINT` points to another server, that server must support the Responses API.
- Upgraded `cmx-core` from 0.5.0 to 0.6.0. `mailctl init` now leaves the installed skill copies and the cmx lock files as they were when an install fails partway. The installer APIs that `init` uses keep the same signatures, so no source changes were needed.
- Upgraded `cmx-core` from 0.6.0 to 0.8.0. `mailctl init` now refuses to overwrite an installed skill whose `SKILL.md` declares a newer version, even when no cmx lock file tracks that copy; `--force` still downgrades it. Platforms that read the same skills directory, such as `.agents/skills`, now share what their lock files record about the copy in it. The installer APIs that `init` uses keep the same signatures, so no source changes were needed.
- Upgraded `cmx-core` from 0.8.0 to 0.9.0. `mailctl init` now ignores a cmx lock entry for an agent named `mailctl` when it decides what to do with the skill. The installer APIs that `init` uses keep the same signatures, so no source changes were needed.
- Upgraded `nodemailer` from 10.6.11 to 11.1.0, which no longer repairs malformed addresses such as `jane@example.com Jane`. `send` and `reply` now list a malformed recipient under `rejected` and send to the valid ones. If the sender is malformed, or no recipient is valid, nothing is sent and the command fails with code `EENVELOPE`. Previews do not check addresses.

### Fixed

- AI receipt extraction works again. OpenAI retired `gpt-5-mini`, so every extraction fell back to pattern matching without a message. `mailctl` now uses `gpt-6-luna`.

### Security

- Added a `domutils` `^4.1.2` override. It moves the copy that `mailparser` pulls in from 3.2.2 to 4.1.2, which fixes six denial-of-service advisories (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr, GHSA-qx47-vpjg-465w, GHSA-f3vc-4w2g-4762, GHSA-5pwf-qwq7-cwxj, GHSA-pvqx-4ghw-x6gp). Remove the override once `mailparser` uses an `htmlparser2` release that requires a fixed `domutils`.

## [2.1.0] - 2026-12-04

### Added

- **`send` composes a new message** from one of your own addresses: `--to`, `--cc`, `--bcc` (repeatable or comma-separated), `--subject`, the body from `--message`, `--message-file` or `--edit`, repeatable `--attach <path>`, `--from <address>` and `--json`. It previews by default and sends only with `--apply`. A `--from` address that no account owns is refused with `UNOWNED_FROM`.
- **Per-account sending identities.** An account lists the addresses it may send as in `fromAddresses` (default: its `user`). A message leaves through the SMTP server of the account that owns its From address, so a custom domain that only one provider signs for passes DKIM and DMARC. A top-level `defaultFrom` sets the From address when `--from` is absent.
- **Sent copies.** After a successful send, the message is appended to the sending account's `\Sent` mailbox with `\Seen`, Bcc header included. `smtp.saveToSent: false` turns this off for servers that file their own copy (Gmail). If the send succeeds and the save fails, the result reports `sent: true` with `savedToSent.status: "failed"`, the text output says not to resend, and the exit status stays 0 so a retrying caller does not send twice.
- `reply --from <address>`.

### Changed

- **`reply` works end to end.** It now replies from the address the original was sent to (Delivered-To, X-Original-To, To, then Cc) when one of your accounts owns it, otherwise from `defaultFrom`, and sends through the account that owns that address rather than the account where the original was found. Its preview shows the account and SMTP server it will use, and its `--json` result adds `from`, `account`, `rejected` and `savedToSent`.
- SMTP on a port without implicit TLS now requires STARTTLS before authenticating.
- `config.json` validation checks `fromAddresses`, the `smtp` section and `defaultFrom` when present. `secrets push --config` carries `fromAddresses` and `smtp.saveToSent`; a receiving host on 2.0.x rejects such a payload, so upgrade it first.
- SMTP and IMAP error text from a send is scrubbed of the account password before it reaches output.

## [2.0.2] - 2026-12-03

### Fixed

- **`secrets set --apply` and `secrets import --apply` work on macOS again.** The write path drove `SecKeychainFindGenericPassword`, `SecKeychainAddGenericPassword` and `SecKeychainItemModifyAttributesAndData` through the JXA bridge, which does not pass `NSData.bytes` as a pointer: the find call returned `errSecParam` (-50) for existing and missing items alike, so every write reported `failed`, and a direct add stored the text `[object Ref]` as the service and account. Writes now send one `add-generic-password -U -a mailctl -s <service> -X <hex> <keychain>` command to `/usr/bin/security -i` on stdin. The secret is hex-encoded, so it never reaches argv and the interactive parser never sees its quotes or backslashes. `-U` keeps create-or-update semantics, and account `mailctl` matches existing items.
- **macOS refuses secrets that the read path cannot return unchanged.** `security find-generic-password -w` prints a value verbatim only when it is printable ASCII and prints hex otherwise, and the read path trims. A value with a newline (including the one `echo` adds), a tab, a non-ASCII character or a leading or trailing space now fails with the `MAC_SECRET_CHARACTERS` diagnostic, and nothing is stored. A value too long for one `security -i` line (4096 characters, about 1,800 bytes of secret) fails with `MAC_SECRET_TOO_LONG`; a longer line would be split into separate commands.
- **macOS writes refuse a missing Newt keychain file.** `security -i` silently writes to the login keychain when the named keychain file does not exist.

### Changed

- Upgraded `mojentic` from 2.1.0 to 3.0.0. The receipt-extraction calls (`OpenAIGateway`, `LlmBroker`, `generateObject`, `isOk`, `Message`) keep the same signatures, so no source changes were needed.
- Upgraded `cmx-core` from 0.4.0 to 0.5.0. The release only adds `planForPlatform()` to the installers; `SkillInstaller.plan()`/`apply()` and the other APIs `mailctl init` uses are unchanged, so no source changes were needed.

## [2.0.1] - 2026-10-02

### Fixed

- **`secrets list`, `push` and `import` no longer reject a configuration that has an account without a `user`.** The runtime has always skipped such an account (it cannot log in), but the 2.0.0 secrets validator required `user` on every account and failed the whole command with the generic "Secret operation rejected" message. `user` is now optional and still validated when present, and an account without one contributes no expected secret names, so `secrets list` does not report its secrets as missing.

## [2.0.0] - 2026-10-02

### Added

- Added `secrets list`, `set`, `rm`, `push`, and `import` with JSON outcomes, preview-by-default mutations, hidden prompt or exact stdin input, expected password/OAuth2/OpenAI names, one SSH login-shell replication session, strict optional non-secret account metadata and a versioned JSON-line protocol. Terminal import, unknown versions and malformed records fail before effects. Per-name failures are sanitized and exit nonzero.
- Linux uses privileged TPM2-only encryption/decryption through noninteractive sudo on every supported systemd version (250+), following the binding 2026-10-02 owner policy. Ciphertext returns over stdout and is written atomically at 0600 in a 0700 directory. TPM2-only user-mode provisioning remains deferred; no weaker fallback is used.
- `secrets set` and `secrets rm` now name three input mistakes exactly (a value piped without `--stdin`, `--stdin` on a terminal, an empty value) instead of the general "Secret operation rejected" message. Each message is a fixed string, so no input or secret can reach the terminal through it.
- Replaced `bin/store-gmail-cred`'s secret-bearing argv with the hidden-prompt secrets command. Added Linux installation, sudoers and real-host verification documentation in `docs/linux-secret-store.md`.

- **`search --include-junk`**, and a stderr note whenever a default search skipped a junk folder: `Not searched: <account> junk folder <path> (add --include-junk to search it)`. The junk folder was always excluded from `search`, silently; on accounts where a screening service files it under an underscore-prefixed parent (`_lma-shield/spam`) this hid an AWS support-case notification for four days. The exclusion stays the default, but it is now visible, and one flag lifts it. `--mailbox` still targets any folder explicitly, including junk.

### Changed

- macOS unlock and write operations transport secrets through stdin to native Security APIs instead of secret-bearing argv. Newt keychain location, login-keychain unlock source, service names, OAuth2 precedence and environment discovery are preserved. Secret-bearing subprocess diagnostics are sanitized before CLI output.

- **BREAKING: commands now exit non-zero when any operational failure occurred, even if the overall command otherwise "completed."** Previously, a total IMAP account outage during `search`/`inbox`/`contacts`/`folders` printed an empty result and exited 0 — indistinguishable from "no matches." Per-account connect failures now surface as `accountFailures` in the result (and, in `--json` mode, in the payload), a `⚠` warning prints in text mode, and the process exits 1. `move`/`flag` now fold connect failures into `stats.failed` the same way they already fold per-UID failures. `receipts extract`'s `download`, `reprocess`, and `--list-vendors` modes previously only checked `stats.errors`/`stats.timedOut` for the `download` mode and silently ignored search failures and dedup-index load failures elsewhere; all three modes now escalate consistently via a shared `src/exit-status.js` contract. Scripts that previously treated exit 0 as "ran clean" should now check the exit code instead of (or in addition to) parsing stdout/stderr for warnings.
- **Consolidated per-command month-lookback defaults into `src/receipt-defaults.js`.** Each of `scan` (12), `sort` (24), `download` (24), and `extract` (12) previously had its default declared three times — once in the CLI option, once in the command orchestrator, once in the library function — with no single place to change it. All three layers now import from the shared constants.
- **PDF content hashing now goes through the single `contentHash()` helper** (`src/receipts/receipt-decisions.js`) everywhere; `src/receipts/receipt-output-tree.js` previously computed the same SHA-256 digest inline in two places that had to stay in sync for PDF dedup to work correctly.
- **The `receipts extract` run summary is now rendered in exactly one place** (`formatDownloadReceiptsText()`), instead of also being narrated mid-run by a `download-summary` progress event that had drifted from the final formatter (missing `skipped`, `skippedEmpty`, and `timedOut`). A non-JSON `extract` run now prints one summary block, not two.
- **Extracted a shared receipt-search core** (`src/receipts/receipt-mailbox-search.js`) used by both `scanForReceipts` and `searchMailboxForReceipts`, which previously reimplemented the same lock/search-terms/UID-dedup/fetch-envelopes/tally-failures algorithm independently and had drifted on programmer-error escalation. `scanForReceipts` now escalates programmer errors (bare `TypeError`/`ReferenceError`/`RangeError`/`SyntaxError`) instead of swallowing them as ordinary search/fetch failures, matching `searchMailboxForReceipts`'s existing behavior. No change to command output or the public `{ results, failures }` shape.
- **Deduplicated several small pieces of drifted knowledge:** the `Account "X" not found.` and `No accounts configured…` error messages now each have a single home in `src/cli-helpers.js` (`accountNotFoundMessage()`, `NO_ACCOUNTS_CONFIGURED_MESSAGE`) instead of four and two independently-typed copies; the `--json` account-failure envelope rule (`{ [key]: payload, accountFailures }` vs. object-merge) used by `search`/`folders`/`inbox`/`contacts` is now one function (`attachAccountFailures()` in `src/format-mail.js`); filename truncation across vendor-name and receipt-basename derivation now shares one token-boundary rule (`truncateAtTokenBoundary()` in `src/truncate-name.js`, previously four independently-drifted regexes with three different boundary characters) and one forbidden-character set (`FILENAME_FORBIDDEN_PATTERN` in `src/receipts/receipt-vendor-name.js`, previously two sets that disagreed on commas).
- **Removed a dead 42-event (and 9-event) typedef/union layer** (`DownloadReceiptsEvent`, `DownloadEvent`, and the per-event `@typedef` blocks backing them) that existed solely to feed `AppEvent` in `src/event-types.js`, which had zero consumers. `src/download-event-factories.js` and `src/receipts/download-receipts-event-factories.js` now export a single `downloadEvents` / `receiptEvents` factory map each instead of a long individually-named destructured export list, so adding a new event is one `TABLE` entry with no companion typedef, union, or export-list edit. No behavior change — same event objects, same renderers.

- **Updated dependencies to their latest versions:** `imapflow` 1.7.8 → 2.0.6, `nodemailer` 9.1.1 → 10.0.10, and `cmx-core` 0.3.0 → 0.4.0. The two major bumps are packaging/tooling changes, not API changes: both `imapflow` and `nodemailer` were rewritten in TypeScript, now ship ESM + CJS builds with their own generated type declarations, and now require Node.js 20+ (mailctl ships as a Bun-compiled binary, and both upstreams explicitly support Bun, so the engine floor has no effect here). Every IMAP and SMTP call mailctl makes is unchanged, including XOAUTH2 for Microsoft 365. The one visible effect is that `imapflow`'s generated types are more honest than its old hand-written ones: `client.search()` is now correctly typed as possibly returning `undefined` (it always could, when no mailbox is selected), so `ImapGateway.search()`'s JSDoc was widened to match. All call sites already guarded for a falsy result, so there is no behavior change.
- **Raised the `ip-address` override floor from `^10.7.0` to `^10.7.2`.** The override exists as a security floor (it was originally added to pin past the `ip-address` SSRF advisories) and is pulled in transitively by `socks` via `imapflow`. The pin held resolution at 10.7.0 even though newer patches were published; the floor now tracks the latest patch. No direct dependency of mailctl changed, and `bun audit` reports no known vulnerabilities.
- **Updated dependencies:** `imapflow` 2.0.7 → 2.1.0, `mailparser` 3.9.28 → 3.9.29, and `nodemailer` 10.0.10 → 10.0.11. All three are lockfile-only moves within the existing version constraints. The one code-visible effect is another round of `imapflow` type honesty: `client.download()` is now typed as returning either a download object or a not-found object whose `content` is `undefined` (it always could, when the UID or body part does not exist), so `ImapGateway.download()`'s JSDoc was widened to `{ content?: AsyncIterable<Buffer> }` to match. No behavior change.

### Fixed

- **`scan`, `sort`, and `download` no longer exclude messages received earlier today.** They previously computed their lookback date inline with unnormalized `new Date()` arithmetic; a message that arrived at, say, 8am today could fall just outside the `--months` window computed later the same day. All three now route through `monthsAgo()` (`src/parse-date.js`), which normalizes to local midnight, matching `receipts extract`'s existing behavior.
- **`listReceiptVendors()` (the `--list-vendors` library entry point) now defaults to a 12-month lookback, not 3.** Its only caller (`receipts extract --list-vendors`) has always passed 12 explicitly, so the 3-month library default was dead unless the function was called directly — but it was wrong, and is now corrected to match.

## [1.3.0] - 2026-07-07

### Changed

- **`init` now installs the companion skill across every cmx-managed agent platform, not just Claude.** Skill installation is delegated to [`cmx-core`](https://www.npmjs.com/package/cmx-core), which resolves target platforms from `~/.config/context-mixer/config.json` (`platforms: [...]`) — falling back to any platform with an existing cmx lockfile, then to `claude`. On a typical setup with `claude`, `codex`, and `hermes` managed, a single `mailctl init` now lands the skill in all three (`~/.claude/skills`, `~/.agents/skills`, `~/.hermes/skills`). Output is per-platform, showing what happened on each (installed / updated / up to date / skipped).
- **Version stamping and the newer-install guard are now owned by cmx-core's lockfiles** rather than mailctl's own frontmatter field. cmx-core reconciles `metadata.version` in the installed `SKILL.md` from the binary version and tracks per-platform state (version + checksum) in `cmx-lock*.json`, giving idempotent re-runs and drift detection. The old `mailctl-version:` frontmatter marker is gone.
- **`init` registers mailctl as a managed cmx source** (`bundled:mailctl`), so `cmx` sees the bundled skill and can update it alongside other managed artifacts.
- `--local` now installs into the current project's platform directories (via cmx scope) rather than a single `.claude/` dir.

## [1.2.0] - 2026-07-06

### Changed

- **Receipt commands are now grouped under a `receipts` noun:** `receipts scan`, `receipts classify`, `receipts import-classifications`, `receipts sort`, `receipts download`, and `receipts extract` (the last was `download-receipts`). This resolves the two overlapping top-level "download" verbs. The pre-1.2 top-level names all still work as hidden aliases, so existing scripts and muscle memory keep working.
- **BREAKING (safe-by-default): mutating commands now preview by default and require `--apply` to execute.** `sort`, `download`, `download-receipts`, `move`, `flag`, and `reply` no longer act on their first run — they show what *would* happen and print a hint to re-run with `--apply`. The workflow is now: run the command, read the plan, re-run the same command with `--apply`. The legacy `-n, --dry-run` flag is still accepted (hidden) and, since preview is the default, is now redundant; it forces preview even alongside `--apply`. Help text marks these commands `[Mutates with --apply]`.
- **`list-folders` renamed to `folders`** for grammar consistency with `contacts`/`inbox`. The old name still works as an alias.
- **`init` now installs the companion skill globally by default** (`~/.claude`). Use the new `--local` flag to install into `.claude/` in the current directory instead. The previous `-g, --global` flag is removed (global is the default).
- `read` now prints the resolved mailbox in its `=== account / mailbox ===` header and, when the mailbox was auto-detected, a note on how to pin it with `--account`/`--mailbox`. UIDs are per-mailbox, so a bare `read <uid>` can otherwise land on a different message than intended without any signal.

### Fixed

- Receipt-pipeline data now lives in a user-writable state directory (`$XDG_STATE_HOME/mailctl` or `~/.local/state/mailctl`). Previously the `classify`/`import-classifications` defaults and the `scan` output pointed next to the binary, which in a compiled build resolves into the read-only `$bunfs` virtual filesystem — so the defaults were unusable.
- `move`'s summary line no longer prints a hardcoded `(dry-run)` suffix on real moves.

## [1.1.2] - 2026-06-07

### Fixed

- `search` now includes the screening quarantine folder (`_lma-shield/screened`, created by the Leave Me Alone unsubscribe service) instead of silently skipping it. The underscore-prefix exclusion (meant for tool-internal folders like Apple Mail's) was hiding legitimately screened mail — e.g. a vendor invoice that Leave Me Alone parked in the screening folder was invisible to `search` from every mailbox. Other `_`-prefixed folders remain excluded; only `*/screened` is now searchable.

## [1.1.1] - 2026-06-07

### Fixed

- `formatDatetime` now builds its output string deterministically from `formatShortDate` plus zero-padded hours/minutes instead of relying on `toLocaleString('en-US')`, whose date/time separator varies across ICU versions (local: `at`, CI: `,`).

## [1.1.0] - 2026-06-07

### Fixed

- `extract-attachment` now saves the PDF (or first non-signature attachment) instead of `smime.p7s` on S/MIME-signed emails (e.g. Anthropic, Paddle receipts). The BODYSTRUCTURE walker now skips `application/pkcs7-signature` parts; the no-index default selects the document attachment rather than the first part.
- `download-receipts` no longer hangs indefinitely on a stuck IMAP fetch or LLM call. Each message is now wrapped in a per-message timeout (default 120 s); timed-out messages are skipped with a warning and the run continues. Incremental progress (`[i/total] vendor — subject`) is emitted to stderr immediately as each message begins, so liveness is visible and `--dry-run` runs no longer appear frozen.

### Added

- `download-receipts --max <n>` — stop after processing at most N messages.
- `download-receipts --timeout <seconds>` — per-message timeout (default 120 s).
- `download-receipts --budget <seconds>` — overall wall-clock cap for the run.
- `download-receipts` summary now includes a `Timed out:` count line.

## [1.0.4] - 2026-05-25

### Added

- `download-receipts` now skips writing JSON sidecars when LLM extraction produces no useful data (no amount, no invoice number, no PDF). Use `--include-empty` to restore the previous behavior and write sidecars for all processed emails.

## [1.0.3] - 2026-04-13

### Security

- Updated dependencies to address known CVE vulnerabilities (automated nightly maintenance patch)

## [0.7.2] - 2026-03-17

### Fixed

- Version string in cli.js now stays in sync with package.json
- Added local installation instructions to AGENTS.md

## [0.7.1] - 2026-03-17

### Added

- Skill distribution infrastructure (`mailctl init` command)

### Updated

- imapflow to 1.2.15
- @types/node to 25.5.0

## [0.7.0] and earlier

See git history for previous changes.
