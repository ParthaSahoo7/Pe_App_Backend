import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
  sendWelcomeVerifiedEmail,
} from '../src/utils/emailServices.js';
import {
  buildAdminEmailRegistry,
  getEmailScenarioById,
} from '../src/modules/admin/emailRegistry.js';

test('emailServices renders complete verification and password reset HTML templates', () => {
  const verify = renderVerificationEmail('123456', { brandName: 'Music Collision Radio' });
  assert.match(verify.subject, /123456/);
  assert.match(verify.html, /Confirm your email address/);
  assert.match(verify.html, /123456/);
  assert.match(verify.text, /5 minutes/);

  const reset = renderPasswordResetEmail('654321', { brandName: 'Music Collision Radio' });
  assert.match(reset.subject, /password reset code/);
  assert.match(reset.html, /Reset your password/);
  assert.match(reset.html, /654321/);

  const diag = renderDiagnosticTestEmail({
    recipient: 'ops@example.com',
    adminName: 'Alex',
    brandName: 'Music Collision Radio',
  });
  assert.match(diag.html, /SMTP Email Pipeline Verified/);
  assert.match(diag.html, /ops@example\.com/);
});

test('emailServices renders all 9 lifecycle email templates with escaping and clear copy', () => {
  const welcome = renderWelcomeVerifiedEmail({
    userName: 'Maya <Admin>',
    email: 'maya@example.com',
    authProvider: 'google',
    brandName: 'Music Collision Radio',
  });
  assert.match(welcome.subject, /Welcome to Music Collision Radio/);
  assert.match(welcome.html, /Maya &lt;Admin&gt;/);
  assert.match(welcome.html, /Google Sign-In/);

  const pwdChanged = renderPasswordChangedEmail({
    userName: 'Maya',
    email: 'maya@example.com',
    method: 'password_reset',
  });
  assert.match(pwdChanged.subject, /password was changed/i);
  assert.match(pwdChanged.html, /One-Time Password Reset/);

  const deleted = renderAccountDeletedEmail({ userName: 'Maya', email: 'maya@example.com' });
  assert.match(deleted.subject, /closed/i);
  assert.match(deleted.html, /Account Deletion Confirmed/);

  const orderConfirm = renderOrderConfirmationEmail({
    customerName: 'Maya',
    orderId: '67580000000000099112',
    items: [{ title: 'Tour Tee', size: 'M', color: 'Black', quantity: 2, unitPriceCents: 3000 }],
    subtotalCents: 6000,
    shippingCents: 500,
    totalAmount: 65,
    currency: 'usd',
  });
  assert.match(orderConfirm.subject, /00099112/);
  assert.match(orderConfirm.html, /Tour Tee/);
  assert.match(orderConfirm.html, /\$65\.00/);

  const shipped = renderOrderFulfillmentEmail({
    customerName: 'Maya',
    orderId: '67580000000000099112',
    status: 'out_for_delivery',
    carrier: 'FedEx',
    trackingNumber: 'FDX12345',
  });
  assert.match(shipped.subject, /Out for delivery today/i);
  assert.match(shipped.html, /FDX12345/);

  const refunded = renderOrderRefundEmail({
    customerName: 'Maya',
    orderId: '67580000000000099112',
    refundAmountCents: 6500,
    reason: 'Damaged sleeve',
  });
  assert.match(refunded.subject, /\$65\.00/);
  assert.match(refunded.html, /Damaged sleeve/);

  const subGrace = renderSubscriptionLifecycleEmail({
    userName: 'Maya',
    planName: 'Studio Pro',
    eventType: 'grace',
    source: 'apple',
  });
  assert.match(subGrace.subject, /Renewal issue/i);
  assert.match(subGrace.html, /Apple App Store/);

  const appDecision = renderCreatorApplicationDecisionEmail({
    applicantName: 'Aria',
    stageName: 'Aria Vance',
    decision: 'changes_requested',
    reviewNote: 'Please upload a higher-res press photo.',
  });
  assert.match(appDecision.subject, /Action needed/i);
  assert.match(appDecision.html, /higher-res press photo/);

  const releaseDecision = renderCreatorReleaseModerationEmail({
    creatorName: 'Aria',
    artistName: 'Aria Vance',
    releaseTitle: 'Neon Horizon',
    releaseKind: 'album',
    decision: 'approved',
  });
  assert.match(releaseDecision.subject, /Approved & live: "Neon Horizon"/);
  assert.match(releaseDecision.html, /Album/);
});

test('lifecycle send helper safely skips without throwing when recipient or SMTP env is missing', async () => {
  const prevUser = process.env.EMAIL_USER;
  const prevPass = process.env.EMAIL_PASS;
  try {
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;
    const missingRecipient = await sendWelcomeVerifiedEmail('', { userName: 'Test' });
    assert.equal(missingRecipient.skipped, true);
    assert.equal(missingRecipient.reason, 'missing_recipient');

    const unconfigured = await sendWelcomeVerifiedEmail('user@example.com', { userName: 'Test' });
    assert.equal(unconfigured.skipped, true);
    assert.equal(unconfigured.reason, 'smtp_unconfigured');
  } finally {
    if (prevUser !== undefined) process.env.EMAIL_USER = prevUser;
    if (prevPass !== undefined) process.env.EMAIL_PASS = prevPass;
  }
});

test('buildAdminEmailRegistry reports 100% coverage with live previews for all 12 scenarios', () => {
  const registry = buildAdminEmailRegistry({
    settings: {
      legal: {
        brandName: 'Music Collision Radio',
        supportEmail: 'support@mcr.test',
        legalEmail: 'legal@mcr.test',
        privacyEmail: 'privacy@mcr.test',
      },
    },
    env: {
      EMAIL_USER: 'mailer@mcr.test',
      EMAIL_PASS: 'app-password-token',
    },
  });

  assert.equal(registry.transport.configured, true);
  assert.equal(registry.transport.supportEmail, 'support@mcr.test');
  assert.equal(registry.summary.configuredCount, 12);
  assert.equal(registry.summary.inAppOnlyCount, 0);
  assert.equal(registry.summary.missingCount, 0);
  assert.equal(registry.summary.gapCount, 0);
  assert.equal(registry.summary.coveragePercent, 100);
  assert.equal(registry.summary.totalScenarios, 12);

  for (const scenario of registry.scenarios) {
    assert.equal(scenario.status, 'configured', `${scenario.id} should be configured`);
    assert.equal(scenario.testable, true, `${scenario.id} should be testable`);
    assert.ok(scenario.preview?.subject?.length > 5, `${scenario.id} should have preview subject`);
    assert.ok(scenario.preview?.text?.length > 10, `${scenario.id} should have preview text`);
    assert.ok(scenario.preview?.html?.includes('<!DOCTYPE html>'), `${scenario.id} should have HTML preview`);
  }

  const orderConfirmScenario = getEmailScenarioById('store_order_confirmation', {
    settings: { legal: { brandName: 'Music Collision Radio' } },
    env: {},
  });
  assert.equal(orderConfirmScenario.status, 'configured');
  assert.ok(orderConfirmScenario.preview?.html?.includes('Midnight Collision Heavyweight Hoodie'));
});
