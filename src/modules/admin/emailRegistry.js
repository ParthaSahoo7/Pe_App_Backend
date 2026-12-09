import {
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
} from '../../utils/emailServices.js';

function maskEmailAddress(raw) {
  const clean = String(raw || '').trim();
  const at = clean.indexOf('@');
  if (at <= 1) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  return `${local.slice(0, 2)}***@${domain}`;
}

export function buildAdminEmailRegistry({ settings = {}, env = process.env } = {}) {
  const legal = settings?.legal || {};
  const brandName = String(legal.brandName || 'Music Collision Radio').trim() || 'Music Collision Radio';
  const supportEmail = String(legal.supportEmail || '').trim();
  const smtpUser = String(env.EMAIL_USER || '').trim();
  const smtpPassSet = Boolean(String(env.EMAIL_PASS || '').trim());
  const smtpConfigured = Boolean(smtpUser && smtpPassSet);
  const senderAddress = getSenderAddress(env);

  const sampleContext = {
    brandName,
    supportEmail,
    recipient: smtpUser || 'listener@example.com',
    adminName: 'Admin',
  };

  const verificationPreview = renderVerificationEmail('482916', { brandName });
  const resetPreview = renderPasswordResetEmail('739204', { brandName });
  const diagPreview = renderDiagnosticTestEmail({
    recipient: sampleContext.recipient,
    adminName: 'Admin',
    brandName,
    timestamp: '2026-12-09T09:00:00.000Z',
  });
  const shippingPreview = renderOrderFulfillmentEmail({
    customerName: 'Aria Listener',
    orderId: '67580000000000020489',
    status: 'shipped',
    carrier: 'UPS',
    trackingNumber: '1Z999AA10123456784',
    trackingUrl: 'https://www.ups.com/track?tracknum=1Z999AA10123456784',
    estimatedDeliveryAt: '2026-12-12T18:00:00.000Z',
    note: 'Dispatched from Los Angeles fulfillment hub.',
    brandName,
    supportEmail,
  });
  const refundPreview = renderOrderRefundEmail({
    customerName: 'Aria Listener',
    orderId: '67580000000000020489',
    refundAmountCents: 7199,
    currency: 'usd',
    reason: 'Requested size exchange prior to dispatch',
    refundedAt: '2026-12-09T09:00:00.000Z',
    brandName,
    supportEmail,
  });
  const subscriptionPreview = renderSubscriptionLifecycleEmail({
    userName: 'Aria Listener',
    planName: 'All Access Pass',
    eventType: 'granted',
    billingCycle: 'monthly',
    source: 'admin_grant',
    expiresAt: '2027-01-09T09:00:00.000Z',
    note: 'Full lossless streaming & offline library access unlocked.',
    brandName,
    supportEmail,
  });
  const orderConfirmPreview = renderOrderConfirmationEmail({
    customerName: 'Aria Listener',
    orderId: '67580000000000020489',
    items: [
      {
        title: 'Midnight Collision Heavyweight Hoodie',
        size: 'L',
        color: 'Obsidian Black',
        quantity: 1,
        unitPriceCents: 6499,
      },
    ],
    subtotalCents: 6499,
    shippingCents: 700,
    taxCents: 0,
    discountCents: 0,
    totalAmount: 71.99,
    currency: 'usd',
    shippingAddress: {
      line1: '742 Sunset Blvd',
      city: 'Los Angeles',
      state: 'CA',
      postalCode: '90028',
      country: 'US',
    },
    placedAt: '2026-12-09T09:00:00.000Z',
    brandName,
    supportEmail,
  });
  const creatorDecisionPreview = renderCreatorApplicationDecisionEmail({
    applicantName: 'Aria Vance',
    stageName: 'Aria Vance',
    decision: 'approved',
    reviewNote: 'Welcome to Creator Studio! Your artist profile, music uploads, album builder, and analytics are now active.',
    reviewedAt: '2026-12-09T09:00:00.000Z',
    brandName,
    supportEmail,
  });
  const releaseModerationPreview = renderCreatorReleaseModerationEmail({
    creatorName: 'Aria Vance',
    artistName: 'Aria Vance',
    releaseTitle: 'Midnight Echoes',
    releaseKind: 'album',
    releaseSubtype: 'LP',
    decision: 'approved',
    reviewNote: 'Approved for catalog release. Streaming and album analytics are active.',
    reviewedAt: '2026-12-09T09:00:00.000Z',
    brandName,
    supportEmail,
  });
  const welcomePreview = renderWelcomeVerifiedEmail({
    userName: 'Aria Listener',
    email: sampleContext.recipient,
    authProvider: 'email',
    brandName,
    supportEmail,
  });
  const passwordChangedPreview = renderPasswordChangedEmail({
    userName: 'Aria Listener',
    email: sampleContext.recipient,
    method: 'account_settings',
    changedAt: '2026-12-09T09:00:00.000Z',
    brandName,
    supportEmail,
  });
  const accountDeletedPreview = renderAccountDeletedEmail({
    userName: 'Aria Listener',
    email: sampleContext.recipient,
    deletedAt: '2026-12-09T09:00:00.000Z',
    brandName,
    supportEmail,
  });

  const scenarios = [
    {
      id: 'auth_email_verification',
      name: 'Account Signup & Email Verification OTP',
      category: 'Authentication',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'New or Unverified Listener',
      triggers: [
        'POST /auth/register (new or unverified account)',
        'POST /auth/login (unverified account)',
        'POST /auth/send-otp-email',
        'POST /auth/verify-email (expired OTP auto-resend)',
      ],
      sourceFile: 'src/utils/emailServices.js',
      functionName: 'sendVerificationEmail',
      variables: ['toEmail', 'token (6-digit OTP)', 'expiryMinutes (5)'],
      description:
        'Sends a branded 6-digit OTP verification email valid for 5 minutes whenever a user registers, requests a fresh code, or tries verifying with an expired code.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: verificationPreview.subject,
        text: verificationPreview.text,
        html: verificationPreview.html,
        sampleVariables: { toEmail: sampleContext.recipient, token: '482916', expiryMinutes: 5 },
      },
    },
    {
      id: 'auth_password_reset',
      name: 'Forgot Password OTP',
      category: 'Security',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Account Holder',
      triggers: ['POST /auth/forgot-password'],
      sourceFile: 'src/utils/emailServices.js',
      functionName: 'sendPasswordResetEmail',
      variables: ['toEmail', 'token (6-digit OTP)', 'expiryMinutes (5)'],
      description:
        'Sends a 6-digit security reset code valid for 5 minutes when an account holder initiates password recovery in the mobile app or admin login.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: resetPreview.subject,
        text: resetPreview.text,
        html: resetPreview.html,
        sampleVariables: { toEmail: sampleContext.recipient, token: '739204', expiryMinutes: 5 },
      },
    },
    {
      id: 'admin_smtp_diagnostic',
      name: 'Admin SMTP Diagnostic Test Email',
      category: 'System',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Admin / Test Recipient',
      triggers: ['POST /admin/diagnostics/test-email', 'POST /admin/emails/preview-test'],
      sourceFile: 'src/modules/admin/adminRoutes.js',
      functionName: 'renderDiagnosticTestEmail',
      variables: ['recipient', 'adminName', 'timestamp'],
      description:
        'On-demand test email triggered from Admin Settings or Email Center to confirm Gmail SMTP credentials and pooling work in the live environment.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: diagPreview.subject,
        text: diagPreview.text,
        html: diagPreview.html,
        sampleVariables: {
          recipient: sampleContext.recipient,
          adminName: 'Admin',
          timestamp: '2026-12-09T09:00:00.000Z',
        },
      },
    },
    {
      id: 'store_order_shipping_delivery',
      name: 'Order Shipped, Out for Delivery & Delivered',
      category: 'Merch Store',
      status: 'configured',
      deliveryChannels: ['Email', 'In-App Notification'],
      recipient: 'Store Customer',
      triggers: [
        'POST /admin/orders/:id/fulfill',
        'POST /admin/orders/:id/dispatch-courier',
        'Courier tracking webhook updates',
      ],
      sourceFile: 'src/utils/emailServices.js & src/modules/admin/adminRoutes.js & src/modules/store/storeServices.js',
      functionName: 'sendOrderFulfillmentEmail',
      variables: ['orderId', 'status', 'carrier', 'trackingNumber', 'trackingUrl', 'estimatedDeliveryAt'],
      description:
        'Sends tracking links, carrier info, and delivery milestone alerts by email alongside the in-app notification bell when an order is packed, shipped, out for delivery, or delivered.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: shippingPreview.subject,
        text: shippingPreview.text,
        html: shippingPreview.html,
        sampleVariables: {
          orderId: '20489',
          status: 'shipped',
          carrier: 'UPS',
          trackingNumber: '1Z999AA10123456784',
        },
      },
    },
    {
      id: 'store_order_refund',
      name: 'Merch Order Refund Processed',
      category: 'Merch Store',
      status: 'configured',
      deliveryChannels: ['Email', 'In-App Notification'],
      recipient: 'Store Customer',
      triggers: ['POST /admin/orders/:id/refund', 'Stripe webhook charge.refunded'],
      sourceFile: 'src/utils/emailServices.js & src/modules/admin/adminRoutes.js & src/modules/payment/paymentServices.js',
      functionName: 'sendOrderRefundEmail',
      variables: ['orderId', 'refundAmount', 'currency', 'reason', 'refundedAt'],
      description:
        'Sends a formal refund confirmation email with amount, reason, and 3–5 business day bank posting timeline whenever a merch refund is processed.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: refundPreview.subject,
        text: refundPreview.text,
        html: refundPreview.html,
        sampleVariables: {
          orderId: '20489',
          refundAmount: '$71.99',
          reason: 'Requested size exchange prior to dispatch',
        },
      },
    },
    {
      id: 'subscription_lifecycle',
      name: 'Membership Activated, Extended or Revoked',
      category: 'Subscriptions',
      status: 'configured',
      deliveryChannels: ['Email', 'In-App Notification'],
      recipient: 'Subscriber',
      triggers: [
        'POST /admin/subscriptions/grant',
        'PATCH /admin/subscriptions/:id/status',
        'App Store / Play Billing verification & webhooks',
      ],
      sourceFile: 'src/utils/emailServices.js & src/modules/admin/adminRoutes.js & src/modules/subscription/storeBilling.js',
      functionName: 'sendSubscriptionLifecycleEmail',
      variables: ['planName', 'eventType', 'billingCycle', 'source', 'expiresAt', 'note'],
      description:
        'Emails subscribers on plan activation, upgrades, downgrades, extensions, billing grace period alerts, cancellations, and revocations.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: subscriptionPreview.subject,
        text: subscriptionPreview.text,
        html: subscriptionPreview.html,
        sampleVariables: {
          planName: 'All Access Pass',
          eventType: 'granted',
          billingCycle: 'monthly',
          source: 'admin_grant',
        },
      },
    },
    {
      id: 'store_order_confirmation',
      name: 'Merch Order Confirmation & Receipt',
      category: 'Merch Store',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Store Customer',
      triggers: ['Stripe webhook payment_intent.succeeded', 'POST /payments/confirm'],
      sourceFile: 'src/utils/emailServices.js & src/modules/payment/paymentServices.js',
      functionName: 'sendOrderConfirmationEmail',
      variables: ['orderId', 'items', 'subtotalCents', 'shippingCents', 'totalAmount', 'shippingAddress'],
      description:
        'Sends an itemized purchase receipt with line items, shipping breakdown, destination address, and total paid immediately upon Stripe payment confirmation.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: orderConfirmPreview.subject,
        text: orderConfirmPreview.text,
        html: orderConfirmPreview.html,
        sampleVariables: {
          orderId: '20489',
          totalAmount: '$71.99',
          itemCount: 1,
        },
      },
    },
    {
      id: 'creator_application_decision',
      name: 'Creator / Artist Application Approved or Rejected',
      category: 'Creator Studio',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Applicant / Artist',
      triggers: ['POST /studio/applications/:id/review'],
      sourceFile: 'src/utils/emailServices.js & src/modules/studio/studioRoutes.js',
      functionName: 'sendCreatorApplicationDecisionEmail',
      variables: ['stageName', 'decision', 'reviewNote', 'reviewedAt'],
      description:
        'Notifies Creator Studio applicants by email when an admin approves their artist profile, requests application edits, or declines the application.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: creatorDecisionPreview.subject,
        text: creatorDecisionPreview.text,
        html: creatorDecisionPreview.html,
        sampleVariables: {
          stageName: 'Aria Vance',
          decision: 'approved',
        },
      },
    },
    {
      id: 'creator_release_moderation',
      name: 'Track, Video or Album Moderation Decision',
      category: 'Creator Studio',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Creator / Artist',
      triggers: ['POST /studio/reviews/:id', 'POST /admin/albums/:id/review'],
      sourceFile: 'src/utils/emailServices.js & src/modules/studio/studioRoutes.js & src/modules/album/adminAlbumRoutes.js',
      functionName: 'sendCreatorReleaseModerationEmail',
      variables: ['releaseTitle', 'releaseKind', 'artistName', 'decision', 'reviewNote'],
      description:
        'Notifies creators whenever their submitted album, single, movie, podcast, or video is approved & published live, sent back for changes, or rejected.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: releaseModerationPreview.subject,
        text: releaseModerationPreview.text,
        html: releaseModerationPreview.html,
        sampleVariables: {
          releaseTitle: 'Midnight Echoes',
          releaseKind: 'album',
          decision: 'approved',
        },
      },
    },
    {
      id: 'auth_welcome_verified',
      name: 'Welcome Email After Account Activation',
      category: 'Authentication',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Newly Verified User',
      triggers: [
        'POST /auth/verify-email',
        'First-time Google Sign-In (POST /auth/google)',
        'First-time Apple Sign-In (POST /auth/apple)',
      ],
      sourceFile: 'src/utils/emailServices.js & src/modules/auth/authControllers.js',
      functionName: 'sendWelcomeVerifiedEmail',
      variables: ['userName', 'email', 'authProvider'],
      description:
        'Sends a branded onboarding welcome email when a listener completes email OTP verification or creates a new account via Google or Apple.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: welcomePreview.subject,
        text: welcomePreview.text,
        html: welcomePreview.html,
        sampleVariables: {
          email: sampleContext.recipient,
          authProvider: 'email',
        },
      },
    },
    {
      id: 'security_password_changed',
      name: 'Password Changed Security Alert',
      category: 'Security',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Account Holder',
      triggers: ['POST /profile/change-password', 'POST /auth/reset-password'],
      sourceFile: 'src/utils/emailServices.js & src/modules/profile/profileControllers.js & src/modules/auth/authControllers.js',
      functionName: 'sendPasswordChangedEmail',
      variables: ['email', 'method', 'changedAt', 'supportEmail'],
      description:
        'Sends an immediate security confirmation email whenever an account password is updated from settings or via OTP reset.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: passwordChangedPreview.subject,
        text: passwordChangedPreview.text,
        html: passwordChangedPreview.html,
        sampleVariables: {
          email: sampleContext.recipient,
          method: 'account_settings',
        },
      },
    },
    {
      id: 'security_account_deleted',
      name: 'Account Deletion Confirmation',
      category: 'Security',
      status: 'configured',
      deliveryChannels: ['Email'],
      recipient: 'Account Holder',
      triggers: ['DELETE /profile', 'POST /profile/delete-account'],
      sourceFile: 'src/utils/emailServices.js & src/modules/profile/profileControllers.js',
      functionName: 'sendAccountDeletedEmail',
      variables: ['email', 'deletedAt', 'supportEmail'],
      description:
        'Sends a final account closure confirmation noting that all profile data is deactivated and device sessions are revoked.',
      recommendedAction: '',
      testable: true,
      preview: {
        subject: accountDeletedPreview.subject,
        text: accountDeletedPreview.text,
        html: accountDeletedPreview.html,
        sampleVariables: {
          email: sampleContext.recipient,
        },
      },
    },
  ];

  const configuredCount = scenarios.filter((s) => s.status === 'configured').length;
  const inAppOnlyCount = scenarios.filter((s) => s.status === 'in_app_only').length;
  const missingCount = scenarios.filter((s) => s.status === 'missing').length;
  const totalScenarios = scenarios.length;

  return {
    transport: {
      configured: smtpConfigured,
      provider: 'Gmail (Nodemailer Pool)',
      senderAddress,
      emailUserMasked: maskEmailAddress(smtpUser),
      emailUserSet: Boolean(smtpUser),
      emailPassSet: smtpPassSet,
      customFromSet: Boolean(String(env.EMAIL_FROM || '').trim()),
      brandName,
      supportEmail: legal.supportEmail || '',
      legalEmail: legal.legalEmail || '',
      privacyEmail: legal.privacyEmail || '',
    },
    summary: {
      totalScenarios,
      configuredCount,
      inAppOnlyCount,
      missingCount,
      gapCount: inAppOnlyCount + missingCount,
      coveragePercent: totalScenarios ? Math.round((configuredCount / totalScenarios) * 100) : 0,
    },
    scenarios,
  };
}

export function getEmailScenarioById(scenarioId, ctx = {}) {
  const registry = buildAdminEmailRegistry(ctx);
  return registry.scenarios.find((s) => s.id === scenarioId) || null;
}
