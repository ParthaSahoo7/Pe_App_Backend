import test from 'node:test';
import assert from 'node:assert/strict';
import {
  redactLogText,
  redactSensitiveData,
  extractLogEntry,
  MongoServerLogTransport,
} from '../src/utils/winstonMongoTransport.js';

test('redactLogText and redactSensitiveData strip secrets, bearer tokens, signed query params, and ANSI codes', () => {
  const dirtyText =
    '\u001b[31mAuth failed\u001b[39m Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig url=https://cdn.test/a.mp3?X-Amz-Signature=deadbeef123&foo=bar';
  const cleanText = redactLogText(dirtyText);
  assert.doesNotMatch(cleanText, /eyJhbGci/);
  assert.doesNotMatch(cleanText, /deadbeef123/);
  assert.doesNotMatch(cleanText, /\u001b/);
  assert.match(cleanText, /Bearer \[REDACTED\]/);
  assert.match(cleanText, /X-Amz-Signature=\[REDACTED\]/);

  const redacted = redactSensitiveData({
    userId: 'usr_123',
    password: 'mySecretPassword',
    nested: {
      resetToken: 'otp-secret-999',
      email: 'aria@example.com',
    },
  });
  assert.equal(redacted.userId, 'usr_123');
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.nested.resetToken, '[REDACTED]');
  assert.equal(redacted.nested.email, 'aria@example.com');
});

test('extractLogEntry captures structured HTTP response logs and morgan strings cleanly', () => {
  const structured = extractLogEntry(
    {
      level: 'error',
      message: 'HTTP request',
      method: 'post',
      path: '/api/v1/payment/confirm?token=abc123',
      status: 500,
      durationMs: 42.5,
      requestId: 'req-uuid-1',
      userId: 'user-7',
      stack: 'Error: Stripe timeout\n    at confirm',
    },
    { instanceId: 'ecs-task-01' }
  );

  assert.equal(structured.level, 'error');
  assert.equal(structured.method, 'POST');
  assert.equal(structured.status, 500);
  assert.equal(structured.durationMs, 42.5);
  assert.equal(structured.requestId, 'req-uuid-1');
  assert.equal(structured.userId, 'user-7');
  assert.equal(structured.instanceId, 'ecs-task-01');
  assert.match(structured.path, /token=\[REDACTED\]/);
  assert.match(structured.stack, /Stripe timeout/);

  const morganLine = extractLogEntry({
    level: 'http',
    message: 'req-99 usr-88 GET /api/v1/albums 200 18.420 ms - body={}',
  });
  assert.equal(morganLine.level, 'http');
  assert.equal(morganLine.requestId, 'req-99');
  assert.equal(morganLine.userId, 'usr-88');
  assert.equal(morganLine.method, 'GET');
  assert.equal(morganLine.path, '/api/v1/albums');
  assert.equal(morganLine.status, 200);
  assert.equal(morganLine.durationMs, 18.42);
});

test('MongoServerLogTransport bounds in-memory buffer and skips DB writes cleanly when disconnected', async () => {
  const transport = new MongoServerLogTransport({
    maxBufferSize: 50,
    batchSize: 10,
    autoFlush: false,
    instanceId: 'test-instance',
  });

  try {
    for (let i = 0; i < 65; i += 1) {
      await new Promise((resolve) => {
        transport.log({ level: 'info', message: `Event #${i}` }, resolve);
      });
    }
    assert.equal(transport.getBufferLength(), 50);
    assert.equal(transport.buffer[0].message, 'Event #15');
    assert.equal(transport.buffer[49].message, 'Event #64');

    const flushed = await transport.flush();
    assert.equal(flushed, 0);
  } finally {
    transport.close();
  }
});
