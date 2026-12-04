import { expect, it } from "bun:test";
import { KeychainGateway } from "../../src/gateways/keychain-gateway.js";
import { MAX_INTERACTIVE_LINE } from "../../src/macos-keychain-write.js";
import { secretDiagnostic } from "../../src/secret-diagnostics.js";

it("unlocks the Mac keychain with the complete password only on stdin", () => {
  const secret = `UNLOCK_SENTINEL_'"\\\nsecond line`;
  const calls = [];
  const subprocess = {
    execFileSync(command, args, options) {
      calls.push({ command, args, options });
      return calls.length === 1 ? `${secret}\n` : "";
    },
  };
  new KeychainGateway(subprocess, "/home/test").unlockNewtKeychain();
  expect({
    lookup: calls[0].args,
    argv: calls[1].args,
    command: calls[1].command,
    inputContainsPassword: calls[1].options?.input?.includes(JSON.stringify(secret)),
    exposed: JSON.stringify(
      calls.map(({ command, args, options }) => ({ command, args, ...options, input: undefined })),
    ).includes("UNLOCK_SENTINEL"),
  }).toEqual({
    lookup: ["find-generic-password", "-a", "newt", "-s", "newt-keychain-password", "-w"],
    argv: ["-l", "JavaScript", "-"],
    command: "/usr/bin/osascript",
    inputContainsPassword: true,
    exposed: false,
  });
});

const KEYCHAIN = "/home/test/.newt/newt-keychain-db";

/**
 * A subprocess fake that records every call; it never reaches a real keychain.
 * @param {{keychainExists?: (path: string) => boolean, fail?: (options: any) => Error}} [options]
 */
function recordingStore({ keychainExists = () => true, fail } = {}) {
  const calls = [];
  const store = new KeychainGateway(
    {
      execFileSync(command, args, options) {
        calls.push({ command, args, options });
        if (fail) throw fail(options);
        return "";
      },
    },
    "/home/test",
    keychainExists,
  );
  return { store, calls };
}

/** Decodes the -X operand of the add-generic-password line sent on stdin. */
function decodedSecret(input) {
  const hex = input.match(/ -X ([0-9a-f]+) /)?.[1] ?? "";
  return Buffer.from(hex, "hex").toString("utf8");
}

it("creates or updates through security -i with the secret hex-encoded on stdin only", () => {
  const secret = `WRITE_SENTINEL "quoted" back\\slash ~!@#$%^&*()`;
  const { store, calls } = recordingStore();
  store.writeSecret("newt-openai-api", secret);
  const { input, ...options } = calls[0].options;
  expect({
    calls: calls.length,
    command: calls[0].command,
    args: calls[0].args,
    input,
    decoded: decodedSecret(input),
    outsidePipe: JSON.stringify({ options, args: calls[0].args }).includes("WRITE_SENTINEL"),
    plainOnStdin: input.includes("WRITE_SENTINEL"),
  }).toEqual({
    calls: 1,
    command: "/usr/bin/security",
    args: ["-i"],
    input: `add-generic-password -U -a mailctl -s newt-openai-api -X ${Buffer.from(secret).toString("hex")} "${KEYCHAIN}"\n`,
    decoded: secret,
    outsidePipe: false,
    plainOnStdin: false,
  });
});

for (const [label, secret] of [
  ["a newline", "REJECT_SENTINEL\nsecond line"],
  ["a trailing newline", "REJECT_SENTINEL\n"],
  ["a tab", "REJECT_SENTINEL\tvalue"],
  ["a non-ASCII character", "REJECT_SENTINEL_caf\u00e9"],
  ["a leading space", " REJECT_SENTINEL"],
  ["a trailing space", "REJECT_SENTINEL "],
  ["nothing", ""],
]) {
  it(`rejects a secret containing ${label} with a fixed diagnostic and no subprocess call`, () => {
    const { store, calls } = recordingStore();
    let failure;
    try {
      store.writeSecret("newt-openai-api", secret);
    } catch (error) {
      failure = error;
    }
    expect({
      calls: calls.length,
      code: secretDiagnostic(failure)?.code,
      disclosed: `${failure?.message}${failure?.stack}`.includes("REJECT_SENTINEL"),
      cause: failure?.cause,
    }).toEqual({ calls: 0, code: "MAC_SECRET_CHARACTERS", disclosed: false, cause: undefined });
  });
}

it("accepts the longest secret that fits one security -i line and rejects one byte more", () => {
  const prefix = `add-generic-password -U -a mailctl -s newt-openai-api -X  "${KEYCHAIN}"`.length;
  const fitting = "k".repeat(Math.floor((MAX_INTERACTIVE_LINE - prefix) / 2));
  const accepted = recordingStore();
  accepted.store.writeSecret("newt-openai-api", fitting);
  const rejected = recordingStore();
  let failure;
  try {
    rejected.store.writeSecret("newt-openai-api", `${fitting}k`);
  } catch (error) {
    failure = error;
  }
  expect({
    acceptedLine: accepted.calls[0].options.input.length - 1,
    rejectedCalls: rejected.calls.length,
    code: secretDiagnostic(failure)?.code,
  }).toEqual({ acceptedLine: prefix + fitting.length * 2, rejectedCalls: 0, code: "MAC_SECRET_TOO_LONG" });
});

it("refuses to write when the Newt keychain file is missing, because security -i would fall back to the login keychain", () => {
  const checked = [];
  const { store, calls } = recordingStore({
    keychainExists: (path) => {
      checked.push(path);
      return false;
    },
  });
  expect(() => store.writeSecret("newt-openai-api", "MISSING_SENTINEL")).toThrow("Newt keychain not found.");
  expect({ checked, calls: calls.length }).toEqual({ checked: [KEYCHAIN], calls: 0 });
});

it("refuses a keychain path that the security -i parser cannot quote", () => {
  const store = new KeychainGateway(
    {
      execFileSync() {
        throw new Error("unexpected subprocess call");
      },
    },
    '/home/te"st',
    () => true,
  );
  expect(() => store.writeSecret("newt-openai-api", "PATH_SENTINEL")).toThrow("Unsupported keychain path.");
});

it("reports a failed security -i write without the stdin line, stderr or a cause", () => {
  const secret = "FAIL_SENTINEL";
  const encoded = Buffer.from(secret).toString("hex");
  const { store } = recordingStore({
    fail: (options) =>
      Object.assign(new Error(`Command failed: ${options.input}`), {
        stderr: `security: unknown command "${encoded}"`,
        stdout: options.input,
        status: 1,
      }),
  });
  let failure;
  try {
    store.writeSecret("newt-openai-api", secret);
  } catch (error) {
    failure = error;
  }
  const text = `${failure?.message}${failure?.stack}${JSON.stringify(failure)}`;
  expect({
    message: failure?.message,
    plain: text.includes(secret),
    encoded: text.includes(encoded),
    cause: failure?.cause,
  }).toEqual({ message: "macOS secret-store operation failed.", plain: false, encoded: false, cause: undefined });
});

it("returns null only for the Mac missing-secret exit status", () => {
  const store = new KeychainGateway({
    execFileSync() {
      throw Object.assign(new Error("MISSING_SENTINEL"), { status: 44 });
    },
  });
  expect(store.readSecret("missing")).toBeNull();
});

it("retains legacy Mac trimming behavior", () => {
  const store = new KeychainGateway({
    execFileSync() {
      return "  value\n";
    },
  });
  expect(store.readSecret("service")).toBe("value");
});

it("lists service names without requesting secret data and deletes by exact name and path", () => {
  const calls = [];
  const store = new KeychainGateway(
    {
      execFileSync(command, args, options) {
        calls.push({ command, args, options });
        return '"svce"<blob>="newt-openai-api"\n"svce"<blob>="newt-icloud-imap"\n"svce"<blob>="newt-openai-api"';
      },
    },
    "/home/test",
  );
  const names = store.listNames();
  store.deleteSecret("newt-openai-api");
  expect({ names, commands: calls.map(({ command, args }) => ({ command, args })) }).toEqual({
    names: ["newt-icloud-imap", "newt-openai-api"],
    commands: [
      { command: "/usr/bin/security", args: ["dump-keychain", "/home/test/.newt/newt-keychain-db"] },
      {
        command: "/usr/bin/security",
        args: ["delete-generic-password", "-s", "newt-openai-api", "/home/test/.newt/newt-keychain-db"],
      },
    ],
  });
});

for (const operation of ["unlockNewtKeychain", "readSecret", "writeSecret", "deleteSecret", "listNames"]) {
  it(`sanitizes complete secret-bearing Mac ${operation} subprocess errors`, () => {
    const secret = `ERROR_SENTINEL_'"\\\nsecond line`;
    const calls = [];
    const store = new KeychainGateway(
      {
        execFileSync(command, args, options) {
          calls.push({ command, args, options });
          if (operation === "unlockNewtKeychain" && calls.length === 1) return secret;
          throw Object.assign(new Error(`${secret} ${options?.input}`), { stderr: secret, stdout: secret, status: 1 });
        },
      },
      "/home/test",
      () => true,
    );
    let failure;
    try {
      // The write must reach the subprocess, so use a value the Mac store accepts.
      if (operation === "writeSecret") store.writeSecret("newt-openai-api", "ERROR_SENTINEL_'\"\\ printable");
      else store[operation]("newt-openai-api");
    } catch (error) {
      failure = error;
    }
    expect({
      failed: failure instanceof Error,
      disclosed:
        `${failure?.stack}${JSON.stringify(calls.map(({ options, ...call }) => ({ ...call, options: { ...options, input: undefined } })))}`.includes(
          "ERROR_SENTINEL",
        ),
      cause: failure?.cause,
    }).toEqual({ failed: true, disclosed: false, cause: undefined });
  });
}

it("treats deletion of a missing Mac secret as idempotent", () => {
  const store = new KeychainGateway({
    execFileSync() {
      throw Object.assign(new Error("not found"), { status: 44 });
    },
  });
  expect(store.deleteSecret("missing")).toBeUndefined();
});
