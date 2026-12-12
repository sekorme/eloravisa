import "server-only";

import { Resend } from "resend";

/**
 * The one place transactional email leaves the app, through Resend.
 * Needs RESEND_API_KEY, and eloravisa.com verified as a sending domain in
 * Resend so the info@ address below is accepted.
 */

export const EMAIL_FROM_ADDRESS = "info@eloravisa.com";

/** Brand colors for email templates (match the site's navy green palette). */
export const EMAIL_COLORS = { heading: "#0A2720", accent: "#1E7A58", muted: "#40584E" } as const;

export const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

let client: Resend | null = null;

export interface SendEmailOptions {
  to: string;
  /** Recipient display name, e.g. "Ama Mensah". */
  toName?: string;
  /** Sender display name; defaults to "Elora Visa". */
  fromName?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: { filename: string; content: string | Buffer }[];
}

/** Sends one email. Throws if Resend is not configured or rejects the send. */
export async function sendEmail({ to, toName, fromName = "Elora Visa", subject, html, text, attachments }: SendEmailOptions) {
  if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
  client ??= new Resend(process.env.RESEND_API_KEY);
  // Display names go inside quotes; strip characters that would break the header.
  const fmt = (address: string, name?: string) => (name ? `"${name.replace(/["\\<>\r\n]/g, "")}" <${address}>` : address);
  const { data, error } = await client.emails.send({
    from: fmt(EMAIL_FROM_ADDRESS, fromName),
    to: [fmt(to, toName)],
    subject,
    html,
    text,
    attachments,
  });
  if (error) throw new Error(`Resend: ${error.message}`);
  return data;
}
