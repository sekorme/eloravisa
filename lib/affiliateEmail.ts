// lib/affiliateEmail.ts
"use server";

import { EMAIL_COLORS, escapeHtml, sendEmail } from "@/lib/email";
import { verifyActionUser } from "@/lib/actionAuth";
import { checkRateLimit } from "@/lib/ratelimit";

export async function sendAffiliateWelcomeEmail({
  idToken,
  name,
  email,
  promoCode,
}: {
  idToken: string;
  name: string;
  email: string;
  promoCode: string;
}) {
  // Only the freshly created affiliate account may trigger its own welcome
  // mail — otherwise this is an open relay for spamming arbitrary addresses.
  const user = await verifyActionUser(idToken);
  if (!user || user.email?.toLowerCase() !== email.toLowerCase()) {
    return { success: false, error: "Unauthorized" };
  }
  const rateLimit = await checkRateLimit("transactionalEmail", user.uid);
  if (!rateLimit.success) {
    return { success: false, error: "Too many requests" };
  }

  const safeName = escapeHtml(name || "");

  const htmlContent = `
   <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; background: #ffffff; padding: 20px;">
  
  <div style="text-align: center; margin-bottom: 20px;">
    <img 
      src="https://www.eloravisa.com/512.png" 
      alt="Elora Visa Logo" 
      style="width: 120px; height: auto; border-radius: 50%;"
    />
  </div>

  <h2 style="color: ${EMAIL_COLORS.accent}; text-align: center;">
    🎉 Welcome to Elora Visa Affiliate Program
  </h2>

  <p>Dear ${safeName || "Influencer"},</p>

  <p>
    We’re excited to have you as an <strong>Elora Visa Affiliate</strong>.  
    Your account has been successfully created.
  </p>

  <p>
    Your unique promo code is: <strong style="font-size: 24px; color: ${EMAIL_COLORS.accent};">${escapeHtml(promoCode)}</strong>
  </p>

  <p>
    🚀 <strong>How it works:</strong><br/><br/>
    1️⃣ Share your promo code with your audience.<br/>
    2️⃣ When they use it, they get <strong>50 EXTRA TOKENS</strong> on their subscription.<br/>
    3️⃣ You earn <strong>10% COMMISSION</strong> on every successful payment.<br/>
  </p>

  <p>
    You can track your referrals and earnings in your affiliate dashboard.
  </p>

  <p style="margin-top: 20px;">
    Let’s grow together! 🚀
  </p>

  <p>
    Warm regards,<br/>
    <strong>The Elora Visa Team</strong>
  </p>

  <hr style="margin: 30px 0;" />

  <p style="font-size: 12px; color: gray; text-align: center;">
    P.O. Box 10, Accra, Ghana<br/>
    support@eloravisa.com | www.eloravisa.com
  </p>

</div>
  `;

  try {
    const result = await sendEmail({ to: email, toName: name, fromName: "Elora Visa Affiliate", subject: "Your Elora Visa Affiliate Promo Code", html: htmlContent });
    return { success: true, result };
  } catch (error) {
    console.error("Resend error:", error);
    return { success: false, error };
  }
}
