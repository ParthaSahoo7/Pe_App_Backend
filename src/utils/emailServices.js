import mongoose from 'mongoose';
import transporter from './emailTransporter.js';
import dotenv from 'dotenv';
dotenv.config();

const BRAND_NAME = 'Music Collision Radio';

function getSenderAddress(env = process.env) {
  const rawFrom = String(env.EMAIL_FROM || '').trim();
  if (rawFrom) return rawFrom;
  const user = String(env.EMAIL_USER || '').trim() || 'no-reply@musiccollisionradio.com';
  return `"${BRAND_NAME}" <${user}>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOtpEmailHtml({ eyebrow, title, intro, token, expiryMinutes = 5, securityNote, brandName = BRAND_NAME }) {
  const year = new Date().getFullYear();
  const safeBrand = escapeHtml(brandName || BRAND_NAME);
  const safeEyebrow = escapeHtml(eyebrow);
  const safeTitle = escapeHtml(title);
  const safeIntro = escapeHtml(intro);
  const safeToken = escapeHtml(token);
  const safeNote = escapeHtml(securityNote);

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F3F4F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F3F4F6;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB;box-shadow:0 8px 24px rgba(11,16,24,0.08);">
          <!-- Dark Branded Header -->
          <tr>
            <td style="background-color:#0B1018;padding:24px 32px;border-bottom:3px solid #FF725E;">
              <span style="display:inline-block;background-color:#FF725E;color:#0B1018;font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;padding:4px 10px;border-radius:999px;margin-bottom:10px;">${safeEyebrow}</span>
              <div style="font-size:22px;font-weight:800;color:#FFFFFF;letter-spacing:0.3px;">${safeBrand}</div>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px 32px 24px 32px;">
              <h1 style="margin:0 0 12px 0;font-size:22px;font-weight:700;color:#111827;">${safeTitle}</h1>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:24px;color:#4B5563;">${safeIntro}</p>

              <!-- 6-Digit OTP Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
                <tr>
                  <td align="center" style="background-color:#0B1018;border:2px solid #FF725E;border-radius:12px;padding:20px 16px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#9CA3AF;margin-bottom:8px;">One-Time Verification Code</div>
                    <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:10px;color:#FFFFFF;padding-left:10px;">${safeToken}</div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 14px 0;font-size:14px;line-height:22px;color:#374151;">
                This code is valid for <strong>${Number(expiryMinutes) || 5} minutes</strong>. Enter it in the ${safeBrand} app to continue.
              </p>

              <div style="background-color:#FFF7ED;border-left:4px solid #FF725E;padding:12px 14px;border-radius:6px;margin-top:16px;">
                <p style="margin:0;font-size:13px;line-height:20px;color:#7C2D12;">${safeNote}</p>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#F9FAFB;padding:20px 32px;border-top:1px solid #E5E7EB;text-align:center;">
              <p style="margin:0 0 4px 0;font-size:12px;color:#6B7280;">&copy; ${year} ${safeBrand}. All rights reserved.</p>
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

function renderVerificationEmail(token = '482916', { brandName = BRAND_NAME } = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  return {
    subject: `${token} is your ${cleanBrand} verification code`,
    text: [
      `${cleanBrand} — Email Verification`,
      '',
      `Your 6-digit verification code is: ${token}`,
      '',
      'This code expires in 5 minutes.',
      'Never share this code with anyone. If you did not create an account, you can safely ignore this email.',
    ].join('\n'),
    html: buildOtpEmailHtml({
      eyebrow: 'Account Verification',
      title: 'Confirm your email address',
      intro: `Welcome to ${cleanBrand}! Please enter the 6-digit verification code below in the app to verify your email address and activate your account.`,
      token,
      expiryMinutes: 5,
      brandName: cleanBrand,
      securityNote:
        `For your security, never share this verification code with anyone. If you didn't sign up for ${cleanBrand}, you can safely ignore this email.`,
    }),
  };
}

function renderPasswordResetEmail(token = '739204', { brandName = BRAND_NAME } = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  return {
    subject: `${token} is your ${cleanBrand} password reset code`,
    text: [
      `${cleanBrand} — Password Reset`,
      '',
      `Your 6-digit password reset code is: ${token}`,
      '',
      'This code expires in 5 minutes.',
      'If you did not request a password reset, you can safely ignore this email and your password will stay unchanged.',
    ].join('\n'),
    html: buildOtpEmailHtml({
      eyebrow: 'Security Alert',
      title: 'Reset your password',
      intro: `We received a request to reset the password for your ${cleanBrand} account. Enter the 6-digit code below in the app to set a new password.`,
      token,
      expiryMinutes: 5,
      brandName: cleanBrand,
      securityNote:
        "If you didn't request a password reset, you can safely ignore this email — your account and password remain secure.",
    }),
  };
}

function renderDiagnosticTestEmail({
  recipient = 'admin@musiccollisionradio.com',
  adminName = 'Admin',
  brandName = BRAND_NAME,
  timestamp = new Date().toISOString(),
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const safeBrand = escapeHtml(cleanBrand);
  const safeAdmin = escapeHtml(adminName);
  const safeRecipient = escapeHtml(recipient);
  const safeTime = escapeHtml(timestamp);
  const year = new Date().getFullYear();

  return {
    subject: `${cleanBrand} — Admin SMTP Diagnostic Test`,
    text: `Hello ${adminName}, your SMTP email pipeline is working properly (${timestamp}). Target: ${recipient}.`,
    html: `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SMTP Diagnostic Test</title>
</head>
<body style="margin:0;padding:0;background-color:#F3F4F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F3F4F6;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB;">
          <tr>
            <td style="background-color:#0B1018;padding:24px 32px;border-bottom:3px solid #FF725E;">
              <span style="display:inline-block;background-color:#10B981;color:#052E16;font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;padding:4px 10px;border-radius:999px;margin-bottom:10px;">System Diagnostic</span>
              <div style="font-size:22px;font-weight:800;color:#FFFFFF;">${safeBrand}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 12px 0;font-size:21px;font-weight:700;color:#111827;">SMTP Email Pipeline Verified</h1>
              <p style="margin:0 0 20px 0;font-size:15px;line-height:24px;color:#4B5563;">
                Hello <strong>${safeAdmin}</strong>, this automated test confirms that outgoing transactional emails from <strong>${safeBrand}</strong> are properly authenticated and deliverable.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;padding:16px;">
                <tr>
                  <td style="font-size:13px;color:#374151;line-height:22px;">
                    <div><strong>Recipient:</strong> ${safeRecipient}</div>
                    <div><strong>Transport:</strong> Gmail SMTP Pool (Nodemailer)</div>
                    <div><strong>Generated At:</strong> ${safeTime}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#F9FAFB;padding:18px 32px;border-top:1px solid #E5E7EB;text-align:center;">
              <p style="margin:0;font-size:12px;color:#6B7280;">&copy; ${year} ${safeBrand} Admin Portal</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `.trim(),
  };
}

function formatMoneyAmount({ amountCents, amountDollars, currency = 'usd' } = {}) {
  const numericDollars =
    Number.isFinite(Number(amountCents))
      ? Number(amountCents) / 100
      : Number.isFinite(Number(amountDollars))
        ? Number(amountDollars)
        : 0;
  const code = String(currency || 'usd').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    }).format(numericDollars);
  } catch {
    return `$${numericDollars.toFixed(2)} ${code}`;
  }
}

function formatReadableDate(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function buildBrandedEmailHtml({
  eyebrow = 'Notification',
  badgeText,
  badgeBg = '#FF725E',
  badgeColor = '#0B1018',
  title,
  greeting,
  intro,
  details = [],
  items = [],
  itemsHeading = 'Order Summary',
  highlightNote,
  highlightTone = 'amber',
  footerNote = 'This is an automated message from your account and platform activity.',
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const year = new Date().getFullYear();
  const safeBrand = escapeHtml(brandName || BRAND_NAME);
  const safeEyebrow = escapeHtml(eyebrow);
  const safeBadge = escapeHtml(badgeText || eyebrow);
  const safeTitle = escapeHtml(title);
  const safeGreeting = greeting ? escapeHtml(greeting) : '';
  const safeIntro = escapeHtml(intro);
  const safeFooter = escapeHtml(footerNote);
  const safeSupport = String(supportEmail || '').trim();

  const noteColors =
    highlightTone === 'green'
      ? { bg: '#ECFDF5', border: '#10B981', text: '#065F46' }
      : highlightTone === 'red'
        ? { bg: '#FEF2F2', border: '#EF4444', text: '#991B1B' }
        : highlightTone === 'blue'
          ? { bg: '#EFF6FF', border: '#3B82F6', text: '#1E3A8A' }
          : { bg: '#FFF7ED', border: '#FF725E', text: '#7C2D12' };

  const visibleDetails = Array.isArray(details)
    ? details.filter((row) => row && row.label && row.value !== undefined && row.value !== null && String(row.value).trim() !== '')
    : [];

  const detailRowsHtml = visibleDetails.length
    ? `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;padding:12px 16px;margin:0 0 20px 0;">
        ${visibleDetails
          .map(
            (row, idx) => `
          <tr>
            <td style="padding:7px 0;font-size:13px;color:#6B7280;${idx < visibleDetails.length - 1 ? 'border-bottom:1px solid #E5E7EB;' : ''}width:38%;vertical-align:top;">${escapeHtml(row.label)}</td>
            <td style="padding:7px 0 7px 12px;font-size:13px;font-weight:600;color:#111827;${idx < visibleDetails.length - 1 ? 'border-bottom:1px solid #E5E7EB;' : ''}text-align:right;vertical-align:top;">${escapeHtml(row.value)}</td>
          </tr>`
          )
          .join('')}
      </table>
    `
    : '';

  const visibleItems = Array.isArray(items) ? items.filter((item) => item && item.title) : [];
  const itemsHtml = visibleItems.length
    ? `
      <div style="margin:0 0 20px 0;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#6B7280;margin-bottom:8px;">${escapeHtml(itemsHeading)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:10px;padding:8px 16px;">
          ${visibleItems
            .map((item, idx) => {
              const metaParts = [
                item.size ? `Size ${item.size}` : null,
                item.color ? item.color : null,
                `Qty ${Number(item.quantity) || 1}`,
              ].filter(Boolean);
              return `
          <tr>
            <td style="padding:10px 0;font-size:13px;color:#111827;${idx < visibleItems.length - 1 ? 'border-bottom:1px solid #F3F4F6;' : ''}">
              <div style="font-weight:600;">${escapeHtml(item.title)}</div>
              <div style="font-size:12px;color:#6B7280;margin-top:2px;">${escapeHtml(metaParts.join(' · '))}</div>
            </td>
            <td style="padding:10px 0 10px 12px;font-size:13px;font-weight:700;color:#111827;text-align:right;white-space:nowrap;${idx < visibleItems.length - 1 ? 'border-bottom:1px solid #F3F4F6;' : ''}">
              ${escapeHtml(item.priceLabel || '')}
            </td>
          </tr>`;
            })
            .join('')}
        </table>
      </div>
    `
    : '';

  const highlightHtml = highlightNote
    ? `
      <div style="background-color:${noteColors.bg};border-left:4px solid ${noteColors.border};padding:12px 14px;border-radius:6px;margin-top:4px;">
        <p style="margin:0;font-size:13px;line-height:20px;color:${noteColors.text};">${escapeHtml(highlightNote)}</p>
      </div>
    `
    : '';

  const supportLineHtml = safeSupport
    ? `<p style="margin:6px 0 0 0;font-size:11px;color:#9CA3AF;">Need help? Contact ${escapeHtml(safeSupport)}</p>`
    : '';

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F3F4F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F3F4F6;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB;box-shadow:0 8px 24px rgba(11,16,24,0.08);">
          <tr>
            <td style="background-color:#0B1018;padding:24px 32px;border-bottom:3px solid #FF725E;">
              <span style="display:inline-block;background-color:${badgeBg};color:${badgeColor};font-size:11px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;padding:4px 10px;border-radius:999px;margin-bottom:10px;">${safeBadge}</span>
              <div style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#9CA3AF;margin-bottom:2px;">${safeEyebrow}</div>
              <div style="font-size:22px;font-weight:800;color:#FFFFFF;letter-spacing:0.3px;">${safeBrand}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 32px 26px 32px;">
              <h1 style="margin:0 0 12px 0;font-size:21px;font-weight:700;color:#111827;">${safeTitle}</h1>
              ${safeGreeting ? `<p style="margin:0 0 8px 0;font-size:15px;font-weight:600;color:#1F2937;">${safeGreeting}</p>` : ''}
              <p style="margin:0 0 20px 0;font-size:15px;line-height:24px;color:#4B5563;">${safeIntro}</p>
              ${itemsHtml}
              ${detailRowsHtml}
              ${highlightHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F9FAFB;padding:18px 32px;border-top:1px solid #E5E7EB;text-align:center;">
              <p style="margin:0 0 4px 0;font-size:12px;color:#6B7280;">&copy; ${year} ${safeBrand}. All rights reserved.</p>
              <p style="margin:0;font-size:11px;color:#9CA3AF;">${safeFooter}</p>
              ${supportLineHtml}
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

function renderWelcomeVerifiedEmail({
  userName = 'Aria Listener',
  email = 'listener@musiccollisionradio.com',
  authProvider = 'email',
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const providerLabel =
    authProvider === 'google'
      ? 'Google Sign-In'
      : authProvider === 'apple'
        ? 'Apple Sign-In'
        : 'Verified Email & Password';

  return {
    subject: `Welcome to ${cleanBrand} — Your account is ready`,
    text: [
      `Hi ${userName},`,
      '',
      `Welcome to ${cleanBrand}! Your email (${email}) is verified and your account is active via ${providerLabel}.`,
      'You can now stream curated playlists, radio broadcasts, albums, videos, and shop official artist merch.',
      '',
      `— The ${cleanBrand} Team`,
    ].join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Onboarding',
      badgeText: 'Account Verified',
      badgeBg: '#10B981',
      badgeColor: '#052E16',
      title: `Welcome to ${cleanBrand}`,
      greeting: `Hi ${userName},`,
      intro: `Your ${cleanBrand} account is officially verified and ready. Jump in to explore radio channels, curated albums, podcasts, videos, and artist merch.`,
      details: [
        { label: 'Account Email', value: email },
        { label: 'Sign-In Method', value: providerLabel },
        { label: 'Account Status', value: 'Verified & Active' },
      ],
      highlightNote:
        'Tip: Follow your favorite artists to get instant alerts on new drops, live shows, and limited merch releases.',
      highlightTone: 'green',
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderPasswordChangedEmail({
  userName = 'Aria Listener',
  email = 'listener@musiccollisionradio.com',
  method = 'account_settings',
  changedAt = new Date().toISOString(),
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const formattedTime = formatReadableDate(changedAt);
  const methodLabel =
    method === 'password_reset' ? 'One-Time Password Reset' : 'In-App Account Settings';

  return {
    subject: `Security alert: Your ${cleanBrand} password was changed`,
    text: [
      `Hi ${userName},`,
      '',
      `The password for your ${cleanBrand} account (${email}) was updated (${methodLabel}) at ${formattedTime}.`,
      'All prior sign-in tokens have been invalidated for your protection.',
      "If you did not make this change, reset your password immediately or contact support.",
    ].join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Account Security',
      badgeText: 'Password Updated',
      badgeBg: '#F59E0B',
      badgeColor: '#451A03',
      title: 'Your Password Was Changed',
      greeting: `Hi ${userName},`,
      intro: `We're confirming that the password for your ${cleanBrand} account was successfully changed.`,
      details: [
        { label: 'Account', value: email },
        { label: 'Change Method', value: methodLabel },
        { label: 'Session Security', value: 'Prior tokens revoked' },
        { label: 'Changed At', value: formattedTime },
      ],
      highlightNote:
        "Didn't make this change? Reset your password right away in the app or reach out to our support team immediately.",
      highlightTone: 'amber',
      brandName: cleanBrand,
      supportEmail,
      footerNote: 'Automated security notification — keep your account credentials private.',
    }),
  };
}

function renderAccountDeletedEmail({
  userName = 'Aria Listener',
  email = 'listener@musiccollisionradio.com',
  deletedAt = new Date().toISOString(),
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const formattedTime = formatReadableDate(deletedAt);

  return {
    subject: `Your ${cleanBrand} account has been closed`,
    text: [
      `Hi ${userName},`,
      '',
      `This confirms that your ${cleanBrand} account (${email}) has been deleted at ${formattedTime} and all active device sessions have been revoked.`,
      'If this was accidental or unauthorized, please contact our support team as soon as possible.',
    ].join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Account Lifecycle',
      badgeText: 'Account Closed',
      badgeBg: '#EF4444',
      badgeColor: '#FFFFFF',
      title: 'Account Deletion Confirmed',
      greeting: `Hi ${userName},`,
      intro: `Your ${cleanBrand} profile has been marked deleted and all active device sign-ins have been signed out.`,
      details: [
        { label: 'Closed Account', value: email },
        { label: 'Sessions & Tokens', value: 'Revoked across all devices' },
        { label: 'Processed At', value: formattedTime },
      ],
      highlightNote:
        'Thank you for listening with us. If you did not authorize this account closure, contact support immediately.',
      highlightTone: 'red',
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderOrderConfirmationEmail({
  customerName = 'Aria Listener',
  orderId = 'MCR-20489',
  invoiceNumber = '',
  items = [
    {
      title: 'Midnight Collision Heavyweight Hoodie',
      size: 'L',
      color: 'Obsidian Black',
      quantity: 1,
      unitPriceCents: 6499,
    },
  ],
  subtotalCents,
  shippingCents = 700,
  taxCents = 0,
  discountCents = 0,
  totalAmount = 71.99,
  currency = 'usd',
  shippingAddress,
  billingAddress,
  billingSameAsShipping,
  placedAt = new Date().toISOString(),
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const shortOrderId = String(orderId || 'ORDER').slice(-8).toUpperCase();
  const formattedItems = (Array.isArray(items) ? items : []).map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitCents = Number.isFinite(Number(item.unitPriceCents)) ? Number(item.unitPriceCents) : 0;
    return {
      title: item.title || 'Merch Item',
      size: item.size || '',
      color: item.color || '',
      quantity: qty,
      priceLabel: unitCents ? formatMoneyAmount({ amountCents: unitCents * qty, currency }) : '',
    };
  });

  const computedTotalLabel = formatMoneyAmount({ amountDollars: totalAmount, currency });
  const addr = shippingAddress && typeof shippingAddress === 'object' ? shippingAddress : null;
  const addressLine = addr
    ? [addr.street || addr.line1, addr.city, addr.state, addr.postalCode, addr.country].filter(Boolean).join(', ')
    : '';
  const billAddr = billingAddress && typeof billingAddress === 'object' ? billingAddress : null;
  const billingLine = billAddr
    ? [billAddr.street || billAddr.line1, billAddr.city, billAddr.state, billAddr.postalCode, billAddr.country].filter(Boolean).join(', ')
    : '';

  const details = [
    invoiceNumber ? { label: 'Invoice Number', value: invoiceNumber } : null,
    { label: 'Order Number', value: `#${shortOrderId}` },
    Number.isFinite(Number(subtotalCents))
      ? { label: 'Subtotal', value: formatMoneyAmount({ amountCents: subtotalCents, currency }) }
      : null,
    Number(shippingCents) > 0
      ? { label: 'Shipping', value: formatMoneyAmount({ amountCents: shippingCents, currency }) }
      : null,
    Number(taxCents) > 0
      ? { label: 'Tax', value: formatMoneyAmount({ amountCents: taxCents, currency }) }
      : null,
    Number(discountCents) > 0
      ? { label: 'Discount', value: `-${formatMoneyAmount({ amountCents: discountCents, currency })}` }
      : null,
    { label: 'Total Paid', value: computedTotalLabel },
    addressLine ? { label: 'Ship To', value: addressLine } : null,
    billingLine
      ? {
          label: 'Bill To',
          value: billingSameAsShipping !== false ? `${billingLine} (Same as shipping)` : billingLine,
        }
      : null,
    { label: 'Order Date', value: formatReadableDate(placedAt) },
  ].filter(Boolean);

  return {
    subject: `Order confirmed (#${shortOrderId}) — ${cleanBrand} Merch`,
    text: [
      `Hi ${customerName},`,
      '',
      `Thanks for your order #${shortOrderId} with ${cleanBrand}!`,
      `Total paid: ${computedTotalLabel}`,
      ...formattedItems.map((i) => `- ${i.title} x${i.quantity} ${i.priceLabel}`.trim()),
      addressLine ? `Shipping to: ${addressLine}` : '',
      "We'll email you tracking details as soon as your package leaves our warehouse.",
    ]
      .filter(Boolean)
      .join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Merch Store Receipt',
      badgeText: 'Payment Confirmed',
      badgeBg: '#10B981',
      badgeColor: '#052E16',
      title: `Thanks for your order, #${shortOrderId}!`,
      greeting: `Hi ${customerName},`,
      intro: `Your payment of ${computedTotalLabel} is confirmed and we're preparing your official merch for dispatch.`,
      items: formattedItems,
      itemsHeading: 'Purchased Items',
      details,
      highlightNote:
        "You'll receive another update with live carrier tracking as soon as your shipment is dispatched.",
      highlightTone: 'green',
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderOrderFulfillmentEmail({
  customerName = 'Aria Listener',
  orderId = 'MCR-20489',
  invoiceNumber = '',
  status = 'shipped',
  carrier = 'UPS',
  trackingNumber = '1Z999AA10123456784',
  trackingUrl = 'https://www.ups.com/track',
  estimatedDeliveryAt,
  note = '',
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const shortOrderId = String(orderId || 'ORDER').slice(-8).toUpperCase();
  const normalizedStatus = String(status || 'shipped').toLowerCase();

  const meta =
    normalizedStatus === 'delivered'
      ? {
          badge: 'Delivered',
          badgeBg: '#10B981',
          badgeColor: '#052E16',
          tone: 'green',
          subject: `Delivered — Order #${shortOrderId}`,
          title: `Order #${shortOrderId} Has Arrived`,
          intro: `Great news! Carrier records show your ${cleanBrand} merch order has been delivered.`,
          defaultNote: 'Enjoy your merch! If anything in the box looks off, reply to our support team within 14 days.',
        }
      : normalizedStatus === 'out_for_delivery'
        ? {
            badge: 'Out for Delivery',
            badgeBg: '#3B82F6',
            badgeColor: '#FFFFFF',
            tone: 'blue',
            subject: `Out for delivery today — Order #${shortOrderId}`,
            title: `Order #${shortOrderId} Is Out for Delivery`,
            intro: `Your ${cleanBrand} shipment is on the local delivery vehicle and expected soon.`,
            defaultNote: 'Keep an eye on your doorstep or building mailroom today.',
          }
        : normalizedStatus === 'processing'
          ? {
              badge: 'Packing Order',
              badgeBg: '#F59E0B',
              badgeColor: '#451A03',
              tone: 'amber',
              subject: `Packing your order #${shortOrderId}`,
              title: `We're Packing Order #${shortOrderId}`,
              intro: `Our fulfillment team has picked your items and is preparing your parcel for carrier handoff.`,
              defaultNote: 'Carrier tracking will appear as soon as the shipping label is scanned.',
            }
          : {
              badge: 'Shipped',
              badgeBg: '#FF725E',
              badgeColor: '#0B1018',
              tone: 'blue',
              subject: `Your order #${shortOrderId} has shipped`,
              title: `Order #${shortOrderId} Is On the Way`,
              intro: `Your ${cleanBrand} merch order has left our fulfillment center and is en route to you.`,
              defaultNote: 'Carrier scans may take a few hours to appear after initial pickup.',
            };

  const details = [
    invoiceNumber ? { label: 'Invoice Number', value: invoiceNumber } : null,
    { label: 'Order Number', value: `#${shortOrderId}` },
    { label: 'Fulfillment Status', value: meta.badge },
    carrier ? { label: 'Carrier', value: carrier } : null,
    trackingNumber ? { label: 'Tracking Number', value: trackingNumber } : null,
    trackingUrl ? { label: 'Tracking Link', value: trackingUrl } : null,
    estimatedDeliveryAt ? { label: 'Estimated Delivery', value: formatReadableDate(estimatedDeliveryAt) } : null,
  ].filter(Boolean);

  return {
    subject: meta.subject,
    text: [
      `Hi ${customerName},`,
      '',
      meta.intro,
      `Order: #${shortOrderId} (${meta.badge})`,
      carrier ? `Carrier: ${carrier}` : '',
      trackingNumber ? `Tracking Number: ${trackingNumber}` : '',
      trackingUrl ? `Track here: ${trackingUrl}` : '',
      note || meta.defaultNote,
    ]
      .filter(Boolean)
      .join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Shipping & Delivery',
      badgeText: meta.badge,
      badgeBg: meta.badgeBg,
      badgeColor: meta.badgeColor,
      title: meta.title,
      greeting: `Hi ${customerName},`,
      intro: meta.intro,
      details,
      highlightNote: note || meta.defaultNote,
      highlightTone: meta.tone,
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderOrderRefundEmail({
  customerName = 'Aria Listener',
  orderId = 'MCR-20489',
  refundAmountCents,
  refundAmountDollars = 71.99,
  currency = 'usd',
  reason = 'Approved by customer support',
  refundedAt = new Date().toISOString(),
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const shortOrderId = String(orderId || 'ORDER').slice(-8).toUpperCase();
  const formattedRefund = formatMoneyAmount({
    amountCents: refundAmountCents,
    amountDollars: refundAmountDollars,
    currency,
  });

  return {
    subject: `Refund processed (${formattedRefund}) — Order #${shortOrderId}`,
    text: [
      `Hi ${customerName},`,
      '',
      `We have issued a refund of ${formattedRefund} for your ${cleanBrand} order #${shortOrderId}.`,
      reason ? `Reason: ${reason}` : '',
      'Please allow 3-5 business days for your bank or card issuer to post the credit.',
    ]
      .filter(Boolean)
      .join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Billing & Refunds',
      badgeText: 'Refund Issued',
      badgeBg: '#3B82F6',
      badgeColor: '#FFFFFF',
      title: `Refund Processed for #${shortOrderId}`,
      greeting: `Hi ${customerName},`,
      intro: `A refund of ${formattedRefund} has been issued back to your original payment method.`,
      details: [
        { label: 'Order Number', value: `#${shortOrderId}` },
        { label: 'Refund Amount', value: formattedRefund },
        { label: 'Reason', value: reason || 'Standard refund' },
        { label: 'Posting Timeline', value: '3–5 business days' },
        { label: 'Processed At', value: formatReadableDate(refundedAt) },
      ],
      highlightNote:
        'Funds return automatically to the card or payment account used at checkout.',
      highlightTone: 'blue',
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderSubscriptionLifecycleEmail({
  userName = 'Aria Listener',
  planName = 'All Access Pass',
  eventType = 'purchased',
  billingCycle = 'monthly',
  source = 'apple',
  expiresAt,
  note = '',
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const normalized = String(eventType || 'purchased').toLowerCase();

  const sourceLabels = {
    apple: 'Apple App Store',
    google: 'Google Play Billing',
    admin_grant: 'Admin Membership Grant',
  };
  const sourceLabel = sourceLabels[source] || String(source || 'App Subscription');

  const eventMap = {
    granted: {
      badge: 'Access Granted',
      badgeBg: '#10B981',
      badgeColor: '#052E16',
      tone: 'green',
      subject: `Your ${cleanBrand} ${planName} membership is active`,
      title: `${planName} Access Granted`,
      intro: `An administrator has activated ${planName} on your ${cleanBrand} account.`,
      defaultNote: 'Enjoy ad-free streaming, offline downloads, and exclusive content right away.',
    },
    purchased: {
      badge: 'Membership Active',
      badgeBg: '#10B981',
      badgeColor: '#052E16',
      tone: 'green',
      subject: `Welcome to ${planName} on ${cleanBrand}`,
      title: `Your ${planName} Plan Is Active`,
      intro: `Thanks for subscribing to ${planName}! Your premium perks are unlocked across your devices.`,
      defaultNote: 'Manage or switch your subscription anytime through your app store billing settings.',
    },
    upgraded: {
      badge: 'Plan Upgraded',
      badgeBg: '#10B981',
      badgeColor: '#052E16',
      tone: 'green',
      subject: `Membership upgraded to ${planName}`,
      title: `Upgraded to ${planName}`,
      intro: `Your ${cleanBrand} subscription has been upgraded to ${planName}.`,
      defaultNote: 'Your expanded perks and higher tier benefits take effect immediately.',
    },
    downgraded: {
      badge: 'Plan Updated',
      badgeBg: '#3B82F6',
      badgeColor: '#FFFFFF',
      tone: 'blue',
      subject: `Your ${cleanBrand} plan changed to ${planName}`,
      title: `Subscription Changed to ${planName}`,
      intro: `Your ${cleanBrand} membership has been updated to ${planName}.`,
      defaultNote: 'Your updated tier entitlements are now reflected on your account.',
    },
    resumed: {
      badge: 'Membership Resumed',
      badgeBg: '#10B981',
      badgeColor: '#052E16',
      tone: 'green',
      subject: `Your ${planName} membership is active again`,
      title: `${planName} Resumed`,
      intro: `Your ${planName} membership has been reactivated.`,
      defaultNote: 'All subscriber features have been restored.',
    },
    paused: {
      badge: 'Membership Paused',
      badgeBg: '#F59E0B',
      badgeColor: '#451A03',
      tone: 'amber',
      subject: `Your ${cleanBrand} ${planName} membership is paused`,
      title: `${planName} Paused`,
      intro: `Your ${planName} subscription has been paused.`,
      defaultNote: 'Premium perks are suspended until your subscription is resumed.',
    },
    grace: {
      badge: 'Billing Action Needed',
      badgeBg: '#F59E0B',
      badgeColor: '#451A03',
      tone: 'amber',
      subject: `Action needed: Renewal issue on your ${planName} plan`,
      title: 'Subscription Billing Grace Period',
      intro: `Your recent ${planName} renewal hit a payment issue. You are currently in a billing grace period so you don't lose access immediately.`,
      defaultNote: 'Please update your payment method in the Apple App Store or Google Play Store to avoid interruption.',
    },
    cancelled: {
      badge: 'Auto-Renew Off',
      badgeBg: '#F59E0B',
      badgeColor: '#451A03',
      tone: 'amber',
      subject: `Cancellation confirmed for ${planName}`,
      title: `${planName} Cancellation Confirmed`,
      intro: `Your ${planName} subscription auto-renewal has been cancelled.`,
      defaultNote: 'You keep full member benefits through the end of your current paid period.',
    },
    revoked: {
      badge: 'Access Revoked',
      badgeBg: '#EF4444',
      badgeColor: '#FFFFFF',
      tone: 'red',
      subject: `Update on your ${cleanBrand} ${planName} access`,
      title: `${planName} Access Ended`,
      intro: `Your ${planName} entitlement is no longer active on your ${cleanBrand} account.`,
      defaultNote: 'If you believe this happened in error, please contact support.',
    },
  };

  const meta = eventMap[normalized] || eventMap.purchased;
  const details = [
    { label: 'Plan', value: planName },
    { label: 'Status', value: meta.badge },
    billingCycle ? { label: 'Billing Cycle', value: String(billingCycle) } : null,
    { label: 'Source', value: sourceLabel },
    expiresAt ? { label: 'Period Ends / Renews', value: formatReadableDate(expiresAt) } : null,
  ].filter(Boolean);

  return {
    subject: meta.subject,
    text: [
      `Hi ${userName},`,
      '',
      meta.intro,
      `Plan: ${planName} (${meta.badge})`,
      expiresAt ? `Period end: ${formatReadableDate(expiresAt)}` : '',
      note || meta.defaultNote,
    ]
      .filter(Boolean)
      .join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Membership & Billing',
      badgeText: meta.badge,
      badgeBg: meta.badgeBg,
      badgeColor: meta.badgeColor,
      title: meta.title,
      greeting: `Hi ${userName},`,
      intro: meta.intro,
      details,
      highlightNote: note || meta.defaultNote,
      highlightTone: meta.tone,
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderCreatorApplicationDecisionEmail({
  applicantName = 'Aria Vance',
  stageName = 'Aria Vance',
  decision = 'approved',
  reviewNote = 'Welcome to Creator Studio! Your verified artist workspace, album builder, track uploads, and analytics are now active.',
  reviewedAt = new Date().toISOString(),
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const normalized = String(decision || 'approved').toLowerCase();

  const meta =
    normalized === 'approved'
      ? {
          badge: 'Approved Artist',
          badgeBg: '#10B981',
          badgeColor: '#052E16',
          tone: 'green',
          subject: `Congratulations! Your ${cleanBrand} Creator application is approved`,
          title: 'Welcome to Creator Studio!',
          intro: `Your creator verification application for ${stageName} has been approved. Your artist profile, release manager, and analytics are now unlocked.`,
        }
      : normalized === 'changes_requested'
        ? {
            badge: 'Changes Requested',
            badgeBg: '#F59E0B',
            badgeColor: '#451A03',
            tone: 'amber',
            subject: `Action needed on your ${cleanBrand} Creator application`,
            title: 'Updates Requested on Your Application',
            intro: `Our curation team reviewed your creator application for ${stageName} and requested a few quick updates before approval.`,
          }
        : {
            badge: 'Not Approved',
            badgeBg: '#EF4444',
            badgeColor: '#FFFFFF',
            tone: 'red',
            subject: `Update on your ${cleanBrand} Creator application`,
            title: 'Creator Application Update',
            intro: `Thank you for applying to ${cleanBrand} Creator Studio as ${stageName}. After review, we couldn't approve this submission right now.`,
          };

  return {
    subject: meta.subject,
    text: [
      `Hi ${applicantName},`,
      '',
      meta.intro,
      `Decision: ${meta.badge}`,
      reviewNote ? `Reviewer note: ${reviewNote}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Creator Verification',
      badgeText: meta.badge,
      badgeBg: meta.badgeBg,
      badgeColor: meta.badgeColor,
      title: meta.title,
      greeting: `Hi ${applicantName},`,
      intro: meta.intro,
      details: [
        { label: 'Artist / Stage Name', value: stageName },
        { label: 'Review Status', value: meta.badge },
        { label: 'Reviewed At', value: formatReadableDate(reviewedAt) },
      ],
      highlightNote:
        reviewNote ||
        'Open the Creator Studio tab in the app to inspect your verification details.',
      highlightTone: meta.tone,
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

function renderCreatorReleaseModerationEmail({
  creatorName = 'Aria Vance',
  artistName = 'Aria Vance',
  releaseTitle = 'Midnight Echoes',
  releaseKind = 'album',
  releaseSubtype = 'LP',
  decision = 'approved',
  reviewNote = 'Approved for catalog release. Live streaming and studio analytics are active.',
  reviewedAt = new Date().toISOString(),
  brandName = BRAND_NAME,
  supportEmail = '',
} = {}) {
  const cleanBrand = brandName || BRAND_NAME;
  const normalized = String(decision || 'approved').toLowerCase();
  const kindLabel = releaseKind === 'album' ? `Album (${releaseSubtype || 'Release'})` : String(releaseKind || 'Release');

  const meta =
    normalized === 'approved' || normalized === 'published'
      ? {
          badge: 'Approved & Live',
          badgeBg: '#10B981',
          badgeColor: '#052E16',
          tone: 'green',
          subject: `Approved & live: "${releaseTitle}" on ${cleanBrand}`,
          title: `Release Approved: "${releaseTitle}"`,
          intro: `Great news! Your ${kindLabel.toLowerCase()} submission "${releaseTitle}" by ${artistName} passed moderation and is now live in the catalog.`,
        }
      : normalized === 'changes_requested'
        ? {
            badge: 'Changes Requested',
            badgeBg: '#F59E0B',
            badgeColor: '#451A03',
            tone: 'amber',
            subject: `Changes requested for "${releaseTitle}"`,
            title: `Updates Needed: "${releaseTitle}"`,
            intro: `Our moderation team reviewed "${releaseTitle}" by ${artistName} and requested changes before publishing.`,
          }
        : {
            badge: 'Not Approved',
            badgeBg: '#EF4444',
            badgeColor: '#FFFFFF',
            tone: 'red',
            subject: `Release review update: "${releaseTitle}"`,
            title: `Release Not Approved: "${releaseTitle}"`,
            intro: `Your submission "${releaseTitle}" by ${artistName} could not be approved in its current form.`,
          };

  return {
    subject: meta.subject,
    text: [
      `Hi ${creatorName},`,
      '',
      meta.intro,
      `Release: ${releaseTitle} (${kindLabel})`,
      `Decision: ${meta.badge}`,
      reviewNote ? `Moderator note: ${reviewNote}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    html: buildBrandedEmailHtml({
      eyebrow: 'Content Moderation',
      badgeText: meta.badge,
      badgeBg: meta.badgeBg,
      badgeColor: meta.badgeColor,
      title: meta.title,
      greeting: `Hi ${creatorName},`,
      intro: meta.intro,
      details: [
        { label: 'Title', value: releaseTitle },
        { label: 'Format', value: kindLabel },
        { label: 'Artist', value: artistName },
        { label: 'Decision', value: meta.badge },
        { label: 'Reviewed At', value: formatReadableDate(reviewedAt) },
      ],
      highlightNote:
        reviewNote ||
        'Visit Creator Studio in the app to manage this release and monitor listener analytics.',
      highlightTone: meta.tone,
      brandName: cleanBrand,
      supportEmail,
    }),
  };
}

async function resolveBrandEmailContext() {
  const fallback = { brandName: BRAND_NAME, supportEmail: '' };
  try {
    if (mongoose.connection?.readyState !== 1) return fallback;
    const SettingsModel = mongoose.models?.PlatformSettings;
    if (!SettingsModel) return fallback;
    const doc = await SettingsModel.findOne().select('legal').lean();
    return {
      brandName: String(doc?.legal?.brandName || '').trim() || BRAND_NAME,
      supportEmail: String(doc?.legal?.supportEmail || '').trim(),
    };
  } catch {
    return fallback;
  }
}

async function safeSendLifecycleEmail(toEmail, renderFn, payload = {}, label = 'lifecycle') {
  const cleanRecipient = String(toEmail || '').trim();
  if (!cleanRecipient || !cleanRecipient.includes('@')) {
    return { skipped: true, reason: 'missing_recipient' };
  }
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    return { skipped: true, reason: 'smtp_unconfigured' };
  }
  try {
    const brandCtx = await resolveBrandEmailContext();
    const rendered = renderFn({
      ...brandCtx,
      ...payload,
    });
    return await transporter.sendMail({
      from: getSenderAddress(),
      to: cleanRecipient,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  } catch (err) {
    console.warn(`[emailServices] Non-blocking ${label} email failed for ${cleanRecipient}:`, err?.message || err);
    return { skipped: true, error: err?.message || 'send_failed' };
  }
}

const sendVerificationEmail = async (toEmail, token) => {
  console.log('Sending verification email to:', toEmail);
  const rendered = renderVerificationEmail(token);
  const mailOptions = {
    from: getSenderAddress(),
    to: toEmail,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  };

  return transporter.sendMail(mailOptions);
};

const sendPasswordResetEmail = async (toEmail, token) => {
  const rendered = renderPasswordResetEmail(token);
  const mailOptions = {
    from: getSenderAddress(),
    to: toEmail,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  };

  return transporter.sendMail(mailOptions);
};

const sendWelcomeVerifiedEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderWelcomeVerifiedEmail, payload, 'welcome_verified');

const sendPasswordChangedEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderPasswordChangedEmail, payload, 'password_changed');

const sendAccountDeletedEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderAccountDeletedEmail, payload, 'account_deleted');

const sendOrderConfirmationEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderOrderConfirmationEmail, payload, 'order_confirmation');

const sendOrderFulfillmentEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderOrderFulfillmentEmail, payload, 'order_fulfillment');

const sendOrderRefundEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderOrderRefundEmail, payload, 'order_refund');

const sendSubscriptionLifecycleEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(toEmail, renderSubscriptionLifecycleEmail, payload, 'subscription_lifecycle');

const sendCreatorApplicationDecisionEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(
    toEmail,
    renderCreatorApplicationDecisionEmail,
    payload,
    'creator_application_decision'
  );

const sendCreatorReleaseModerationEmail = (toEmail, payload) =>
  safeSendLifecycleEmail(
    toEmail,
    renderCreatorReleaseModerationEmail,
    payload,
    'creator_release_moderation'
  );

export {
  getSenderAddress,
  renderVerificationEmail,
  renderPasswordResetEmail,
  renderDiagnosticTestEmail,
  renderWelcomeVerifiedEmail,
  renderPasswordChangedEmail,
  renderAccountDeletedEmail,
  renderOrderConfirmationEmail,
  renderOrderFulfillmentEmail,
  renderOrderRefundEmail,
  renderSubscriptionLifecycleEmail,
  renderCreatorApplicationDecisionEmail,
  renderCreatorReleaseModerationEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeVerifiedEmail,
  sendPasswordChangedEmail,
  sendAccountDeletedEmail,
  sendOrderConfirmationEmail,
  sendOrderFulfillmentEmail,
  sendOrderRefundEmail,
  sendSubscriptionLifecycleEmail,
  sendCreatorApplicationDecisionEmail,
  sendCreatorReleaseModerationEmail,
};
