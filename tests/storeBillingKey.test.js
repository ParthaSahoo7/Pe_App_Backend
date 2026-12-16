import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolveApplePrivateKey, resolveGoogleAuthOptions } from '../src/modules/subscription/storeBilling.js';

test('resolveApplePrivateKey reads pasted PEM text directly from APPLE_PRIVATE_KEY_PATH', () => {
  const resolved = resolveApplePrivateKey({
    APPLE_PRIVATE_KEY_PATH: '-----BEGIN PRIVATE KEY-----\\nKEYLINE1\\nKEYLINE2\\n-----END PRIVATE KEY-----',
  });
  assert.equal(resolved, '-----BEGIN PRIVATE KEY-----\nKEYLINE1\nKEYLINE2\n-----END PRIVATE KEY-----');
});

test('resolveApplePrivateKey decodes base64-encoded .p8 values', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\nBASE64KEY\n-----END PRIVATE KEY-----\n';
  const b64 = Buffer.from(pem, 'utf8').toString('base64');
  assert.equal(resolveApplePrivateKey({ APPLE_PRIVATE_KEY_PATH: b64 }), pem);
});

test('resolveApplePrivateKey also supports APPLE_PRIVATE_KEY and disk file paths', () => {
  assert.equal(
    resolveApplePrivateKey({ APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nALT\\n-----END PRIVATE KEY-----' }),
    '-----BEGIN PRIVATE KEY-----\nALT\n-----END PRIVATE KEY-----'
  );

  const dir = mkdtempSync(path.join(os.tmpdir(), 'apple-key-test-'));
  const filePath = path.join(dir, 'test.p8');
  try {
    writeFileSync(filePath, '-----BEGIN PRIVATE KEY-----\nDISKKEY\n-----END PRIVATE KEY-----\n', 'utf8');
    assert.match(resolveApplePrivateKey({ APPLE_PRIVATE_KEY_PATH: filePath }), /DISKKEY/);
    assert.equal(resolveApplePrivateKey({}), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveGoogleAuthOptions supports inline JSON, base64 JSON, and key file paths', () => {
  const sampleCreds = {
    type: 'service_account',
    client_email: 'play-billing-verifier@music-collision-radio-19e57.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nKEYLINE\\n-----END PRIVATE KEY-----\\n',
  };
  const jsonText = JSON.stringify(sampleCreds);

  const fromJson = resolveGoogleAuthOptions({ GOOGLE_APPLICATION_CREDENTIALS: jsonText });
  assert.equal(fromJson.credentials.client_email, sampleCreds.client_email);
  assert.equal(fromJson.credentials.private_key, '-----BEGIN PRIVATE KEY-----\nKEYLINE\n-----END PRIVATE KEY-----\n');

  const b64 = Buffer.from(jsonText, 'utf8').toString('base64');
  const fromBase64 = resolveGoogleAuthOptions({ GOOGLE_SERVICE_ACCOUNT_JSON: b64 });
  assert.equal(fromBase64.credentials.client_email, sampleCreds.client_email);
  assert.match(fromBase64.credentials.private_key, /KEYLINE/);

  const prettyB64 = Buffer.from(JSON.stringify(sampleCreds, null, 2), 'utf8').toString('base64');
  const fromPrettyBase64 = resolveGoogleAuthOptions({ GOOGLE_SERVICE_ACCOUNT_JSON: prettyB64 });
  assert.equal(fromPrettyBase64.credentials.client_email, sampleCreds.client_email);
  assert.match(fromPrettyBase64.credentials.private_key, /KEYLINE/);

  const fromPath = resolveGoogleAuthOptions({
    GOOGLE_APPLICATION_CREDENTIALS: '/etc/secrets/google-play-service-account.json',
  });
  assert.equal(fromPath.keyFilename, '/etc/secrets/google-play-service-account.json');
  assert.equal(fromPath.credentials, undefined);

  assert.deepEqual(resolveGoogleAuthOptions({}), {
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  });
});
