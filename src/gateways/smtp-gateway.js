/**
 * All SMTP I/O is isolated here so tests can inject a mock instead.
 */
import { createTransport } from "nodemailer";

export class SmtpGateway {
  /**
   * Send an already-composed RFC 5322 message. Port 465 style servers use
   * implicit TLS (`secure: true`); every other port must upgrade with STARTTLS
   * before authenticating, so the password never crosses the wire in clear.
   *
   * @param {{ user: string, pass?: string, smtp: { host: string, port: number, secure?: boolean } }} account
   * @param {{ from: string | false, to: string[] }} envelope
   * @param {Buffer} raw
   * @returns {Promise<{ accepted: string[], rejected: string[] }>}
   */
  async sendRaw(account, envelope, raw) {
    const secure = account.smtp.secure ?? false;
    const transport = createTransport({
      host: account.smtp.host,
      port: account.smtp.port,
      secure,
      requireTLS: !secure,
      auth: { user: account.user, pass: account.pass },
    });

    try {
      const info = await transport.sendMail({ envelope, raw });
      return {
        accepted: (info.accepted ?? []).map(String),
        rejected: (info.rejected ?? []).map(String),
      };
    } finally {
      transport.close();
    }
  }
}
