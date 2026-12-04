import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { Command } from "commander";
import { registerMutationCommands } from "../../src/cli/mutation-cli.js";
import { createCliContext } from "../../src/cli-context.js";

const FAKE_ACCOUNTS = [{ name: "Test", host: "imap.example.com" }];

function makeCtx() {
  const program = new Command();
  program.option("--account <name>").option("--json");
  const ctx = createCliContext({
    getGlobalOpts: () => program.opts(),
    requireAccounts: mock(() => FAKE_ACCOUNTS),
  });
  return { program, ctx };
}

function makeDeps(overrides = {}) {
  return {
    moveCommand: mock(async () => ({ stats: {}, results: [] })),
    flagCommand: mock(async () => ({ stats: {}, results: [] })),
    replyCommand: mock(async () => ({ sent: true })),
    sendCommand: mock(async () => ({ dryRun: true })),
    formatMoveOutput: mock(() => "move"),
    formatFlagOutput: mock(() => "flag"),
    formatReplyOutput: mock(() => "reply"),
    formatSendOutput: mock(() => "send"),
    getDefaultFrom: mock(() => "me@example.com"),
    forEachAccount: mock(async () => {}),
    listMailboxes: mock(async () => []),
    simpleParser: mock(async () => ({})),
    _fs: {},
    smtpGateway: {},
    editorGateway: {},
    confirmGateway: {},
    ...overrides,
  };
}

describe("registerMutationCommands", () => {
  let consoleLog;
  let consoleError;

  beforeEach(() => {
    consoleLog = spyOn(console, "log").mockImplementation(() => {});
    consoleError = spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLog.mockRestore();
    consoleError.mockRestore();
  });

  // ── plan/apply model ─────────────────────────────────────────────────────────

  describe("plan/apply model", () => {
    it("move previews by default (dryRun true)", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "move", "42", "--to", "Archive"]);

      expect(deps.moveCommand).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ dryRun: true }),
        expect.anything(),
      );
    });

    it("move executes with --apply (dryRun false)", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "move", "42", "--to", "Archive", "--apply"]);

      expect(deps.moveCommand).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ dryRun: false }),
        expect.anything(),
      );
    });

    it("legacy --dry-run still forces preview even with --apply", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "flag", "42", "--read", "--apply", "--dry-run"]);

      expect(deps.flagCommand).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ dryRun: true }),
        expect.anything(),
      );
    });
  });

  // ── reply — injected gateways ────────────────────────────────────────────────

  describe("reply command", () => {
    it("uses the injected smtpGateway from deps (not constructing its own)", async () => {
      const { program, ctx } = makeCtx();
      const smtpGateway = { sendRaw: mock(async () => {}) };
      const deps = makeDeps({ smtpGateway });
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "reply", "42"]);

      // replyCommand receives the smtpGateway from deps
      expect(deps.replyCommand).toHaveBeenCalledWith("42", expect.anything(), expect.objectContaining({ smtpGateway }));
    });

    it("uses the injected editorGateway from deps", async () => {
      const { program, ctx } = makeCtx();
      const editorGateway = { edit: mock(async () => "reply text") };
      const deps = makeDeps({ editorGateway });
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "reply", "42"]);

      expect(deps.replyCommand).toHaveBeenCalledWith(
        "42",
        expect.anything(),
        expect.objectContaining({ editorGateway }),
      );
    });

    it("writes 'Aborted.' to console.error when replyCommand returns aborted result", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps({ replyCommand: mock(async () => ({ aborted: true })) });
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "reply", "42"]);

      expect(consoleError).toHaveBeenCalledWith("Aborted.");
      expect(deps.formatReplyOutput).not.toHaveBeenCalled();
    });

    it("calls formatReplyOutput when reply is not aborted", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps({ replyCommand: mock(async () => ({ sent: true })) });
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "reply", "42"]);

      expect(deps.formatReplyOutput).toHaveBeenCalled();
    });
  });

  describe("reply --from and sending identity", () => {
    it("passes --from to replyCommand", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "reply", "42", "--from", "alias@example.com"]);

      expect(deps.replyCommand).toHaveBeenCalledWith(
        "42",
        expect.objectContaining({ from: "alias@example.com" }),
        expect.anything(),
      );
    });

    it("gives replyCommand every account and the default From", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "reply", "42"]);

      expect(deps.replyCommand).toHaveBeenCalledWith(
        "42",
        expect.anything(),
        expect.objectContaining({ accounts: FAKE_ACCOUNTS, defaultFrom: "me@example.com" }),
      );
    });
  });

  describe("send command", () => {
    const sendArgs = ["node", "mailctl", "send", "--to", "a@example.com", "--subject", "Hi", "--message", "Body"];

    it("previews by default", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(sendArgs);

      expect(deps.sendCommand).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }), expect.anything());
    });

    it("sends with --apply", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync([...sendArgs, "--apply"]);

      expect(deps.sendCommand).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }), expect.anything());
    });

    it("collects repeated and comma-separated recipients", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync([...sendArgs, "--to", "b@example.com,c@example.com", "--bcc", "d@example.com"]);

      expect(deps.sendCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          to: ["a@example.com", "b@example.com", "c@example.com"],
          bcc: ["d@example.com"],
        }),
        expect.anything(),
      );
    });

    it("keeps each --attach path whole, commas included", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync([...sendArgs, "--attach", "a,b.pdf", "--attach", "c.pdf"]);

      expect(deps.sendCommand).toHaveBeenCalledWith(
        expect.objectContaining({ attach: ["a,b.pdf", "c.pdf"] }),
        expect.anything(),
      );
    });

    it("hands sendCommand the accounts, default From and --account filter", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "--account", "Test", ...sendArgs.slice(2)]);

      expect(deps.sendCommand).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ accounts: FAKE_ACCOUNTS, defaultFrom: "me@example.com", accountFilter: "Test" }),
      );
    });

    it("prints the formatted result", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(sendArgs);

      expect(consoleLog).toHaveBeenCalledWith("send");
    });

    it("writes 'Aborted.' when the user declines", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps({ sendCommand: mock(async () => ({ aborted: true })) });
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(sendArgs);

      expect(consoleError).toHaveBeenCalledWith("Aborted.");
    });
  });

  // ── emitPlanHint ─────────────────────────────────────────────────────────────

  describe("plan hint", () => {
    it("emits plan hint to stderr on move preview", async () => {
      const { program, ctx } = makeCtx();
      const deps = makeDeps();
      registerMutationCommands(program, ctx, deps);
      await program.parseAsync(["node", "mailctl", "move", "42", "--to", "Archive"]);

      const stderrOutput = consoleError.mock.calls.map((c) => c[0]).join("\n");
      expect(stderrOutput).toContain("--apply");
    });
  });
});
