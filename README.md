# mailctl

Personal email operations tool — receipt sorting, search, folder management, and more. Connects to email accounts via platform secret stores, manages receipts, searches mail, and provides general IMAP operations across multiple accounts.

- **Created:** 2026-01-31

## Setup

```bash
npm install
```

### Credential Storage

Account metadata stays in `~/.config/mailctl/config.json`. The existing
`keychainService` field names the credential on both platforms; service names
and OAuth2-first lookup are unchanged. No plaintext secret files are used.

On macOS, secrets remain in `~/.newt/newt-keychain-db`. mailctl automatically
reads `newt-keychain-password` (account `newt`) from the login keychain and
unlocks the Newt keychain before account or OpenAI reads. Unlock uses a native
Security API call on stdin. Writes send one `security -i` command on stdin with
the secret hex-encoded (`add-generic-password -U -a mailctl -X <hex>`), so the
secret never becomes a command argument and creates or updates the item. A macOS
secret must be printable ASCII with no leading or trailing space, because
`security find-generic-password -w` prints any other value as hex. mailctl refuses
other values with `MAC_SECRET_CHARACTERS` and stores nothing; pipe values with
`printf '%s'`, not `echo`, which adds a newline. Use `mailctl secrets set <service> --apply` or Keychain Access to provision secrets;
never put a password in a command argument.

On Linux, mailctl requires systemd-creds 250+ and a usable TPM2. Ciphertext lives
at `~/.config/mailctl/credstore.encrypted/<service>.cred`: directory mode `0700`,
files mode `0600`. Every supported systemd version uses
`sudo -n /usr/bin/systemd-creds` with TPM2-only encryption/decryption.
The exact sudoers rule is `<username> ALL=(root) NOPASSWD: /usr/bin/systemd-creds`.
Encryption returns ciphertext through stdout; mailctl atomically writes it with
operator ownership and 0600 permissions. Plaintext stays in memory/stdin.

```sh
mailctl secrets list --json
mailctl secrets set newt-gmail-imap              # preview
mailctl secrets set newt-gmail-imap --apply      # hidden prompt
mailctl secrets rm newt-gmail-imap              # preview; add --apply to delete
mailctl secrets push stacey@ops-01 --json        # preview destination and service names; no SSH
mailctl secrets push stacey@ops-01 --config --apply --json
```

`set --stdin --apply` accepts exact bytes from a trusted piped source; never
place secrets in shell literals, variables, files or arguments. Push transfers
expected account password/OAuth2 and OpenAI credentials in one SSH login-shell
session, optionally with validated non-secret account metadata. Import accepts
a versioned line-delimited protocol on non-terminal stdin and previews by
default. All commands support `--json`, report names/outcomes without values,
and exit nonzero on failures. See [Linux installation, provisioning and
real-host verification](docs/linux-secret-store.md) for the operator procedure.

TPM2, systemd, sudo, encryption and decryption failures never select a host-only
key or plaintext fallback. Unsupported platforms report
`no secret store on this platform` on credential access; help and version work.

The existing environment-discovery compatibility path remains unchanged when
no accounts are configured; configured Linux accounts always use the TPM2 store.


TPM2-only user-mode provisioning remains deferred: systemd 256 rejects
`--user --with-key=tpm2`. The binding 2026-10-02 owner policy requires
privileged TPM2-only operations on every supported version, including 256+.
No weaker fallback is selected.
[systemd source](https://github.com/systemd/systemd/blob/v256/src/creds/creds.c#L1001-L1013).

### Currently Configured Accounts

| Account | Keychain Service | Status |
|---------|-----------------|--------|
| iCloud | `newt-icloud-imap` | ✅ Connected |
| Gmail | — | ⬜ Not configured |
| Microsoft 365 | — | ⬜ Not configured |

## Usage

```bash
mailctl <command> [options]
```

For development (running from the source repo), use `bun src/cli.js <command>` or `bin/run`; both use the same platform store.

### General Email Operations

#### Search — Find emails across accounts

Searches **all mailboxes** by default (excluding Junk and Drafts). Results include which mailbox each email was found in. Duplicates are removed via message-id dedup.

```bash
mailctl search "John"                          # search all mailboxes for "John"
mailctl search -f "Jane" "Jane"                 # search by sender name
mailctl search -s "invoice" ""                 # search by subject
mailctl search --mailbox INBOX "keyword"       # search only INBOX
mailctl search --mailbox INBOX --mailbox Sent "keyword"  # search specific folders
mailctl search --mailbox "INBOX,Sent" "keyword"          # comma-separated also works
mailctl search --exclude-mailbox Trash "keyword"         # skip Trash
mailctl search --include-junk "keyword"                 # also search the junk/spam folder (skipped by default)
mailctl search -l 5 "term"                     # limit to 5 results per mailbox per account
```

#### Read — Display a specific email

```bash
mailctl read 12345                  # read email by UID from INBOX
mailctl read 12345 --mailbox Archive
mailctl read 12345 --account iCloud
mailctl read 12345 --max-body 5000
```

#### List Folders — Show all IMAP folders

```bash
mailctl folders                     # list folders for all accounts (list-folders is an alias)
```

### Sending Mail

mailctl sends only from addresses that you own. Each account lists the From
addresses it can send as. A message goes out through the SMTP server of the
account that owns its From address. This matters for custom domains: a domain
that publishes DMARC `p=reject` passes only when the provider that signs for
the domain sends the message.

Both commands preview by default. Add `--apply` to send.

#### Send — Compose a new message

```bash
mailctl send --to friend@example.com --subject "Lunch" --message "Noon works."            # preview
mailctl send --to friend@example.com --subject "Lunch" --message "Noon works." --apply    # send
mailctl send --to a@example.com,b@example.com --cc c@example.com --bcc d@example.com \
  --subject "Report" --message-file report.txt --attach report.pdf --attach data.csv --apply
mailctl send --from hello@example.ca --to friend@example.com --subject "Hi" --edit --apply
```

- `--to`, `--cc` and `--bcc` accept a list with commas, or you can repeat them.
- `--attach <path>` attaches one file. Repeat it for more files.
- `--from` defaults to `defaultFrom` in `config.json`. mailctl refuses a From
  address that no account owns.
- The body comes from `--message`, `--message-file` or `--edit`, as for `reply`.

#### Reply — Answer a message by UID

```bash
mailctl reply 12345 --message "Thanks!"            # preview
mailctl reply 12345 --message "Thanks!" --apply    # send
mailctl reply 12345 --from hello@example.ca --message "Thanks!" --apply
```

The reply is sent from the address that the original message was sent to, if
you own that address. If not, the reply uses `defaultFrom`.

#### Saved copies

After a successful send, mailctl appends a copy of the message to the Sent
mailbox of the sending account (the mailbox with the `\Sent` special-use flag)
and marks it read. The copy keeps the Bcc header. Set `"saveToSent": false` for
a server that files its own copy (Gmail does). If the send succeeds and the save
fails, mailctl reports the send as done and the save as failed. Do not send the
message again.

#### Configuration

```json
{
  "defaultFrom": "me@example.ca",
  "accounts": [
    {
      "prefix": "ICLOUD",
      "name": "iCloud",
      "user": "me@icloud.com",
      "keychainService": "newt-icloud-imap",
      "host": "imap.mail.me.com",
      "port": 993,
      "fromAddresses": ["me@example.ca", "me@icloud.com"],
      "smtp": { "host": "smtp.mail.me.com", "port": 587, "secure": false }
    }
  ]
}
```

- `fromAddresses`: the addresses the account can send as. If you omit it, the
  account can send only as its `user`.
- `smtp.secure`: `true` for implicit TLS (port 465). With `false`, mailctl
  requires STARTTLS before it sends the password.
- `smtp.saveToSent`: optional, default `true`.
- SMTP uses the account's `user` and the same secret as IMAP.

### Receipt Operations

Receipt commands are grouped under the `receipts` noun. The pre-1.2 top-level
names (`scan`, `classify`, `sort`, `download`, `download-receipts`) still work as
aliases.

#### Scan — Discover receipt senders

```bash
mailctl receipts scan              # last 12 months
mailctl receipts scan -m 24        # last 24 months
mailctl receipts scan -a           # all mailboxes (slower)
```

Outputs (written under `$XDG_STATE_HOME/mailctl`, default `~/.local/state/mailctl`):
- `scan-results.json` — every receipt email found
- `senders.json` — aggregated by sender with counts
- Human-readable summary to stdout

#### Classify — Tag senders as business or personal

```bash
mailctl receipts classify
```

Outputs unclassified senders as JSON. Set `"classification"` to `"business"` or `"personal"` for each, then import:

```bash
mailctl receipts import-classifications classified.json
```

Classifications stored in `~/.local/state/mailctl/classifications.json`.

#### Sort — Move emails into receipt folders

```bash
mailctl receipts sort              # preview the moves (default)
mailctl receipts sort --apply      # actually move emails
mailctl receipts sort -m 6         # only last 6 months
```

Creates and populates two IMAP folders:
- 📁 `Receipts/Business`
- 📁 `Receipts/Personal`

Skips Sent, Junk, Trash, Drafts. Unclassified senders default to personal.

#### Extract Attachment — Save or list email attachments

```bash
mailctl extract-attachment 12345                  # save first attachment from UID 12345
mailctl extract-attachment 12345 2                # save attachment at index 2
mailctl extract-attachment 12345 --list           # list all attachments
mailctl extract-attachment 12345 --account iCloud --mailbox Archive
mailctl extract-attachment 12345 -o ~/Desktop     # save to custom directory
```

Lists or extracts individual attachments from a specific email. Prints the saved file path to stdout for piping to downstream tools.

**S/MIME-signed emails:** When no index is given, the command prefers the PDF attachment and skips `smime.p7s` (S/MIME signature parts). Explicit numeric indexes still work and can reach any part.

#### Download — Get business receipt PDFs

```bash
mailctl receipts download          # preview what would download (default)
mailctl receipts download --apply  # download to OneDrive
mailctl receipts download -m 6 --apply
mailctl receipts download -o ~/Desktop/test --apply  # custom output dir
```

Downloads PDF attachments from business receipt emails. Output directory is configurable via `downloadDir` in `~/.config/mailctl/config.json` (defaults to `~/mailctl-receipts/`).

**Filename convention:** `Vendor YYYY-MM-DD.pdf` with `_2`, `_3` suffixes for multiple attachments on the same date.

**Dedup:** SHA-256 content hashing — never downloads the same PDF twice, even across runs. State tracked in `~/.local/state/mailctl/download-manifest.json`.

#### Extract — LLM-powered receipt PDF download with metadata sidecars

Formerly `download-receipts` (still accepted as an alias).

```bash
mailctl receipts extract                   # preview (default); skip empty extractions
mailctl receipts extract --apply           # download receipts + write sidecars
mailctl receipts extract -m 6 --apply      # look back 6 months
mailctl receipts extract --vendor Stripe --apply   # filter to a specific vendor
mailctl receipts extract --include-empty --apply   # also write sidecars with no amount/invoice/PDF
mailctl receipts extract --list-vendors    # list vendors seen in recent receipts (read-only)
mailctl receipts extract --reprocess --apply       # re-run LLM on existing sidecars
mailctl receipts extract --max 20 --apply  # stop after processing 20 messages
mailctl receipts extract --timeout 60 --apply      # per-message timeout in seconds (default 120)
mailctl receipts extract --budget 300 --apply      # overall wall-clock cap in seconds
```

Downloads receipt PDFs and writes a JSON sidecar alongside each one with extracted metadata (vendor, amount, invoice number, date). Uses LLM (gpt-5-mini via mojentic) when an OpenAI API key is available; falls back to pattern-based extraction.

**Incremental progress:** Per-message progress (`[i/total] vendor — subject`) is emitted to stderr immediately as each message begins, so long runs are observable and never appear frozen.

**Per-message timeout:** If a single IMAP fetch or LLM call exceeds `--timeout` seconds (default 120), that message is skipped with a warning and the run continues. The final summary includes a `Timed out:` count.

**Empty extractions:** By default, sidecars are skipped when extraction yields no amount, no invoice number, and no PDF attachment — these carry no bookkeeping value. Pass `--include-empty` to write sidecars for all processed emails regardless.

## Typical Workflow

1. **Search** to find specific emails across accounts
2. **Scan** to find new receipt senders
3. **Classify** new senders as business or personal
4. **Sort** to move emails into the right folders
5. **Download** to grab business PDFs for the bookkeeper

## Architecture

```
src/
├── cli.js              # CLI interface (commander)
├── index.js            # Public API exports
├── accounts.js         # Account loading with platform credentials
├── keychain.js         # OAuth2-first credential resolution logic
├── secret-store.js     # Platform selection and TPM2 Linux store
├── gateways/
│   ├── keychain-gateway.js  # macOS Keychain access
│   └── credential-filesystem-gateway.js # Credential-only file operations
├── imap-client.js      # IMAP connection, search, fetch, folder listing
├── sending-identity.js # Which account may send as which From address
├── deliver-message.js  # Compose, send via SMTP, append the copy to Sent
├── scanner.js          # Scan orchestration & sender aggregation
├── sorter.js           # IMAP folder creation & message moving
├── downloader.js       # PDF attachment download with content dedup

data/                   # (gitignored) scan results, classifications, manifest
```

## Security Model

macOS reads the unlock password from the login keychain and opens the Newt
keychain. Linux encrypts stdin directly with TPM2-bound systemd credentials and
decrypts to a captured pipe. Secret values stay in memory and pipe transport;
only encrypted credentials reach the filesystem. Subprocess diagnostics are
replaced with safe operational errors before text or JSON CLI output.

## License

MIT
