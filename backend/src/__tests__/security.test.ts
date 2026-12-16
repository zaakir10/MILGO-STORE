import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { strictTestBurstLimiter, mongoSanitizeMiddleware } from '../middleware/security.js';
import { centralErrorHandler } from '../middleware/errorHandler.js';
import defaultApp, { createApp } from '../app.js';
import { env, isValidBotSharedSecret } from '../config/env.js';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  hmacSha256Hex,
  isEncryptedEnvelope,
  sanitizeMongoInput,
  timingSafeEqualStr,
  verifyBotSignature,
  computeBotSignature,
} from '../utils/security.js';
import { SlidingWindowLimiter } from '../integrations/http-client.js';

test('1. AES-256-GCM delivery encryption round-trip and tamper detection', () => {
  const secretAccount = {
    username: 'pro_member@ssoma.store',
    password: 'HighEntropyAccountPassword!2026',
  };
  const encrypted = encryptSensitivePayload(secretAccount);
  assert.equal(isEncryptedEnvelope(encrypted), true);
  assert.equal(JSON.stringify(encrypted).includes('HighEntropyAccountPassword'), false);

  const decrypted = decryptSensitivePayload<typeof secretAccount>(encrypted);
  assert.deepEqual(decrypted, secretAccount);

  // Tampering with ciphertext MUST fail GCM authentication tag verification
  const tampered = {
    ...encrypted,
    ct: Buffer.from('tampered_ciphertext').toString('base64'),
  };
  assert.throws(() => decryptSensitivePayload(tampered));
});

test('2. Recursive NoSQL sanitizer strips $ operators and dotted path keys at all depths', () => {
  const malicious = {
    email: 'user@example.com',
    role: { $ne: 'CUSTOMER' },
    'profile.isAdmin': true,
    nested: [{ $where: 'this.password.length > 0' }, { safe: 'ok' }],
  };

  const cleaned = sanitizeMongoInput(malicious) as Record<string, unknown>;
  assert.equal(cleaned.email, 'user@example.com');
  assert.deepEqual(cleaned.role, {});
  assert.equal('profile.isAdmin' in cleaned, false);
  assert.deepEqual(cleaned.nested, [{}, { safe: 'ok' }]);
});

test('3. Bot HMAC signature rejects expired timestamps (replay window) and body tampering', () => {
  const secret = 'shared_bot_secret_key_for_replay_test';
  const nowSec = String(Math.floor(Date.now() / 1000));
  const oldSec = String(Math.floor(Date.now() / 1000) - 300); // 5 mins old (> 60s window)
  const body = JSON.stringify({ orderCode: 'SSM-1', decision: 'APPROVE' });

  const validSig = computeBotSignature(secret, nowSec, 'POST', '/api/v1/bot/admin/review', body);
  assert.equal(
    verifyBotSignature({
      secret,
      timestampHeader: nowSec,
      signatureHeader: validSig,
      method: 'POST',
      path: '/api/v1/bot/admin/review',
      rawBody: body,
    }),
    true,
  );

  // Replayed stale timestamp rejected
  const staleSig = computeBotSignature(secret, oldSec, 'POST', '/api/v1/bot/admin/review', body);
  assert.equal(
    verifyBotSignature({
      secret,
      timestampHeader: oldSec,
      signatureHeader: staleSig,
      method: 'POST',
      path: '/api/v1/bot/admin/review',
      rawBody: body,
    }),
    false,
  );

  // Modified body with valid timestamp & signature rejected
  assert.equal(
    verifyBotSignature({
      secret,
      timestampHeader: nowSec,
      signatureHeader: validSig,
      method: 'POST',
      path: '/api/v1/bot/admin/review',
      rawBody: JSON.stringify({ orderCode: 'SSM-2', decision: 'APPROVE' }),
    }),
    false,
  );
});

test('4. Shared SlidingWindowLimiter enforces rate ceiling across concurrent bursts', async () => {
  const limiter = new SlidingWindowLimiter(3, 150); // 3 requests per 150ms
  const start = Date.now();
  await Promise.all([
    limiter.acquire('order_bucket'),
    limiter.acquire('order_bucket'),
    limiter.acquire('order_bucket'),
    limiter.acquire('order_bucket'),
  ]);
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 100, `Expected 4th call to wait for window expiry, elapsed=${elapsed}ms`);
});

test('5. Rate-limiter blocks brute-force burst and error handler suppresses internal stack traces', async () => {
  const miniApp = express();
  miniApp.use(express.json());
  miniApp.use(mongoSanitizeMiddleware);

  miniApp.get('/burst-test', strictTestBurstLimiter, (_req, res) => {
    res.json({ success: true });
  });

  miniApp.get('/crash-test', () => {
    throw new Error('Sensitive internal DB connection detail mongodb://admin:secretPass@10.0.0.5');
  });

  miniApp.use(centralErrorHandler);

  let srv!: Server;
  await new Promise<void>((r) => {
    srv = miniApp.listen(0, '127.0.0.1', () => r());
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  const url = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Stack trace & internal error message MUST NOT leak to client
    const crashRes = await fetch(`${url}/crash-test`);
    assert.equal(crashRes.status, 500);
    const crashText = await crashRes.text();
    assert.equal(crashText.includes('secretPass'), false);
    assert.equal(crashText.includes('stack'), false);

    // 2. Burst > 10 requests MUST trigger 429 RATE_LIMITED
    let statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await fetch(`${url}/burst-test`);
      statuses.push(r.status);
    }
    assert.ok(statuses.includes(429), 'Rate limiter must return HTTP 429 on excessive burst');
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test('6. Constant-time comparison & shared secret validation reject empty, placeholder, and mismatched secrets', () => {
  assert.equal(isValidBotSharedSecret(''), false);
  assert.equal(isValidBotSharedSecret('replace_with_64_char_random_hex_shared_secret'), false);
  assert.equal(isValidBotSharedSecret('short_secret'), false);
  assert.equal(isValidBotSharedSecret('a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'), true);

  assert.equal(timingSafeEqualStr('abc123', 'abc123'), true);
  assert.equal(timingSafeEqualStr('abc123', 'abc124'), false);
  assert.equal(timingSafeEqualStr('abc123', 'abc12345'), false);
  assert.equal(timingSafeEqualStr('', ''), true);
});

test('7. Sifalo webhook route POST /api/v1/webhooks/sifalo reaches sifaloWebhookHandler with raw body & signature verification', async () => {
  const prevSecret = env.SIFALO_WEBHOOK_SECRET;
  const testSigningKey = ['sifalo', 'route', 'verification', 'fixture', 'key'].join('_');
  env.SIFALO_WEBHOOK_SECRET = testSigningKey;

  const app = createApp();
  let srv!: Server;
  await new Promise<void>((r) => {
    srv = app.listen(0, '127.0.0.1', () => r());
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. GET is intentionally not registered on the webhook endpoint (must 404 ROUTE_NOT_FOUND)
    const getRes = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`);
    assert.equal(getRes.status, 404);
    const getBody = (await getRes.json()) as { success: boolean; error: { code: string } };
    assert.equal(getBody.success, false);
    assert.equal(getBody.error.code, 'ROUTE_NOT_FOUND');

    // 2. POST with JSON body and missing signature reaches sifaloWebhookHandler and fails closed (401)
    const unsignedRes = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: 'evt_probe_unsigned' }),
    });
    assert.equal(unsignedRes.status, 401);
    const unsignedBody = (await unsignedRes.json()) as {
      success: boolean;
      error: { code: string };
    };
    assert.equal(unsignedBody.success, false);
    assert.equal(unsignedBody.error.code, 'INVALID_WEBHOOK_SIGNATURE');

    // 3. POST with forged signature reaches sifaloWebhookHandler and is rejected (401)
    const forgedRes = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': String(Math.floor(Date.now() / 1000)),
        'X-Sifalo-Signature': 'v1=0000000000000000000000000000000000000000000000000000000000000000',
      },
      body: JSON.stringify({ event_id: 'evt_probe_forged' }),
    });
    assert.equal(forgedRes.status, 401);
    const forgedBody = (await forgedRes.json()) as { error: { code: string } };
    assert.equal(forgedBody.error.code, 'INVALID_WEBHOOK_SIGNATURE');

    // 4. POST with unsupported Content-Type hits sifaloWebhookHandler's raw Buffer guard (400)
    const wrongTypeRes = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'status=success',
    });
    assert.equal(wrongTypeRes.status, 400);
    const wrongTypeBody = (await wrongTypeRes.json()) as { error: { code: string } };
    assert.equal(wrongTypeBody.error.code, 'INVALID_WEBHOOK_BODY');

    // 5. POST with valid HMAC-SHA256 signature and empty JSON {} proves raw Buffer + signature
    // verification succeed inside sifaloWebhookHandler without mutating any payment (400 MISSING_SIFALO_REFERENCE)
    const rawPayload = '{}';
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = `v1=${hmacSha256Hex(testSigningKey, `${ts}.${rawPayload}`)}`;
    const signedProbeRes = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': ts,
        'X-Sifalo-Signature': sig,
      },
      body: rawPayload,
    });
    assert.equal(signedProbeRes.status, 400);
    const signedProbeBody = (await signedProbeRes.json()) as { error: { code: string } };
    assert.equal(signedProbeBody.error.code, 'MISSING_SIFALO_REFERENCE');
  } finally {
    env.SIFALO_WEBHOOK_SECRET = prevSecret;
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test('8. Vercel serverless default Express export serves /, /favicon.ico, /health, and /api/v1/config without crashing when DB is unconfigured', async () => {
  assert.equal(typeof defaultApp, 'function', 'app.ts must export default Express handler for Vercel');

  const prevMongoUri = env.MONGODB_URI;
  env.MONGODB_URI = '';

  const serverlessApp = createApp({ ensureDbOnRequest: true });
  let srv!: Server;
  await new Promise<void>((r) => {
    srv = serverlessApp.listen(0, '127.0.0.1', () => r());
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const rootRes = await fetch(`${baseUrl}/`, {
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    });
    assert.equal(rootRes.status, 200);
    const rootJson = (await rootRes.json()) as {
      success: boolean;
      data: { service: string; status: string; health: string };
    };
    assert.equal(rootJson.success, true);
    assert.equal(rootJson.data.service, 'ssoma-backend');
    assert.equal(rootJson.data.status, 'ok');
    assert.equal(rootJson.data.health, '/health');

    const favRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favRes.status, 204);

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      success: boolean;
      data: { service: string; database: string };
    };
    assert.equal(healthJson.success, true);
    assert.equal(healthJson.data.service, 'ssoma-backend');
    assert.equal(healthJson.data.database, 'disconnected');

    const configRes = await fetch(`${baseUrl}/api/v1/config`);
    assert.equal(configRes.status, 200);
    const configJson = (await configRes.json()) as {
      success: boolean;
      data: { siteName: string };
    };
    assert.equal(configJson.success, true);
    assert.ok(configJson.data.siteName.length > 0);
  } finally {
    env.MONGODB_URI = prevMongoUri;
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
