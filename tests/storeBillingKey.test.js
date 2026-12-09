import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolveApplePrivateKey } from '../src/modules/subscription/storeBilling.js';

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
