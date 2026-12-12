import "server-only";

import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "@/firebase/admin";
import { isAllowed, type NotificationPrefs } from "@/lib/notificationPrefs";
import { pushToUser } from "@/lib/push";
import { EMAIL_COLORS, escapeHtml, sendEmail as deliverEmail } from "@/lib/email";

/**
 * Server-side user notifications for paid live sessions: push (FCM), the
 * in-app notifications list, and a branded email. Mirrors notifyUser in
 * eloraadmin's lib/adminServer.ts, which sends the other session emails.
 */

export const SITE_URL = "https://www.eloravisa.com";

export interface NotifyOptions {
  title: string;
  body: string;
  type: string;
  /** Page on this site the notification links to, e.g. "/live/abc". */
  path: string;
  ctaLabel?: string;
  /** Email attachment, e.g. a calendar invite. */
  attachment?: { filename: string; content: string };
}

async function sendEmail(to: string, name: string | undefined, { title, body, path, ctaLabel = "Open Elora Visa", attachment }: NotifyOptions) {
  const url = `${SITE_URL}${path}`;
  const paragraphs = body.split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`).join("");
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; color: #111;">
      <div style="text-align: center; margin-bottom: 20px;">
        <img src="${SITE_URL}/512.png" alt="Elora Visa" style="width: 80px; height: auto; border-radius: 50%;"/>
      </div>
      <h2 style="color: ${EMAIL_COLORS.heading};">${escapeHtml(title)}</h2>
      ${paragraphs}
      <p style="margin: 28px 0;">
        <a href="${escapeHtml(url)}" style="background: ${EMAIL_COLORS.accent}; color: #fff; padding: 12px 22px; border-radius: 999px; text-decoration: none; font-weight: bold;">${escapeHtml(ctaLabel)}</a>
      </p>
      <p>Warm regards,<br/>The Elora Visa Team</p>
      <p style="margin-top: 32px; font-size: 12px; color: #6b7280;">
        <a href="${SITE_URL}/dashboard/settings#notifications" style="color: #6b7280;">Manage which emails you get</a>
      </p>
    </div>`;

  await deliverEmail({
    to,
    toName: name,
    subject: title,
    html,
    text: `${body}\n\n${url}`,
    attachments: attachment ? [{ filename: attachment.filename, content: Buffer.from(attachment.content) }] : undefined,
  });
}

/**
 * Push + in-app + email. Push and email respect the user's notification
 * preferences (lib/notificationPrefs.ts); in-app is always written. Each
 * channel is best-effort; returns what went out.
 */
export async function notifyUser(uid: string, options: NotifyOptions): Promise<{ pushed: boolean; emailed: boolean }> {
  const userRef = db.collection("users").doc(uid);
  const snap = await userRef.get();
  if (!snap.exists) return { pushed: false, emailed: false };
  const url = `${SITE_URL}${options.path}`;

  let pushed = false;
  const prefs = snap.get("notificationPrefs") as NotificationPrefs | undefined;
  if (isAllowed(prefs, options.type, "push")) {
    // Every device the user has enabled; dead tokens are pruned (lib/push.ts).
    pushed = await pushToUser(userRef, snap.data(), options.title, options.body, url).catch((err) => {
      console.warn(`Push to user ${uid} failed:`, err instanceof Error ? err.message : err);
      return false;
    });
  }

  let emailed = false;
  const address: string | undefined = snap.get("email") || undefined;
  if (address && isAllowed(prefs, options.type, "email")) {
    try {
      // Family accounts: address the holder, not whichever applicant is active.
      await sendEmail(address, snap.get("accountHolderName") || snap.get("fullName") || undefined, options);
      emailed = true;
    } catch (err) {
      console.warn(`Email to user ${uid} failed:`, err instanceof Error ? err.message : err);
    }
  }

  await userRef.collection("notifications").add({
    title: options.title,
    body: options.body,
    icon: "/512.png",
    url,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
    read: false,
    type: options.type,
  });

  return { pushed, emailed };
}
