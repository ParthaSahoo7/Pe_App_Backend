import transporter from './emailTransporter.js';
import dotenv from 'dotenv';
dotenv.config();

const BRAND_NAME = 'Music Collision Radio';

function getSenderAddress() {
  const rawFrom = String(process.env.EMAIL_FROM || '').trim();
  if (rawFrom) return rawFrom;
  return `"${BRAND_NAME}" <${process.env.EMAIL_USER}>`;
}

function buildOtpEmailHtml({ eyebrow, title, intro, token, expiryMinutes = 5, securityNote }) {
  const year = new Date().getFullYear();
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#F3F4F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F3F4F6;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB;box-shadow:0 8px 24px rgba(11,16,24,0.08);">
          <!-- Dark Branded Header -->
          <tr>
            <td style="background-color:#0B1018;padding:24px 32px;border-bottom:3px solid #FF725E;">
              <span style="display:inline-block;background-color:#FF725E;color:#0B1018;font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;padding:4px 10px;border-radius:999px;margin-bottom:10px;">${eyebrow}</span>
              <div style="font-size:22px;font-weight:800;color:#FFFFFF;letter-spacing:0.3px;">${BRAND_NAME}</div>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px 32px 24px 32px;">
              <h1 style="margin:0 0 12px 0;font-size:22px;font-weight:700;color:#111827;">${title}</h1>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:24px;color:#4B5563;">${intro}</p>

              <!-- 6-Digit OTP Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
                <tr>
                  <td align="center" style="background-color:#0B1018;border:2px solid #FF725E;border-radius:12px;padding:20px 16px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#9CA3AF;margin-bottom:8px;">One-Time Verification Code</div>
                    <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:10px;color:#FFFFFF;padding-left:10px;">${token}</div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 14px 0;font-size:14px;line-height:22px;color:#374151;">
                This code is valid for <strong>${expiryMinutes} minutes</strong>. Enter it in the ${BRAND_NAME} app to continue.
              </p>

              <div style="background-color:#FFF7ED;border-left:4px solid #FF725E;padding:12px 14px;border-radius:6px;margin-top:16px;">
                <p style="margin:0;font-size:13px;line-height:20px;color:#7C2D12;">${securityNote}</p>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#F9FAFB;padding:20px 32px;border-top:1px solid #E5E7EB;text-align:center;">
              <p style="margin:0 0 4px 0;font-size:12px;color:#6B7280;">&copy; ${year} ${BRAND_NAME}. All rights reserved.</p>
              <p style="margin:0;font-size:11px;color:#9CA3AF;">This is an automated security email. Please do not share your verification code with anyone.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

const sendVerificationEmail = async (toEmail, token) => {
  console.log('Sending verification email to:', toEmail);
  const mailOptions = {
    from: getSenderAddress(),
    to: toEmail,
    subject: `${token} is your ${BRAND_NAME} verification code`,
    text: [
      `${BRAND_NAME} — Email Verification`,
      '',
      `Your 6-digit verification code is: ${token}`,
      '',
      'This code expires in 5 minutes.',
      'Never share this code with anyone. If you did not create an account, you can safely ignore this email.',
    ].join('\n'),
    html: buildOtpEmailHtml({
      eyebrow: 'Account Verification',
      title: 'Confirm your email address',
      intro: `Welcome to ${BRAND_NAME}! Please enter the 6-digit verification code below in the app to verify your email address and activate your account.`,
      token,
      expiryMinutes: 5,
      securityNote:
        "For your security, never share this verification code with anyone. If you didn't sign up for Music Collision Radio, you can safely ignore this email.",
    }),
  };

  return transporter.sendMail(mailOptions);
};

const sendPasswordResetEmail = async (toEmail, token) => {
  const mailOptions = {
    from: getSenderAddress(),
    to: toEmail,
    subject: `${token} is your ${BRAND_NAME} password reset code`,
    text: [
      `${BRAND_NAME} — Password Reset`,
      '',
      `Your 6-digit password reset code is: ${token}`,
      '',
      'This code expires in 5 minutes.',
      'If you did not request a password reset, you can safely ignore this email and your password will stay unchanged.',
    ].join('\n'),
    html: buildOtpEmailHtml({
      eyebrow: 'Security Alert',
      title: 'Reset your password',
      intro: `We received a request to reset the password for your ${BRAND_NAME} account. Enter the 6-digit code below in the app to set a new password.`,
      token,
      expiryMinutes: 5,
      securityNote:
        "If you didn't request a password reset, you can safely ignore this email — your account and password remain secure.",
    }),
  };

  return transporter.sendMail(mailOptions);
};

export { sendVerificationEmail, sendPasswordResetEmail }; // ✅ Use ESM export
