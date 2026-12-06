import "server-only";

import { Resend } from "resend";

export async function sendSignInCode(email: string, code: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;

  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send(
    {
      from: (process.env.RESEND_FROM || "Rehearse <noreply@example.com>").trim(),
      to: [email],
      subject: "Your Rehearse sign-in code",
      text: `Your Rehearse code is ${code}. It expires soon. If you did not ask for it, you can ignore this email.`,
      html: `<!doctype html>
<html>
  <body style="margin:0;background:#f7f4ef;font-family:Nunito Sans,Segoe UI,sans-serif;color:#1d1a17;">
    <div style="max-width:420px;margin:0 auto;padding:32px 20px;">
      <p style="font-family:Georgia,serif;font-size:28px;margin:0 0 12px;">Rehearse</p>
      <p style="font-size:16px;line-height:1.5;">Enter this code to sign in. It expires soon.</p>
      <p style="font-family:Georgia,serif;font-size:40px;letter-spacing:8px;margin:24px 0;">${code}</p>
      <p style="font-size:14px;color:#71695f;">If you did not ask for a code, you can ignore this email.</p>
    </div>
  </body>
</html>`,
    },
    { idempotencyKey: `rehearse-code/${email}/${Date.now()}` },
  );

  return !error;
}
