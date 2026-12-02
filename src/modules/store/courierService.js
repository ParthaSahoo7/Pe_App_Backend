import CourierIntegration from '../../models/CourierIntegration.js';
import { httpError } from '../../utils/security.js';

export const BUILT_IN_COURIERS = [
  {
    providerKey: 'manual',
    displayName: 'Manual Dispatch (In-House / Any Carrier)',
    description:
      'Default logistics mode. Admin fulfills packages with USPS, UPS, FedEx, DHL, or any local carrier tracking number.',
    isBuiltIn: true,
    isEnabled: true,
    isDefault: true,
    mode: 'live',
    config: {
      defaultCarrier: 'USPS',
      trackingUrlTemplate: '',
    },
  },
  {
    providerKey: 'custom_webhook',
    displayName: 'Custom Courier REST / Webhook',
    description:
      'Plug in any external 3PL, warehouse, or courier HTTP endpoint with custom authentication and automated tracking webhooks.',
    isBuiltIn: true,
    isEnabled: false,
    isDefault: false,
    mode: 'sandbox',
    config: {
      endpointUrl: '',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer',
      trackingUrlTemplate: '',
      defaultCarrier: 'Custom Courier',
    },
  },
  {
    providerKey: 'shippo',
    displayName: 'Shippo (USPS / UPS / FedEx / DHL)',
    description:
      'Multi-carrier shipping labels, rate shopping, and webhook tracking updates across US & global carriers.',
    isBuiltIn: true,
    isEnabled: false,
    isDefault: false,
    mode: 'sandbox',
    config: {
      endpointUrl: 'https://api.goshippo.com/shipments/',
      authHeaderName: 'Authorization',
      authPrefix: 'ShippoToken',
      trackingUrlTemplate: 'https://apps.goshippo.com/tracking/{trackingNumber}',
      defaultCarrier: 'USPS',
    },
  },
  {
    providerKey: 'easypost',
    displayName: 'EasyPost',
    description:
      'Automated US/international shipping labels, address verification, and real-time webhook tracking events.',
    isBuiltIn: true,
    isEnabled: false,
    isDefault: false,
    mode: 'sandbox',
    config: {
      endpointUrl: 'https://api.easypost.com/v2/shipments',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer',
      trackingUrlTemplate: 'https://track.easypost.com/{trackingNumber}',
      defaultCarrier: 'USPS',
    },
  },
  {
    providerKey: 'shipengine',
    displayName: 'ShipEngine',
    description:
      'Enterprise carrier API supporting multi-carrier label creation, tracking webhooks, and customs.',
    isBuiltIn: true,
    isEnabled: false,
    isDefault: false,
    mode: 'sandbox',
    config: {
      endpointUrl: 'https://api.shipengine.com/v1/labels',
      authHeaderName: 'API-Key',
      authPrefix: '',
      trackingUrlTemplate: '',
      defaultCarrier: 'UPS',
    },
  },
  {
    providerKey: 'shiprocket',
    displayName: 'Shiprocket',
    description:
      'Multi-courier aggregator API for automated airway bill generation, pickup scheduling, and tracking sync.',
    isBuiltIn: true,
    isEnabled: false,
    isDefault: false,
    mode: 'sandbox',
    config: {
      endpointUrl: 'https://apiv2.shiprocket.in/v1/external/orders/create/adhoc',
      authHeaderName: 'Authorization',
      authPrefix: 'Bearer',
      trackingUrlTemplate: 'https://shiprocket.co/tracking/{trackingNumber}',
      defaultCarrier: 'Shiprocket',
    },
  },
];

const CARRIER_TRACKING_TEMPLATES = {
  usps: 'https://tools.usps.com/go/TrackConfirmAction?tLabels={trackingNumber}',
  ups: 'https://www.ups.com/track?tracknum={trackingNumber}',
  fedex: 'https://www.fedex.com/fedextrack/?trknbr={trackingNumber}',
  dhl: 'https://www.dhl.com/us-en/home/tracking.html?tracking-id={trackingNumber}',
};

export function maskSecret(value) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function sanitizeTrackingUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeCourierEndpointUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw httpError(400, 'Courier endpoint URL must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw httpError(400, 'Courier endpoint URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.startsWith('169.254.')
  ) {
    throw httpError(400, 'Private/internal courier endpoint hosts are not permitted.');
  }
  return parsed.toString();
}

export function buildCarrierTrackingUrl({
  carrier = '',
  trackingNumber = '',
  explicitUrl = '',
  template = '',
}) {
  const direct = sanitizeTrackingUrl(explicitUrl);
  if (direct) return direct;
  const code = String(trackingNumber || '').trim();
  if (!code) return '';
  const tpl = typeof template === 'string' ? template.trim() : '';
  if (tpl && tpl.includes('{trackingNumber}')) {
    return sanitizeTrackingUrl(tpl.replaceAll('{trackingNumber}', encodeURIComponent(code)));
  }
  const carrierKey = String(carrier || '').trim().toLowerCase();
  for (const [prefix, builtInTpl] of Object.entries(CARRIER_TRACKING_TEMPLATES)) {
    if (carrierKey.includes(prefix)) {
      return builtInTpl.replace('{trackingNumber}', encodeURIComponent(code));
    }
  }
  return '';
}

export function formatCourierForAdmin(doc) {
  const item = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
  const creds = item?.credentials || {};
  return {
    _id: item._id,
    providerKey: item.providerKey,
    displayName: item.displayName,
    description: item.description || '',
    isBuiltIn: Boolean(item.isBuiltIn),
    isEnabled: Boolean(item.isEnabled),
    isDefault: Boolean(item.isDefault),
    mode: item.mode || 'sandbox',
    config: {
      endpointUrl: item.config?.endpointUrl || '',
      authHeaderName: item.config?.authHeaderName || 'Authorization',
      authPrefix: item.config?.authPrefix ?? 'Bearer',
      trackingUrlTemplate: item.config?.trackingUrlTemplate || '',
      defaultCarrier: item.config?.defaultCarrier || '',
      accountNumber: item.config?.accountNumber || '',
    },
    credentialsMeta: {
      hasApiKey: Boolean(creds.apiKey),
      apiKeyMasked: maskSecret(creds.apiKey),
      hasApiSecret: Boolean(creds.apiSecret),
      apiSecretMasked: maskSecret(creds.apiSecret),
      hasWebhookSecret: Boolean(creds.webhookSecret),
      webhookSecretMasked: maskSecret(creds.webhookSecret),
    },
    lastTestedAt: item.lastTestedAt || null,
    lastTestStatus: item.lastTestStatus || 'untested',
    lastTestMessage: item.lastTestMessage || '',
    updatedAt: item.updatedAt,
  };
}

export async function ensureDefaultCouriers() {
  for (const def of BUILT_IN_COURIERS) {
    await CourierIntegration.findOneAndUpdate(
      { providerKey: def.providerKey },
      { $setOnInsert: def },
      { upsert: true }
    );
  }
  const hasDefault = await CourierIntegration.exists({ isDefault: true, isEnabled: true });
  if (!hasDefault) {
    await CourierIntegration.updateOne(
      { providerKey: 'manual' },
      { $set: { isEnabled: true, isDefault: true } }
    );
  }
}

export function normalizeExternalOrderStatus(rawStatus = '') {
  const norm = String(rawStatus || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (['packed', 'packing', 'processing', 'label_created', 'ready_to_ship'].includes(norm)) {
    return 'processing';
  }
  if (['shipped', 'in_transit', 'dispatched', 'picked_up', 'transit'].includes(norm)) {
    return 'shipped';
  }
  if (['out_for_delivery', 'outfordelivery'].includes(norm)) {
    return 'out_for_delivery';
  }
  if (['delivered', 'completed'].includes(norm)) {
    return 'delivered';
  }
  if (['cancelled', 'canceled', 'returned', 'failed'].includes(norm)) {
    return 'cancelled';
  }
  return null;
}

function buildAuthHeaderValue(integration) {
  const key = integration?.credentials?.apiKey?.trim();
  if (!key) return null;
  const prefix = String(integration?.config?.authPrefix || '').trim();
  return prefix ? `${prefix} ${key}` : key;
}

export async function dispatchViaCourier({
  integration,
  order,
  carrier = '',
  trackingNumber = '',
  trackingUrl = '',
}) {
  if (!integration || integration.providerKey === 'manual') {
    const cleanCarrier = String(carrier || integration?.config?.defaultCarrier || 'USPS').trim();
    const cleanTrack = String(trackingNumber || '').trim();
    return {
      providerKey: 'manual',
      carrier: cleanCarrier,
      trackingNumber: cleanTrack,
      trackingUrl: buildCarrierTrackingUrl({
        carrier: cleanCarrier,
        trackingNumber: cleanTrack,
        explicitUrl: trackingUrl,
        template: integration?.config?.trackingUrlTemplate,
      }),
      shipmentId: order.courierShipmentId || '',
      labelUrl: order.shippingLabelUrl || '',
    };
  }

  const endpointUrl = sanitizeCourierEndpointUrl(integration.config?.endpointUrl || '');
  if (!endpointUrl) {
    throw httpError(400, `${integration.displayName} does not have an API endpoint configured yet.`);
  }
  const authVal = buildAuthHeaderValue(integration);
  if (!authVal) {
    throw httpError(400, `${integration.displayName} requires an API key in Courier Settings.`);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(endpointUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        [integration.config?.authHeaderName || 'Authorization']: authVal,
      },
      body: JSON.stringify({
        orderId: String(order._id),
        reference: `#${String(order._id).slice(-8).toUpperCase()}`,
        mode: integration.mode || 'sandbox',
        carrier: carrier || integration.config?.defaultCarrier || undefined,
        trackingNumber: trackingNumber || undefined,
        recipient: {
          name: order.addressSnapshot?.name || order.user?.username || 'Customer',
          email: order.user?.email || '',
          phone: order.addressSnapshot?.phoneNumber || '',
        },
        shippingAddress: {
          street: order.addressSnapshot?.street || '',
          street2: order.addressSnapshot?.street2 || '',
          city: order.addressSnapshot?.city || '',
          state: order.addressSnapshot?.state || '',
          postalCode: order.addressSnapshot?.postalCode || '',
          country: order.addressSnapshot?.country || 'US',
        },
        items: (order.items || []).map((item) => ({
          title: item.title || 'Merchandise',
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          size: item.size || '',
          color: item.color || '',
        })),
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw httpError(
        502,
        payload?.message || payload?.error || `Courier API returned HTTP ${response.status}.`
      );
    }

    const resolvedTracking =
      String(
        payload.trackingNumber ||
          payload.tracking_number ||
          payload.awb ||
          trackingNumber ||
          ''
      ).trim();
    const resolvedCarrier =
      String(
        payload.carrier ||
          payload.courier_name ||
          carrier ||
          integration.config?.defaultCarrier ||
          integration.displayName
      ).trim();
    const resolvedUrl = buildCarrierTrackingUrl({
      carrier: resolvedCarrier,
      trackingNumber: resolvedTracking,
      explicitUrl:
        payload.trackingUrl || payload.tracking_url || payload.tracking_url_provider || trackingUrl,
      template: integration.config?.trackingUrlTemplate,
    });

    return {
      providerKey: integration.providerKey,
      carrier: resolvedCarrier,
      trackingNumber: resolvedTracking,
      trackingUrl: resolvedUrl,
      shipmentId: String(payload.shipmentId || payload.shipment_id || payload.id || ''),
      labelUrl: sanitizeTrackingUrl(payload.labelUrl || payload.label_url || ''),
    };
  } catch (err) {
    if (err.status) throw err;
    throw httpError(
      502,
      err.name === 'AbortError'
        ? 'Courier API request timed out.'
        : err.message || 'Could not reach courier endpoint.'
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function testCourierConnection(integration) {
  if (!integration) throw httpError(404, 'Courier provider not found.');
  if (integration.providerKey === 'manual') {
    return {
      ok: true,
      message: 'Manual fulfillment adapter is active and ready.',
    };
  }

  const endpointUrl = sanitizeCourierEndpointUrl(integration.config?.endpointUrl || '');
  if (!endpointUrl) {
    return { ok: false, message: 'Configure an HTTPS Endpoint URL before testing.' };
  }
  if (!integration.credentials?.apiKey) {
    return { ok: false, message: 'API Key is required before testing connection.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const authVal = buildAuthHeaderValue(integration);
    const res = await fetch(endpointUrl, {
      method: 'HEAD',
      signal: controller.signal,
      headers: authVal
        ? { [integration.config?.authHeaderName || 'Authorization']: authVal }
        : {},
    });
    if (res.status >= 500) {
      return { ok: false, message: `Endpoint unreachable (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      message: `Endpoint reachable (HTTP ${res.status}) with credentials configured.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err.name === 'AbortError' ? 'Connection timed out after 5s.' : err.message,
    };
  } finally {
    clearTimeout(timeout);
  }
}
