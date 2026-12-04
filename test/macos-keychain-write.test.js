import { describe, expect, it } from "bun:test";
import { addGenericPasswordLine, isRoundTrippableMacSecret, KEYCHAIN_ACCOUNT } from "../src/macos-keychain-write.js";

describe("isRoundTrippableMacSecret", () => {
  it("accepts every printable ASCII character, including quotes, backslashes and inner spaces", () => {
    const printable = Array.from({ length: 0x7e - 0x21 + 1 }, (_, i) => String.fromCharCode(0x21 + i)).join("");
    expect(isRoundTrippableMacSecret(`${printable} inner space`)).toBe(true);
  });

  it("rejects values that security -w would print as hex or that the read path would trim", () => {
    expect(
      ["", "a\nb", "a\n", "a\tb", "café", "a\u0000b", "a\u007fb", " a", "a "].map(isRoundTrippableMacSecret),
    ).toEqual([false, false, false, false, false, false, false, false, false]);
  });
});

describe("addGenericPasswordLine", () => {
  it("hex-encodes the secret so the interactive parser never sees its quotes, backslashes or spaces", () => {
    expect(addGenericPasswordLine("newt-mailctl-selftest", 'a "b" \\c', "/Users/x y/.newt/newt-keychain-db")).toBe(
      `add-generic-password -U -a ${KEYCHAIN_ACCOUNT} -s newt-mailctl-selftest -X 6120226222205c63 "/Users/x y/.newt/newt-keychain-db"`,
    );
  });

  it("keeps the existing mailctl account name for compatibility with stored items", () => {
    expect(KEYCHAIN_ACCOUNT).toBe("mailctl");
  });

  it("rejects service names and keychain paths that could change the parsed command", () => {
    const attempts = [
      () => addGenericPasswordLine("svc -s other", "v", "/k"),
      () => addGenericPasswordLine('svc"', "v", "/k"),
      () => addGenericPasswordLine("", "v", "/k"),
      () => addGenericPasswordLine("svc", "v", '/k"extra'),
      () => addGenericPasswordLine("svc", "v", "/k\\x"),
      () => addGenericPasswordLine("svc", "v", "/k\nadd-generic-password"),
    ].map((attempt) => {
      try {
        attempt();
        return "accepted";
      } catch (error) {
        return error.message;
      }
    });
    expect(attempts).toEqual([
      "Invalid credential service name.",
      "Invalid credential service name.",
      "Invalid credential service name.",
      "Unsupported keychain path.",
      "Unsupported keychain path.",
      "Unsupported keychain path.",
    ]);
  });
});
