/**
 * Outgoing email behind an adapter (ADR 0013, ADR 0021). SMTP covers hosted
 * providers and a client's own mail relay. Without SMTP settings the app runs
 * with a mailer that sends nothing, so deliveries are recorded as skipped.
 */
import { createTransport } from 'nodemailer';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  /** False when nothing is actually sent (no SMTP configured). */
  readonly sends: boolean;
  send(email: OutgoingEmail): Promise<{ messageId: string | null }>;
}

/** Sends nothing. Used when SMTP is not configured, and in tests. */
export const noMailer: Mailer = {
  sends: false,
  async send() {
    return { messageId: null };
  },
};

/** SMTP from SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465) and EMAIL_FROM. */
export function smtpMailer(url: string, from: string): Mailer {
  const transport = createTransport(url);
  return {
    sends: true,
    async send(email) {
      const info = await transport.sendMail({ from, ...email });
      return { messageId: info.messageId ?? null };
    },
  };
}

let cached: Mailer | undefined;

/** The mailer for this install, from the environment. */
export function getMailer(): Mailer {
  if (cached) return cached;
  const url = process.env.SMTP_URL;
  const from = process.env.EMAIL_FROM;
  cached = url && from ? smtpMailer(url, from) : noMailer;
  return cached;
}

/**
 * A short, safe description of a send failure for the delivery record:
 * the SMTP code or error class, never the addresses or message body.
 */
export function describeSendError(error: unknown): string {
  const e = error as { code?: unknown; responseCode?: unknown; name?: unknown };
  const parts = [
    typeof e?.name === 'string' ? e.name : 'Error',
    typeof e?.code === 'string' ? e.code : null,
    typeof e?.responseCode === 'number' ? `SMTP ${e.responseCode}` : null,
  ].filter(Boolean);
  return parts.join(' ').slice(0, 200);
}
