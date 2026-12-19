import UserAuth from '../../models/UserAuth.js';
import AnalyticsEvent from '../../models/AnalyticsEvent.js';
import Order from '../../models/Order.js';
import SubscriptionTransaction from '../../models/SubscriptionTransaction.js';
import ContentReport from '../../models/ContentReport.js';
import SupportMessage from '../../models/SupportMessage.js';
import Media from '../../models/Media.js';
import PlatformSettings from '../../models/PlatformSettings.js';
import transporter from '../../utils/emailTransporter.js';
import { getSenderAddress } from '../../utils/emailServices.js';
import { sanitizeHttpUrl } from '../push/pushHelpers.js';
import { loadPlatformSettings } from './platformConfigService.js';

const COMPLETED_ORDER_STATUSES = ['paid', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'completed'];

export function buildWebhookBody(webhookUrl, { title, details, severity = 'info' }) {
  const cleanUrl = String(webhookUrl || '').toLowerCase();
  const prefix = severity === 'critical' ? '[ALERT]' : severity === 'warning' ? '[WARN]' : '[INFO]';
  const messageText = `${prefix} ${title}\n${details}`;

  if (cleanUrl.includes('discord.com/api/webhooks') || cleanUrl.includes('discordapp.com/api/webhooks')) {
    return { content: messageText.slice(0, 1900) };
  }
  return { text: messageText.slice(0, 3500) };
}

export async function postWebhookAlert(webhookUrl, payload) {
  const cleanUrl = sanitizeHttpUrl(webhookUrl);
  if (!cleanUrl) return false;
  try {
    const res = await fetch(cleanUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildWebhookBody(cleanUrl, payload)),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function shouldNotifyForType(cfg, type) {
  if (type === 'report') return cfg.notifyOnReport !== false;
  if (type === 'transcode_fail') return cfg.notifyOnTranscodeFail !== false;
  if (type === 'out_of_stock') return cfg.notifyOnOutOfStock !== false;
  return true;
}

export async function dispatchOpsAlert({
  type = 'system',
  title = 'Platform Ops Alert',
  details = '',
  severity = 'warning',
} = {}) {
  try {
    const settings = await loadPlatformSettings();
    const cfg = settings?.opsAlerts || {};
    if (!cfg.enabled) return { sent: false, reason: 'Ops alerts disabled' };
    if (!shouldNotifyForType(cfg, type)) return { sent: false, reason: `Event ${type} disabled` };

    const webhookSent = cfg.webhookUrl
      ? await postWebhookAlert(cfg.webhookUrl, { title, details, severity })
      : false;

    const targetEmail = String(cfg.alertEmail || settings?.legal?.supportEmail || '').trim();
    let emailSent = false;
    if (targetEmail && transporter?.sendMail) {
      await transporter
        .sendMail({
          from: getSenderAddress(),
          to: targetEmail,
          subject: `[MCR Ops Alert] ${title}`,
          text: `${title}\n\n${details}\n\nSent automatically by Music Collision Radio Admin Ops.`,
        })
        .then(() => {
          emailSent = true;
        })
        .catch(() => {});
    }

    return { sent: Boolean(webhookSent || emailSent), webhookSent, emailSent };
  } catch {
    return { sent: false };
  }
}

export function buildDailyDigestText(stats = {}) {
  return [
    `Music Collision Radio — Daily Executive Digest (${stats.dateLabel || ''})`,
    '',
    `New Users (24h): ${stats.newUsers24h ?? 0}`,
    `Streams & Plays (24h): ${stats.streams24h ?? 0}`,
    `Merch Orders Paid (24h): ${stats.orders24h ?? 0} ($${Number(stats.merchRevenue24h || 0).toFixed(2)})`,
    `Subscription Charges (24h): ${stats.subTx24h ?? 0} ($${Number(stats.subRevenue24h || 0).toFixed(2)})`,
    '',
    `Open UGC Content Reports: ${stats.openReports ?? 0}`,
    `Open Support Tickets: ${stats.openTickets ?? 0}`,
    `Failed Media Transcodes: ${stats.failedTranscodes ?? 0}`,
  ].join('\n');
}

export async function sendDailyExecutiveDigestOnce({ force = false } = {}) {
  const settings = await loadPlatformSettings();
  const cfg = settings?.opsAlerts || {};
  const now = new Date();
  const dateKey = now.toISOString().slice(0, 10);

  if (!force) {
    if (!cfg.dailyDigestEnabled) {
      return { sent: false, skipped: true, reason: 'Daily digest disabled.' };
    }
    const configuredHour = Number.isFinite(Number(cfg.dailyDigestHourUtc))
      ? Number(cfg.dailyDigestHourUtc)
      : 14;
    if (now.getUTCHours() < configuredHour || cfg.lastDigestDate === dateKey) {
      return { sent: false, skipped: true, reason: 'Not due yet or already sent today.' };
    }
  }

  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [
    newUsers24h,
    streams24h,
    paidOrders,
    subTxs,
    openReports,
    openTickets,
    failedTranscodes,
  ] = await Promise.all([
    UserAuth.countDocuments({ isDeleted: { $ne: true }, createdAt: { $gte: since } }),
    AnalyticsEvent.countDocuments({
      eventType: { $in: ['play_start', 'view_qualified'] },
      createdAt: { $gte: since },
    }),
    Order.find({ status: { $in: COMPLETED_ORDER_STATUSES }, createdAt: { $gte: since } })
      .select('totalAmount')
      .lean(),
    SubscriptionTransaction.find({ status: 'completed', createdAt: { $gte: since } })
      .select('amount')
      .lean(),
    ContentReport.countDocuments({ status: { $in: ['open', 'under_review'] } }),
    SupportMessage.countDocuments({ status: { $in: ['open', 'in_progress'] } }),
    Media.countDocuments({ isDeleted: { $ne: true }, transcodingStatus: 'failed' }),
  ]);

  const stats = {
    dateLabel: dateKey,
    newUsers24h,
    streams24h,
    orders24h: paidOrders.length,
    merchRevenue24h: paidOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0),
    subTx24h: subTxs.length,
    subRevenue24h: subTxs.reduce((sum, s) => sum + Number(s.amount || 0), 0),
    openReports,
    openTickets,
    failedTranscodes,
  };

  const textBody = buildDailyDigestText(stats);
  const webhookSent = cfg.webhookUrl
    ? await postWebhookAlert(cfg.webhookUrl, {
        title: `Daily Executive Digest (${dateKey})`,
        details: textBody,
        severity: 'info',
      })
    : false;

  const targetEmail = String(cfg.alertEmail || settings?.legal?.supportEmail || '').trim();
  let emailSent = false;
  if (targetEmail && transporter?.sendMail) {
    await transporter
      .sendMail({
        from: getSenderAddress(),
        to: targetEmail,
        subject: `Music Collision Radio — Daily Digest (${dateKey})`,
        text: textBody,
      })
      .then(() => {
        emailSent = true;
      })
      .catch(() => {});
  }

  if (webhookSent || emailSent) {
    await PlatformSettings.updateOne(
      { key: 'default' },
      { $set: { 'opsAlerts.lastDigestDate': dateKey } }
    ).catch(() => {});
  }

  return {
    sent: Boolean(webhookSent || emailSent),
    webhookSent,
    emailSent,
    stats,
    summary: `Daily digest (${dateKey}): ${stats.newUsers24h} users, ${stats.orders24h} orders, ${stats.openReports} open report(s).`,
  };
}

export async function sendTestOpsAlert(adminEmail = '') {
  const settings = await loadPlatformSettings();
  const cfg = settings?.opsAlerts || {};
  const targetEmail = String(cfg.alertEmail || adminEmail || settings?.legal?.supportEmail || '').trim();

  const webhookSent = cfg.webhookUrl
    ? await postWebhookAlert(cfg.webhookUrl, {
        title: 'Ops Alert Connection Test',
        details: 'Your Slack/Discord webhook is connected cleanly to Music Collision Radio Admin.',
        severity: 'info',
      })
    : false;

  let emailSent = false;
  if (targetEmail && transporter?.sendMail) {
    await transporter
      .sendMail({
        from: getSenderAddress(),
        to: targetEmail,
        subject: '[MCR Ops Alert] Connection Test',
        text: 'Your Operations Alert email channel is configured and working properly.',
      })
      .then(() => {
        emailSent = true;
      })
      .catch(() => {});
  }

  return { webhookSent, emailSent, alertEmail: targetEmail };
}
