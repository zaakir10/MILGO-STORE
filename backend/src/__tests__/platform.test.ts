import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import mongoose from 'mongoose';

// Force test mode before importing app modules
process.env.NODE_ENV = 'test';
process.env.BOT_BACKEND_SHARED_SECRET = 'test_bot_shared_secret_64_chars_0123456789abcdef0123456789abcdef';
process.env.DELIVERY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.EVC_WEBHOOK_SECRET = 'test_evc_webhook_secret_12345';
process.env.BINANCE_PAY_SECRET_KEY = 'test_binance_pay_secret_key_12345';
process.env.BINANCE_PAY_WEBHOOK_SECRET = 'test_binance_pay_secret_key_12345';
process.env.BINANCE_USDT_WALLET = 'TSSomaOfficialTreasuryWalletTRC20X';
process.env.BINANCE_RPC_URL = 'https://mock-tron-indexer.internal';
process.env.INITIAL_SUPER_ADMIN_CLERK_ID = 'user_superadmin_1';
process.env.SIFALO_ENV = 'staging';
process.env.SIFALO_API_USER = 'test_sifalo_merchant_user';
process.env.SIFALO_API_KEY = 'sp_test_sifalo_secret_key';
process.env.SIFALO_WEBHOOK_SECRET = 'test_sifalo_webhook_secret_12345';

const { createApp } = await import('../app.js');
const { setTestSessionVerifier } = await import('../middleware/auth.js');
const { ggSoma } = await import('../integrations/gg-soma/client.js');
const { binanceClient, OFFICIAL_USDT_CONTRACTS } = await import(
  '../integrations/binance/binanceClient.js'
);
const { sifaloClient } = await import('../integrations/sifalo/sifaloClient.js');
const {
  computeBotSignature,
  hmacSha256Hex,
  hmacSha512UpperHex,
  isEncryptedEnvelope,
  toMinor,
} = await import('../utils/security.js').then(async (sec) => {
  const money = await import('../utils/money.js');
  return { ...sec, ...money };
});
const {
  AuditLog,
  Category,
  Migration,
  Notification,
  Order,
  OrderFulfillment,
  OrderRefund,
  Payment,
  Product,
  Supplier,
  SupplierApiLog,
  SupplierOrder,
  SupplierSyncLog,
  Transaction,
  User,
  Wallet,
  WalletDeposit,
  WalletTransaction,
} = await import('../models/index.js');
const { runPendingMigrations } = await import('../migrations/runMigrations.js');
const { setSmtpSenderForTest } = await import('../services/notificationService.js');

const MONGOD_WIN_PATH = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';

let mongodProc: ChildProcess | null = null;
let mongoTmpDir = '';
let httpServer: Server;
let baseUrl = '';

async function startLocalMongod(): Promise<string> {
  if (process.env.TEST_MONGODB_URI) {
    return process.env.TEST_MONGODB_URI;
  }
  if (!existsSync(MONGOD_WIN_PATH)) {
    throw new Error(`mongod binary not found at ${MONGOD_WIN_PATH}`);
  }

  const baseTmp = join(process.cwd(), '.tmp-mongo');
  mkdirSync(baseTmp, { recursive: true });
  mongoTmpDir = mkdtempSync(join(baseTmp, 'run-'));
  process.env.SSOMA_UPLOAD_DIR = join(mongoTmpDir, 'uploads');
  const port = 27000 + Math.floor(Math.random() * 2000);

  mongodProc = spawn(
    MONGOD_WIN_PATH,
    ['--dbpath', mongoTmpDir, '--port', String(port), '--bind_ip', '127.0.0.1'],
    { stdio: 'ignore' },
  );

  const uri = `mongodb://127.0.0.1:${port}/ssoma_test`;
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15_000,
    directConnection: true,
  });
  return uri;
}

function authHeader(token: string) {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

function signedBotHeaders(
  method: string,
  path: string,
  rawBody: string,
  tgUserId?: string,
  chatType = 'private',
) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = computeBotSignature(
    process.env.BOT_BACKEND_SHARED_SECRET!,
    ts,
    method,
    path,
    rawBody,
  );
  return {
    'Content-Type': 'application/json',
    'X-SSoma-Bot-Timestamp': ts,
    'X-SSoma-Bot-Signature': sig,
    ...(tgUserId ? { 'X-SSoma-Telegram-User-Id': tgUserId } : {}),
    'X-SSoma-Telegram-Chat-Type': chatType,
  };
}

before(async () => {
  await startLocalMongod();

  // Deterministic Clerk JWT verifier for tests
  setTestSessionVerifier(async (token: string) => {
    if (token === 'tok_superadmin') {
      return { sub: 'user_superadmin_1', email: 'owner@ssoma.store', fullName: 'SSoma Owner' };
    }
    if (token === 'tok_admin') {
      return { sub: 'user_admin_1', email: 'admin@ssoma.store', fullName: 'SSoma Admin' };
    }
    if (token === 'tok_alice') {
      return { sub: 'user_alice_1', email: 'alice@example.com', fullName: 'Alice Customer' };
    }
    if (token === 'tok_bob') {
      return { sub: 'user_bob_2', email: 'bob@example.com', fullName: 'Bob Customer' };
    }
    if (token === 'tok_farah') {
      return { sub: 'user_farah_web', email: 'farah@example.com', fullName: 'Farah Web' };
    }
    throw new Error('Invalid or expired JWT');
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    httpServer = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral HTTP port');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  setTestSessionVerifier(null);
  ggSoma.setFetchOverride(undefined);
  ggSoma.setApiKeyForTest(undefined);
  binanceClient.setFetchOverride(undefined);

  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await mongoose.disconnect();
  if (mongodProc) {
    mongodProc.kill('SIGKILL');
    mongodProc.unref();
    await new Promise((r) => setTimeout(r, 400));
  }
  if (mongoTmpDir) {
    try {
      rmSync(mongoTmpDir, { recursive: true, force: true });
    } catch {
      // ignore Windows file lock cleanup delay
    }
  }
});

test('1. Money precision utility avoids floating-point drift', () => {
  assert.equal(toMinor('19.99'), 1999);
  assert.equal(toMinor(0.1 + 0.2), 30);
  assert.equal(toMinor('150.5'), 15050);
});

test('2. Health check, Helmet security headers, and CORS enforcement', async () => {
  const res = await fetch(`${baseUrl}/api/v1/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

  const body = (await res.json()) as { success: boolean; data: { database: string } };
  assert.equal(body.success, true);
  assert.equal(body.data.database, 'connected');

  // Disallowed CORS origin is rejected with 403
  const corsRes = await fetch(`${baseUrl}/api/v1/health`, {
    headers: { Origin: 'https://evil-phishing.example' },
  });
  assert.equal(corsRes.status, 403);
});

test('3. Clerk Auth, RBAC, Role Escalation blocking, and SUPER_ADMIN promotion', async () => {
  // Unauthenticated access rejected
  const unauth = await fetch(`${baseUrl}/api/v1/customer/me`);
  assert.equal(unauth.status, 401);

  // Invalid/expired JWT rejected
  const expired = await fetch(`${baseUrl}/api/v1/customer/me`, {
    headers: authHeader('tok_expired_forged'),
  });
  assert.equal(expired.status, 401);

  // Alice logs in -> provisioned strictly as CUSTOMER
  const aliceMe = await fetch(`${baseUrl}/api/v1/customer/me`, {
    headers: authHeader('tok_alice'),
  });
  assert.equal(aliceMe.status, 200);
  const aliceJson = (await aliceMe.json()) as { data: { role: string } };
  assert.equal(aliceJson.data.role, 'CUSTOMER');

  // Alice attempts mass-assignment privilege escalation via PATCH /customer/me
  const escalateRes = await fetch(`${baseUrl}/api/v1/customer/me`, {
    method: 'PATCH',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({ fullName: 'Alice', role: 'SUPER_ADMIN' }),
  });
  assert.equal(escalateRes.status, 400); // Rejected by strict Zod schema
  const aliceDb = await User.findOne({ clerkUserId: 'user_alice_1' });
  assert.equal(aliceDb?.role, 'CUSTOMER');

  // Alice attempts unauthorized admin endpoint -> 403 + AuditLog recorded
  const aliceAdminTry = await fetch(`${baseUrl}/api/v1/admin/overview`, {
    headers: authHeader('tok_alice'),
  });
  assert.equal(aliceAdminTry.status, 403);
  const secAudit = await AuditLog.findOne({
    actor: 'customer:user_alice_1',
    action: 'security.unauthorized_role_access',
  });
  assert.ok(secAudit, 'Unauthorized admin attempt must be logged in AuditLog');

  // Bootstrap SUPER_ADMIN logs in & promotes user_admin_1 to ADMIN
  await fetch(`${baseUrl}/api/v1/customer/me`, { headers: authHeader('tok_superadmin') });
  await fetch(`${baseUrl}/api/v1/customer/me`, { headers: authHeader('tok_admin') });

  const promoteRes = await fetch(`${baseUrl}/api/v1/admin/customers/user_admin_1/role`, {
    method: 'PATCH',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({ role: 'ADMIN' }),
  });
  assert.equal(promoteRes.status, 200);

  // ADMIN cannot grant SUPER_ADMIN (only SUPER_ADMIN can modify roles)
  const adminEscalate = await fetch(`${baseUrl}/api/v1/admin/customers/user_alice_1/role`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ role: 'SUPER_ADMIN' }),
  });
  assert.equal(adminEscalate.status, 403);
});

let supplierProductSlug = '';

test('4. Admin product management & strict hiding of internal supplier cost/ref', async () => {
  const catRes = await fetch(`${baseUrl}/api/v1/admin/categories`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'AI Tools',
      slug: 'ai-tools',
      description: 'AI Subscriptions',
    }),
  });
  assert.equal(catRes.status, 201);

  const prodRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'ChatGPT Plus 1 Month',
      slug: 'chatgpt-plus-test',
      shortDescription: 'AI assistant subscription',
      description: 'Full 30-day access',
      categorySlug: 'ai-tools',
      providerName: 'OpenAI',
      price: 2000, // $20.00 customer price
      deliveryType: 'READY_ACCOUNT',
      source: 'SUPPLIER',
      supplierCost: 1400, // $14.00 secret supplier cost
      supplierRef: {
        provider: 'OpenAI',
        productId: '9901',
        productSlug: 'gg-chatgpt-1m',
      },
      isFeatured: true,
      isPublished: true,
    }),
  });
  assert.equal(prodRes.status, 201);
  supplierProductSlug = 'chatgpt-plus-test';

  // Invalid non-integer supplier productId must be rejected on SUPPLIER creation
  const badSupplierIdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Invalid Supplier ID Item',
      slug: 'invalid-supplier-id-item',
      price: 1000,
      deliveryType: 'LINK',
      source: 'SUPPLIER',
      supplierRef: { productId: 'not_an_integer' },
    }),
  });
  assert.equal(badSupplierIdRes.status, 400);

  // Public catalog endpoint MUST NOT leak supplierCost, supplierRef, profitMarginMinor, or source
  const pubRes = await fetch(`${baseUrl}/api/v1/catalog/products/${supplierProductSlug}`);
  assert.equal(pubRes.status, 200);
  const pubBody = (await pubRes.json()) as { data: Record<string, unknown> };
  assert.equal(pubBody.data.price, 2000);
  assert.equal('supplierCost' in pubBody.data, false);
  assert.equal('supplierRef' in pubBody.data, false);
  assert.equal('profitMarginMinor' in pubBody.data, false);
  assert.equal('source' in pubBody.data, false);
});

test('5. NoSQL injection payloads are sanitized and rejected', async () => {
  const injRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      productIdOrSlug: { $gt: '' },
      quantity: 1,
      paymentMethod: 'EVC_PLUS',
    }),
  });
  assert.equal(injRes.status, 400);
});

let aliceOrderCode = '';
let alicePaymentCode = '';
let supplierPostOrdersCount = 0;

test('6. Checkout, Manual EVC Claim Security, IDOR Protection, Anti-Replay & Idempotent GG Soma Fulfillment', async () => {
  // Configure mocked GG Soma Partner API
  ggSoma.setApiKeyForTest('gg_test_partner_key_secret');
  ggSoma.setFetchOverride((async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ balance: 125.0, currency: 'USD' }), { status: 200 });
    }
    if (u.includes('/catalog/products/')) {
      return new Response(
        JSON.stringify({ id: 9901, name: 'ChatGPT Plus', available: true, price: 14.0 }),
        { status: 200 },
      );
    }
    if (u.endsWith('/orders') && init?.method === 'POST') {
      supplierPostOrdersCount++;
      const reqBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      assert.equal(typeof reqBody.productId, 'number', 'GG Soma productId MUST be a JSON number');
      assert.equal(Number.isInteger(reqBody.productId), true, 'GG Soma productId MUST be an integer');
      assert.equal(reqBody.productId, 9901);
      assert.equal('productSlug' in reqBody, false);
      assert.equal('productCode' in reqBody, false);
      return new Response(
        JSON.stringify({
          orderCode: 'GG-ORD-5501',
          externalOrderId: reqBody.externalOrderId,
          status: 'DELIVERED',
          deliveryType: 'READY_ACCOUNT',
          delivery: {
            email: 'vip_seat_01@delivered.example',
            password: 'UltraSecretDeliveredPassword!99',
          },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  }) as typeof fetch);

  // Alice creates order
  const orderRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      productIdOrSlug: supplierProductSlug,
      quantity: 1,
      paymentMethod: 'EVC_PLUS',
    }),
  });
  assert.equal(orderRes.status, 201);
  const orderJson = (await orderRes.json()) as { data: { orderCode: string; status: string } };
  aliceOrderCode = orderJson.data.orderCode;
  assert.equal(orderJson.data.status, 'PAYMENT_PENDING');

  // Alice initiates EVC Plus payment
  const initPayRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({ orderCode: aliceOrderCode, method: 'EVC_PLUS' }),
  });
  assert.equal(initPayRes.status, 200);
  const initPayJson = (await initPayRes.json()) as {
    data: { payment: { paymentCode: string } };
  };
  alicePaymentCode = initPayJson.data.payment.paymentCode;

  // Alice submits EVC payment reference -> MUST only transition to PAYMENT_REVIEW, NEVER PAID!
  const claimRes = await fetch(`${baseUrl}/api/v1/customer/payments/claim`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      orderCode: aliceOrderCode,
      reference: 'EVC-REF-77889900',
      payerPhone: '0615123456',
    }),
  });
  assert.equal(claimRes.status, 200);

  const checkOrderWhileReview = await fetch(
    `${baseUrl}/api/v1/customer/orders/${aliceOrderCode}`,
    { headers: authHeader('tok_alice') },
  );
  const reviewOrderJson = (await checkOrderWhileReview.json()) as { data: { status: string } };
  assert.equal(reviewOrderJson.data.status, 'PAYMENT_REVIEW');
  assert.equal(supplierPostOrdersCount, 0, 'Supplier order must NOT be placed before verified payment');

  // Delivery cannot be accessed before verification
  const prematureDeliv = await fetch(
    `${baseUrl}/api/v1/customer/orders/${aliceOrderCode}/delivery`,
    { headers: authHeader('tok_alice') },
  );
  assert.equal(prematureDeliv.status, 422);

  // Bob attempts IDOR against Alice's order -> 404
  const bobIdorOrder = await fetch(`${baseUrl}/api/v1/customer/orders/${aliceOrderCode}`, {
    headers: authHeader('tok_bob'),
  });
  assert.equal(bobIdorOrder.status, 404);

  // Bob creates his own order and tries to REPLAY Alice's EVC reference -> 409 CONFLICT
  const bobOrderRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
    method: 'POST',
    headers: authHeader('tok_bob'),
    body: JSON.stringify({
      productIdOrSlug: supplierProductSlug,
      quantity: 1,
      paymentMethod: 'EVC_PLUS',
    }),
  });
  const bobOrder = ((await bobOrderRes.json()) as { data: { orderCode: string } }).data;
  await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
    method: 'POST',
    headers: authHeader('tok_bob'),
    body: JSON.stringify({ orderCode: bobOrder.orderCode, method: 'EVC_PLUS' }),
  });
  const bobReplayRes = await fetch(`${baseUrl}/api/v1/customer/payments/claim`, {
    method: 'POST',
    headers: authHeader('tok_bob'),
    body: JSON.stringify({
      orderCode: bobOrder.orderCode,
      reference: 'EVC-REF-77889900',
      payerPhone: '0615999999',
    }),
  });
  assert.equal(bobReplayRes.status, 409, 'Reused payment reference must be rejected with 409');

  // Admin approves Alice's payment -> triggers GG Soma fulfillment
  const approve1 = await fetch(
    `${baseUrl}/api/v1/admin/payments/${alicePaymentCode}/review`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Verified SMS receipt' }),
    },
  );
  assert.equal(approve1.status, 200);

  // Admin accidentally double-clicks APPROVE -> MUST be 100% idempotent (no duplicate supplier order or ledger!)
  const approve2 = await fetch(
    `${baseUrl}/api/v1/admin/payments/${alicePaymentCode}/review`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Duplicate click' }),
    },
  );
  assert.equal(approve2.status, 200);
  assert.equal(supplierPostOrdersCount, 1, 'GG Soma POST /orders must be called strictly ONCE');
  assert.equal(await SupplierOrder.countDocuments({ orderCode: aliceOrderCode }), 1);
  assert.equal(
    await Transaction.countDocuments({ orderCode: aliceOrderCode, type: 'PAYMENT_CAPTURED' }),
    1,
  );

  // Verify raw MongoDB document stores READY_ACCOUNT credentials ENCRYPTED at rest
  const rawOrderInDb = await Order.findOne({ orderCode: aliceOrderCode }).lean();
  assert.ok(rawOrderInDb);
  assert.equal(rawOrderInDb.status, 'DELIVERED');
  assert.equal(isEncryptedEnvelope(rawOrderInDb.delivery), true);
  assert.equal(
    JSON.stringify(rawOrderInDb.delivery).includes('UltraSecretDeliveredPassword!99'),
    false,
    'Plaintext password must NEVER appear in raw MongoDB document',
  );

  // Bob attempts IDOR on Alice's completed delivery -> 404
  const bobIdorDelivery = await fetch(
    `${baseUrl}/api/v1/customer/orders/${aliceOrderCode}/delivery`,
    { headers: authHeader('tok_bob') },
  );
  assert.equal(bobIdorDelivery.status, 404);

  // Alice fetches her own delivery -> decrypted READY_ACCOUNT payload returned
  const aliceDeliveryRes = await fetch(
    `${baseUrl}/api/v1/customer/orders/${aliceOrderCode}/delivery`,
    { headers: authHeader('tok_alice') },
  );
  assert.equal(aliceDeliveryRes.status, 200);
  const aliceDeliveryJson = (await aliceDeliveryRes.json()) as {
    data: { delivery: { payload: { password: string } } };
  };
  assert.equal(
    aliceDeliveryJson.data.delivery.payload.password,
    'UltraSecretDeliveredPassword!99',
  );
});

test('7. Webhook Signature Security (Forged Rejection, Valid Acceptance & Replay Deduplication) + On-Chain USDT Verification', async () => {
  // Forged EVC webhook
  const forgedEvc = await fetch(`${baseUrl}/api/v1/webhooks/evc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Evc-Signature': 'deadbeef_forged' },
    body: JSON.stringify({ paymentCode: alicePaymentCode, status: 'COMPLETED', amount: 20 }),
  });
  assert.equal(forgedEvc.status, 401);

  // Forged Binance Pay webhook
  const forgedBin = await fetch(`${baseUrl}/api/v1/webhooks/binance-pay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'BinancePay-Timestamp': String(Date.now()),
      'BinancePay-Nonce': 'nonce123',
      'BinancePay-Signature': 'FORGED_SIGNATURE',
    },
    body: JSON.stringify({ bizType: 'PAY', bizStatus: 'PAY_SUCCESS' }),
  });
  assert.equal(forgedBin.status, 401);

  // ADMIN (non-SUPER_ADMIN) MUST NOT modify sensitive platform/payment settings
  const adminSettingsAttempt = await fetch(`${baseUrl}/api/v1/admin/settings`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      usdtNetwork: 'TRC20',
      usdtWalletAddress: 'TSSomaOfficialTreasuryWalletTRC20X',
    }),
  });
  assert.equal(adminSettingsAttempt.status, 403);

  // SUPER_ADMIN configures treasury wallet + mock blockchain RPC
  const superSettingsRes = await fetch(`${baseUrl}/api/v1/admin/settings`, {
    method: 'PATCH',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({
      usdtNetwork: 'TRC20',
      usdtWalletAddress: 'TSSomaOfficialTreasuryWalletTRC20X',
    }),
  });
  assert.equal(superSettingsRes.status, 200);

  process.env.BINANCE_USDT_WALLET = 'TSSomaOfficialTreasuryWalletTRC20X';
  process.env.BINANCE_RPC_URL = 'https://mock-tron-indexer.internal';

  const usdtOrderRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      productIdOrSlug: supplierProductSlug,
      quantity: 1,
      paymentMethod: 'BINANCE',
    }),
  });
  const usdtOrder = ((await usdtOrderRes.json()) as { data: { orderCode: string } }).data;

  await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({ orderCode: usdtOrder.orderCode, method: 'BINANCE' }),
  });

  const validTxHash = 'a'.repeat(64);
  const underpaidTxHash = 'b'.repeat(64);

  binanceClient.setFetchOverride((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes(underpaidTxHash)) {
      return new Response(
        JSON.stringify({
          confirmed: true,
          success: true,
          tokenContract: OFFICIAL_USDT_CONTRACTS.TRC20.contract,
          to: 'TSSomaOfficialTreasuryWalletTRC20X',
          amountDecimal: '5.00', // Underpaid ($5 vs $20)
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        confirmed: true,
        success: true,
        tokenContract: OFFICIAL_USDT_CONTRACTS.TRC20.contract,
        to: 'TSSomaOfficialTreasuryWalletTRC20X',
        amountDecimal: '20.00',
      }),
      { status: 200 },
    );
  }) as typeof fetch);

  // Underpaid txHash rejected with 422
  const underpaidRes = await fetch(`${baseUrl}/api/v1/customer/payments/claim`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      orderCode: usdtOrder.orderCode,
      txHash: underpaidTxHash,
      network: 'TRC20',
    }),
  });
  assert.equal(underpaidRes.status, 422);

  // Exact verified on-chain USDT transfer auto-completes payment & fulfills order!
  const verifiedChainRes = await fetch(`${baseUrl}/api/v1/customer/payments/claim`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      orderCode: usdtOrder.orderCode,
      txHash: validTxHash,
      network: 'TRC20',
    }),
  });
  assert.equal(verifiedChainRes.status, 200);
  const verifiedChainJson = (await verifiedChainRes.json()) as {
    data: { autoVerified: boolean; status: string };
  };
  assert.equal(verifiedChainJson.data.autoVerified, true);
  assert.equal(verifiedChainJson.data.status, 'COMPLETED');

  // Test valid signed EVC webhook + replay deduplication
  const whPayload = JSON.stringify({
    eventId: 'evc_evt_unique_1',
    paymentCode: alicePaymentCode,
    transactionId: 'EVC-REF-77889900',
    status: 'COMPLETED',
    amount: '20.00',
    currency: 'USD',
  });
  const validEvcSig = hmacSha256Hex(process.env.EVC_WEBHOOK_SECRET!, whPayload);
  const whRes1 = await fetch(`${baseUrl}/api/v1/webhooks/evc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Evc-Signature': validEvcSig },
    body: whPayload,
  });
  assert.equal(whRes1.status, 200);

  const whReplay = await fetch(`${baseUrl}/api/v1/webhooks/evc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Evc-Signature': validEvcSig },
    body: whPayload,
  });
  assert.equal(whReplay.status, 200);
  const whReplayJson = (await whReplay.json()) as { data: { duplicate: boolean } };
  assert.equal(whReplayJson.data.duplicate, true);

  // Valid signed Binance Pay webhook + replay deduplication
  const bpBody = JSON.stringify({ bizType: 'PAY', bizStatus: 'PAY_OTHER', data: '{}' });
  const bpTs = String(Date.now());
  const bpNonce = 'unique_binance_nonce_0001';
  const bpSig = hmacSha512UpperHex(
    process.env.BINANCE_PAY_WEBHOOK_SECRET!,
    `${bpTs}\n${bpNonce}\n${bpBody}\n`,
  );
  const bpRes1 = await fetch(`${baseUrl}/api/v1/webhooks/binance-pay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'BinancePay-Timestamp': bpTs,
      'BinancePay-Nonce': bpNonce,
      'BinancePay-Signature': bpSig,
    },
    body: bpBody,
  });
  assert.equal(bpRes1.status, 200);
});

test('8. Telegram Account Linking, Single-Use Token, Private-Chat Enforcement & Admin Bot RBAC', async () => {
  // Unsigned bot request rejected
  const unsignedBot = await fetch(`${baseUrl}/api/v1/bot/admin/overview`);
  assert.equal(unsignedBot.status, 401);

  // Authenticated /api/v1/bot/health handshake succeeds with valid signature
  const botHealthPath = '/api/v1/bot/health';
  const botHealthOk = await fetch(`${baseUrl}${botHealthPath}`, {
    method: 'GET',
    headers: signedBotHeaders('GET', botHealthPath, ''),
  });
  assert.equal(botHealthOk.status, 200);
  const botHealthJson = (await botHealthOk.json()) as {
    success: boolean;
    data: { authenticated: boolean };
  };
  assert.equal(botHealthJson.data.authenticated, true);

  // Wrong bot signature rejected with 401 and does not expose secret
  const badSigRes = await fetch(`${baseUrl}${botHealthPath}`, {
    method: 'GET',
    headers: {
      'X-SSoma-Bot-Timestamp': String(Math.floor(Date.now() / 1000)),
      'X-SSoma-Bot-Signature': '0'.repeat(64),
    },
  });
  assert.equal(badSigRes.status, 401);
  const badSigBody = await badSigRes.text();
  assert.equal(badSigBody.includes(process.env.BOT_BACKEND_SHARED_SECRET!), false);

  // Missing BOT_BACKEND_SHARED_SECRET on backend fails closed with 503 BOT_AUTH_UNCONFIGURED
  const savedSecret = process.env.BOT_BACKEND_SHARED_SECRET!;
  const { env } = await import('../config/env.js');
  const prevEnvSecret = env.BOT_BACKEND_SHARED_SECRET;
  env.BOT_BACKEND_SHARED_SECRET = '';
  try {
    const unconfiguredRes = await fetch(`${baseUrl}${botHealthPath}`, {
      method: 'GET',
      headers: signedBotHeaders('GET', botHealthPath, ''),
    });
    assert.equal(unconfiguredRes.status, 503);
    const unconfiguredJson = (await unconfiguredRes.json()) as {
      error: { code: string };
    };
    assert.equal(unconfiguredJson.error.code, 'BOT_AUTH_UNCONFIGURED');
  } finally {
    env.BOT_BACKEND_SHARED_SECRET = prevEnvSecret;
    process.env.BOT_BACKEND_SHARED_SECRET = savedSecret;
  }

  // Alice issues a one-time Telegram link token
  const tokRes = await fetch(`${baseUrl}/api/v1/customer/telegram/link-token`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
  });
  assert.equal(tokRes.status, 201);
  const { token: linkToken } = ((await tokRes.json()) as { data: { token: string } }).data;

  // Customer Bot links Alice's Telegram ID 100200300
  const linkPath = '/api/v1/bot/customer/link';
  const linkBody = JSON.stringify({
    token: linkToken,
    tgUserId: '100200300',
    tgUsername: 'alice_tg',
  });
  const linkRes = await fetch(`${baseUrl}${linkPath}`, {
    method: 'POST',
    headers: signedBotHeaders('POST', linkPath, linkBody),
    body: linkBody,
  });
  assert.equal(linkRes.status, 200);

  // Re-using the single-use token MUST fail with 401
  const reuseRes = await fetch(`${baseUrl}${linkPath}`, {
    method: 'POST',
    headers: signedBotHeaders('POST', linkPath, linkBody),
    body: linkBody,
  });
  assert.equal(reuseRes.status, 401);

  // Attempting to fetch READY_ACCOUNT credentials from a Telegram GROUP chat MUST fail with 403
  const delivPath = `/api/v1/bot/customer/orders/${aliceOrderCode}/delivery`;
  const groupDelivRes = await fetch(`${baseUrl}${delivPath}`, {
    method: 'GET',
    headers: signedBotHeaders('GET', delivPath, '', '100200300', 'supergroup'),
  });
  assert.equal(groupDelivRes.status, 403);

  // Fetching from a PRIVATE Telegram chat succeeds for linked owner
  const privDelivRes = await fetch(`${baseUrl}${delivPath}`, {
    method: 'GET',
    headers: signedBotHeaders('GET', delivPath, '', '100200300', 'private'),
  });
  assert.equal(privDelivRes.status, 200);

  // Alice (CUSTOMER) tries to run Admin Bot command -> 403 + ADMIN_SECURITY_ALERT generated!
  const adminOverviewPath = '/api/v1/bot/admin/overview';
  const unauthorizedAdminBot = await fetch(`${baseUrl}${adminOverviewPath}`, {
    method: 'GET',
    headers: signedBotHeaders('GET', adminOverviewPath, '', '100200300'),
  });
  assert.equal(unauthorizedAdminBot.status, 403);
  const alertDoc = await Notification.findOne({
    userClerkId: 'ADMIN',
    type: 'ADMIN_SECURITY_ALERT',
  });
  assert.ok(alertDoc, 'Unauthorized admin bot access must create ADMIN_SECURITY_ALERT');

  // Admin user links Telegram ID 999888777 -> automatically gets isAdminAllowed: true and accesses Admin Bot overview
  const adminTokRes = await fetch(`${baseUrl}/api/v1/customer/telegram/link-token`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
  });
  const adminLinkToken = ((await adminTokRes.json()) as { data: { token: string } }).data.token;
  const adminLinkBody = JSON.stringify({
    token: adminLinkToken,
    tgUserId: '999888777',
    tgUsername: 'ssoma_admin',
  });
  const adminLinkRes = await fetch(`${baseUrl}${linkPath}`, {
    method: 'POST',
    headers: signedBotHeaders('POST', linkPath, adminLinkBody),
    body: adminLinkBody,
  });
  assert.equal(adminLinkRes.status, 200);

  const authorizedAdminBot = await fetch(`${baseUrl}${adminOverviewPath}`, {
    method: 'GET',
    headers: signedBotHeaders('GET', adminOverviewPath, '', '999888777'),
  });
  assert.equal(authorizedAdminBot.status, 200);
  const overviewJson = (await authorizedAdminBot.json()) as {
    data: { metrics: { grossRevenueMinor: number; completedOrders: number } };
  };
  assert.equal(overviewJson.data.metrics.grossRevenueMinor, 4000); // $20 EVC + $20 USDT = $40.00
  assert.equal(overviewJson.data.metrics.completedOrders, 2);

  // ADMIN (999888777) CANNOT access SUPER_ADMIN-only maintenance endpoint
  const maintPath = '/api/v1/bot/admin/settings/maintenance';
  const adminMaintTry = await fetch(`${baseUrl}${maintPath}`, {
    method: 'POST',
    headers: signedBotHeaders(
      'POST',
      maintPath,
      JSON.stringify({ maintenanceMode: false }),
      '999888777',
    ),
    body: JSON.stringify({ maintenanceMode: false }),
  });
  assert.equal(adminMaintTry.status, 403);

  // Customer CANNOT issue an admin enrollment token or enroll on Admin Bot
  const custEnrollTokTry = await fetch(`${baseUrl}/api/v1/admin/telegram/enroll-token`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({ expectedTgUserId: '100200300' }),
  });
  assert.equal(custEnrollTokTry.status, 403);

  const custSelfTokRes = await fetch(`${baseUrl}/api/v1/customer/telegram/link-token`, {
    method: 'POST',
    headers: authHeader('tok_bob'),
    body: JSON.stringify({}),
  });
  const bobToken = ((await custSelfTokRes.json()) as { data: { token: string } }).data.token;
  const adminEnrollPath = '/api/v1/bot/admin/enroll';
  const bobAdminEnrollBody = JSON.stringify({
    token: bobToken,
    tgUserId: '200300400',
    tgUsername: 'admin', // Spoofed username must NEVER grant admin access
  });
  const bobAdminEnrollTry = await fetch(`${baseUrl}${adminEnrollPath}`, {
    method: 'POST',
    headers: signedBotHeaders('POST', adminEnrollPath, bobAdminEnrollBody),
    body: bobAdminEnrollBody,
  });
  assert.equal(bobAdminEnrollTry.status, 403);

  // SUPER_ADMIN (provisioned via INITIAL_SUPER_ADMIN_CLERK_ID) issues bound enrollment token for Telegram ID 999000111
  const superEnrollTokRes = await fetch(`${baseUrl}/api/v1/admin/telegram/enroll-token`, {
    method: 'POST',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({ expectedTgUserId: '999000111' }),
  });
  assert.equal(superEnrollTokRes.status, 201);
  const superEnrollToken = (
    (await superEnrollTokRes.json()) as { data: { token: string; expectedTgUserId: string } }
  ).data;
  assert.equal(superEnrollToken.expectedTgUserId, '999000111');

  // Wrong Telegram ID trying to redeem token bound to 999000111 MUST be rejected (403 TELEGRAM_ID_MISMATCH)
  const hijackerBody = JSON.stringify({
    token: superEnrollToken.token,
    tgUserId: '777111222',
    tgUsername: 'attacker',
  });
  const hijackerRes = await fetch(`${baseUrl}${adminEnrollPath}`, {
    method: 'POST',
    headers: signedBotHeaders('POST', adminEnrollPath, hijackerBody),
    body: hijackerBody,
  });
  assert.equal(hijackerRes.status, 403);

  // Wait: token was consumed/invalidated on failed attempt OR let's issue fresh token for real owner 999000111
  const superEnrollTokRes2 = await fetch(`${baseUrl}/api/v1/admin/telegram/enroll-token`, {
    method: 'POST',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({ expectedTgUserId: '999000111' }),
  });
  const freshToken = ((await superEnrollTokRes2.json()) as { data: { token: string } }).data.token;

  const ownerEnrollBody = JSON.stringify({
    token: freshToken,
    tgUserId: '999000111',
    tgUsername: 'ssoma_owner',
  });
  const ownerEnrollRes = await fetch(`${baseUrl}${adminEnrollPath}`, {
    method: 'POST',
    headers: signedBotHeaders('POST', adminEnrollPath, ownerEnrollBody),
    body: ownerEnrollBody,
  });
  assert.equal(ownerEnrollRes.status, 200);
  const ownerEnrollJson = (await ownerEnrollRes.json()) as {
    data: { role: string; isAdminAllowed: boolean; tgUserId: string };
  };
  assert.equal(ownerEnrollJson.data.role, 'SUPER_ADMIN');
  assert.equal(ownerEnrollJson.data.isAdminAllowed, true);
  assert.equal(ownerEnrollJson.data.tgUserId, '999000111');

  // Authorized SUPER_ADMIN (999000111) CAN access SUPER_ADMIN maintenance configuration on Admin Bot
  const superMaintRes = await fetch(`${baseUrl}${maintPath}`, {
    method: 'POST',
    headers: signedBotHeaders(
      'POST',
      maintPath,
      JSON.stringify({ maintenanceMode: false }),
      '999000111',
    ),
    body: JSON.stringify({ maintenanceMode: false }),
  });
  assert.equal(superMaintRes.status, 200);

  // Verify AuditLog recorded authorized access AND never exposed raw tokens
  const authAudit = await AuditLog.findOne({
    actor: 'bot:admin:user_superadmin_1:tg:999000111',
    action: 'bot.admin.authorized_access',
  });
  assert.ok(authAudit, 'Authorized Admin Bot request must be recorded in AuditLog');
  const allAuditsText = JSON.stringify(await AuditLog.find().lean());
  assert.equal(allAuditsText.includes(freshToken), false, 'Tokens must NEVER be logged in AuditLog');
});

test('9. Defensive 500 prevention: invalid ObjectIds, NaN pagination queries, and offers filter', async () => {
  // Invalid notification ObjectId must return 400 INVALID_ID rather than Mongoose CastError 500
  const badNotifRes = await fetch(`${baseUrl}/api/v1/customer/notifications/not-a-valid-id/read`, {
    method: 'PATCH',
    headers: authHeader('tok_alice'),
  });
  assert.equal(badNotifRes.status, 400);
  const badNotifJson = (await badNotifRes.json()) as { error: { code: string } };
  assert.equal(badNotifJson.error.code, 'INVALID_ID');

  // Non-numeric pagination query (?page=abc&limit=bad) must default safely instead of BSONError 500
  const badPageRes = await fetch(`${baseUrl}/api/v1/customer/orders?page=abc&limit=bad`, {
    headers: authHeader('tok_alice'),
  });
  assert.equal(badPageRes.status, 200);
  const badPageJson = (await badPageRes.json()) as { data: { page: number; limit: number } };
  assert.equal(badPageJson.data.page, 1);
  assert.equal(badPageJson.data.limit, 15);

  // Unknown catalog product slug must return 404 PRODUCT_NOT_FOUND
  const missingProdRes = await fetch(`${baseUrl}/api/v1/catalog/products/nonexistent-product-xyz`);
  assert.equal(missingProdRes.status, 404);

  // Offers filter must only return published products where compareAtPrice > price
  const prodRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Discounted Promo Test Card',
      slug: 'promo-test-card',
      price: 1200,
      compareAtPrice: 1800,
      deliveryType: 'COUPON',
      isPublished: true,
    }),
  });
  assert.equal(prodRes.status, 201);

  const offersRes = await fetch(`${baseUrl}/api/v1/catalog/products?offers=true`);
  assert.equal(offersRes.status, 200);
  const offersJson = (await offersRes.json()) as {
    data: { items: Array<{ slug: string; price: number; compareAtPrice?: number | null }> };
  };
  assert.ok(offersJson.data.items.some((p) => p.slug === 'promo-test-card'));
  for (const item of offersJson.data.items) {
    assert.ok(
      typeof item.compareAtPrice === 'number' && item.compareAtPrice > item.price,
      'Offers filter must strictly return items with compareAtPrice > price',
    );
  }
});

test('10. Bot Catalog Sync endpoint reflects Admin create/update/unpublish/delete immediately and hides supplier secrets', async () => {
  const botCatPath = '/api/v1/bot/catalog/products';

  // Reject unsigned requests
  const unauthRes = await fetch(`${baseUrl}${botCatPath}`);
  assert.equal(unauthRes.status, 401);

  // Admin creates a published product + unpublished draft
  const pubRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Bot Sync Verified Pro',
      slug: 'bot-sync-verified-pro',
      shortDescription: 'Synced live to bot',
      benefits: ['Instant sync', 'Encrypted vault'],
      price: 1500,
      compareAtPrice: 2000,
      availability: 'IN_STOCK',
      deliveryType: 'COUPON',
      deliveryInstructions: 'Redeem online at partner portal.',
      supplierCost: 850,
      supplierRef: { productSlug: 'internal_secret_ref' },
      isPublished: true,
    }),
  });
  assert.equal(pubRes.status, 201);
  const createdPub = ((await pubRes.json()) as { data: { id: string } }).data;

  const draftRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Hidden Draft Product',
      slug: 'hidden-draft-product',
      price: 900,
      deliveryType: 'LINK',
      isPublished: false,
    }),
  });
  assert.equal(draftRes.status, 201);

  // Bot fetches initial catalog snapshot
  const snap1Res = await fetch(`${baseUrl}${botCatPath}`, {
    headers: signedBotHeaders('GET', botCatPath, ''),
  });
  assert.equal(snap1Res.status, 200);
  const snap1 = (
    (await snap1Res.json()) as {
      data: {
        unchanged: boolean;
        version: string;
        products: Array<Record<string, unknown>>;
      };
    }
  ).data;
  assert.equal(snap1.unchanged, false);
  const syncedItem = snap1.products.find((p) => p.slug === 'bot-sync-verified-pro');
  assert.ok(syncedItem, 'Published product must appear in bot catalog snapshot');
  assert.equal(syncedItem.price, 1500);
  assert.equal(syncedItem.deliveryInstructions, 'Redeem online at partner portal.');
  assert.equal('supplierCost' in syncedItem, false, 'Supplier cost must NEVER leak to bot');
  assert.equal('supplierRef' in syncedItem, false, 'Supplier ref must NEVER leak to bot');
  assert.equal(
    snap1.products.some((p) => p.slug === 'hidden-draft-product'),
    false,
    'Unpublished drafts must NEVER appear in bot catalog',
  );

  // Conditional poll with matching knownVersion returns unchanged=true
  const samePath = `${botCatPath}?knownVersion=${encodeURIComponent(snap1.version)}`;
  const sameRes = await fetch(`${baseUrl}${samePath}`, {
    headers: signedBotHeaders('GET', samePath, ''),
  });
  assert.equal(sameRes.status, 200);
  const sameJson = ((await sameRes.json()) as { data: { unchanged: boolean } }).data;
  assert.equal(sameJson.unchanged, true);

  // Admin updates product price -> bot sync with old version reflects new price immediately
  const updRes = await fetch(`${baseUrl}/api/v1/admin/products/${createdPub.id}`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ price: 1750, availability: 'LIMITED' }),
  });
  assert.equal(updRes.status, 200);

  const snap2Res = await fetch(`${baseUrl}${samePath}`, {
    headers: signedBotHeaders('GET', samePath, ''),
  });
  const snap2 = (
    (await snap2Res.json()) as {
      data: { unchanged: boolean; version: string; products: Array<Record<string, unknown>> };
    }
  ).data;
  assert.equal(snap2.unchanged, false);
  assert.notEqual(snap2.version, snap1.version);
  const updatedItem = snap2.products.find((p) => p.slug === 'bot-sync-verified-pro');
  assert.equal(updatedItem?.price, 1750);
  assert.equal(updatedItem?.availability, 'LIMITED');

  // Admin unpublishes / deletes -> disappears immediately from bot snapshot
  const delRes = await fetch(`${baseUrl}/api/v1/admin/products/${createdPub.id}`, {
    method: 'DELETE',
    headers: authHeader('tok_admin'),
  });
  assert.equal(delRes.status, 200);

  const snap3Path = `${botCatPath}?knownVersion=${encodeURIComponent(snap2.version)}`;
  const snap3Res = await fetch(`${baseUrl}${snap3Path}`, {
    headers: signedBotHeaders('GET', snap3Path, ''),
  });
  const snap3 = (
    (await snap3Res.json()) as { data: { unchanged: boolean; products: Array<{ slug: string }> } }
  ).data;
  assert.equal(snap3.unchanged, false);
  assert.equal(
    snap3.products.some((p) => p.slug === 'bot-sync-verified-pro'),
    false,
    'Deleted product must disappear immediately from bot snapshot',
  );
});

test('11. Sifalo Pay Hosted Checkout, Idempotent Duplicate Guard, Verify, Replay Protection, Cancel & Expiry', async () => {
  // Ensure SUPER_ADMIN has SIFALO_PAY enabled (or create clean product for Sifalo tests)
  const settingsPatch = await fetch(`${baseUrl}/api/v1/admin/settings`, {
    method: 'PATCH',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({ enabledPaymentMethods: ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'] }),
  });
  assert.equal(settingsPatch.status, 200);

  const prodRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Sifalo Test Voucher',
      slug: 'sifalo-test-voucher',
      price: 1200, // $12.00
      deliveryType: 'COUPON',
      source: 'MANUAL',
      manualStockItems: [
        { value: 'SIF-CODE-111' },
        { value: 'SIF-CODE-222' },
        { value: 'SIF-CODE-333' },
      ],
      isPublished: true,
    }),
  });
  assert.equal(prodRes.status, 201);

  let gatewayInitCalls = 0;
  let verifyCalls = 0;
  let nextVerifyResponse: Record<string, unknown> = {
    sid: 'SID_HOSTED_101',
    account: '252611111111',
    payment_type: 'CARD',
    amount: '12.00',
    currency: 'USD',
    response: 'Your Transaction has been Processed!',
    status: 'success',
    code: 601,
  };

  sifaloClient.setFetchOverride(async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : {};

    if (url.endsWith('/gateway/')) {
      gatewayInitCalls += 1;
      // Official docs: /gateway/ MUST send HTTP Basic Auth
      const expectedBasic = `Basic ${Buffer.from('test_sifalo_merchant_user:sp_test_sifalo_secret_key').toString('base64')}`;
      assert.equal(headers.Authorization || headers.authorization, expectedBasic);
      assert.equal(body.gateway, 'checkout');
      assert.equal(body.currency, 'USD');
      assert.equal(body.amount, '12.00');
      assert.ok(String(body.return_url).includes('order_id='), 'return_url must contain order_id');
      return new Response(JSON.stringify({ key: 'YWVmKey123', token: 'tokHosted987' }), {
        status: 200,
      });
    }

    if (url.endsWith('/gateway/verify.php')) {
      verifyCalls += 1;
      // Official docs: verify.php MUST NOT send HTTP Basic Auth
      assert.equal(headers.Authorization || headers.authorization, undefined);
      return new Response(JSON.stringify(nextVerifyResponse), { status: 200 });
    }

    throw new Error(`Unexpected Sifalo URL in mock: ${url}`);
  });

  try {
    // A. Create Order 1 and initiate Hosted Checkout twice -> must be idempotent (only 1 Sifalo /gateway/ call)
    const ord1Res = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ productIdOrSlug: 'sifalo-test-voucher', quantity: 1, paymentMethod: 'SIFALO_PAY' }),
    });
    assert.equal(ord1Res.status, 201);
    const ord1 = ((await ord1Res.json()) as { data: { orderCode: string } }).data;

    const init1 = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, method: 'SIFALO_PAY', sifaloGateway: 'checkout' }),
    });
    assert.equal(init1.status, 200);
    const init1Data = (
      (await init1.json()) as {
        data: { payment: { paymentCode: string; status: string }; instructions: { checkoutUrl: string } };
      }
    ).data;
    assert.equal(init1Data.payment.status, 'PENDING');
    assert.ok(init1Data.instructions.checkoutUrl.startsWith('https://pay.sifalo.net/checkout/?key=YWVmKey123'));
    assert.equal(gatewayInitCalls, 1);

    // Duplicate initiation call returns identical session without calling Sifalo again
    const init1Dup = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, method: 'SIFALO_PAY' }),
    });
    assert.equal(init1Dup.status, 200);
    assert.equal(gatewayInitCalls, 1, 'Duplicate initiate must NOT hit Sifalo gateway twice');

    // Frontend verification failure / pending must NEVER falsely mark Paid: check pending state first
    nextVerifyResponse = {
      sid: 'SID_HOSTED_101',
      order_id: init1Data.payment.paymentCode,
      amount: '12.00',
      currency: 'USD',
      status: 'pending',
      code: 603,
      response: 'Waiting on customer authorization',
    };
    const vPend = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, sid: 'SID_HOSTED_101' }),
    });
    assert.equal(vPend.status, 200);
    const vPendData = ((await vPend.json()) as { data: { status: string; autoVerified: boolean } }).data;
    assert.equal(vPendData.status, 'PROCESSING');
    assert.equal(vPendData.autoVerified, false);

    // Valid underpayment attempt must be REJECTED cleanly (422 PAYMENT_AMOUNT_MISMATCH)
    nextVerifyResponse = {
      sid: 'SID_HOSTED_101',
      order_id: init1Data.payment.paymentCode,
      amount: '5.00', // underpaid!
      currency: 'USD',
      payment_type: 'CARD',
      status: 'success',
      code: 601,
      response: 'Processed',
    };
    const vUnder = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, sid: 'SID_HOSTED_101' }),
    });
    assert.equal(vUnder.status, 422);

    // Valid exact paid verify -> Payment COMPLETED (Paid), Order DELIVERED, Dashboard API populated!
    nextVerifyResponse = {
      sid: 'SID_HOSTED_101',
      order_id: init1Data.payment.paymentCode,
      account: '450875****1019',
      amount: '12.00',
      currency: 'USD',
      payment_type: 'CARD',
      status: 'success',
      code: 601,
      response: 'Your Transaction has been Processed!',
    };
    const vPaid = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, sid: 'SID_HOSTED_101' }),
    });
    assert.equal(vPaid.status, 200);
    const vPaidData = (
      (await vPaid.json()) as { data: { status: string; orderStatus: string; autoVerified: boolean } }
    ).data;
    assert.equal(vPaidData.status, 'COMPLETED');
    assert.equal(vPaidData.autoVerified, true);
    assert.equal(vPaidData.orderStatus, 'DELIVERED');
    assert.ok(verifyCalls >= 3);

    // Verify Admin Payments dashboard endpoint returns Transaction ID, Customer, Amount, Method, Status, Payment Date
    const adminPayRes = await fetch(
      `${baseUrl}/api/v1/admin/payments?method=SIFALO_PAY&search=${encodeURIComponent(init1Data.payment.paymentCode)}`,
      { headers: authHeader('tok_admin') },
    );
    assert.equal(adminPayRes.status, 200);
    const adminPayItem = (
      (await adminPayRes.json()) as {
        data: {
          items: Array<{
            transactionId: string;
            amount: number;
            method: string;
            sifaloPaymentType?: string;
            status: string;
            paymentDate?: string;
            customer: { email: string | null; fullName: string | null };
          }>;
        };
      }
    ).data.items[0]!;
    assert.equal(adminPayItem.transactionId, 'SID_HOSTED_101');
    assert.equal(adminPayItem.amount, 1200);
    assert.equal(adminPayItem.method, 'SIFALO_PAY');
    assert.equal(adminPayItem.sifaloPaymentType, 'CARD');
    assert.equal(adminPayItem.status, 'COMPLETED');
    assert.ok(adminPayItem.paymentDate);
    assert.equal(adminPayItem.customer.email, 'alice@example.com');

    // B. Anti-Replay: Bob CANNOT reuse Alice's SID_HOSTED_101 on another order!
    const ord2Res = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ productIdOrSlug: 'sifalo-test-voucher', quantity: 1, paymentMethod: 'SIFALO_PAY' }),
    });
    assert.equal(ord2Res.status, 201);
    const ord2 = ((await ord2Res.json()) as { data: { orderCode: string } }).data;
    await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ orderCode: ord2.orderCode, method: 'SIFALO_PAY' }),
    });

    const replayTry = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ orderCode: ord2.orderCode, sid: 'SID_HOSTED_101' }),
    });
    assert.equal(replayTry.status, 409, 'Reusing another order Sifalo SID must return 409 Conflict');

    // C. Customer cancels unpaid Order 2 (verify.php reports pending) -> CANCELLED
    nextVerifyResponse = { status: 'pending', code: 603, response: 'Not paid yet' };
    const cancelRes = await fetch(`${baseUrl}/api/v1/customer/payments/cancel`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ orderCode: ord2.orderCode, reason: 'Changed mind' }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelJson = ((await cancelRes.json()) as { data: { status: string; alreadyPaid: boolean } }).data;
    assert.equal(cancelJson.status, 'CANCELLED');
    assert.equal(cancelJson.alreadyPaid, false);

    // D. Expired Sifalo session -> EXPIRED on verify when past expiresAt and unpaid
    const ord3Res = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ productIdOrSlug: 'sifalo-test-voucher', quantity: 1, paymentMethod: 'SIFALO_PAY' }),
    });
    const ord3 = ((await ord3Res.json()) as { data: { orderCode: string } }).data;
    const init3Res = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ orderCode: ord3.orderCode, method: 'SIFALO_PAY' }),
    });
    const init3 = ((await init3Res.json()) as { data: { payment: { paymentCode: string } } }).data;
    await Payment.updateOne(
      { paymentCode: init3.payment.paymentCode },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );
    nextVerifyResponse = { status: 'unknown', code: 0, response: 'Awaiting payment' };
    const expiredRes = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ orderCode: ord3.orderCode }),
    });
    assert.equal(expiredRes.status, 200);
    const expiredJson = ((await expiredRes.json()) as { data: { status: string; orderStatus: string } }).data;
    assert.equal(expiredJson.status, 'EXPIRED');
    assert.equal(expiredJson.orderStatus, 'CANCELLED');
  } finally {
    sifaloClient.setFetchOverride(undefined);
  }
});

test('12. Sifalo Pay e-Wallet Failed/Pending Codes (604/603/601), Signed Webhooks, Replay & Unknown Refs', async () => {
  let walletScenario: 'FAILED_604' | 'PENDING_603' = 'FAILED_604';

  sifaloClient.setFetchOverride(async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};

    if (url.endsWith('/gateway/')) {
      assert.equal(body.gateway, 'edahab');
      assert.equal(body.account, '252622222222');
      if (walletScenario === 'FAILED_604') {
        return new Response(
          JSON.stringify({ code: '604', sid: 'SID_FAIL_604', response: 'Insufficient wallet funds' }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ code: '603', sid: 'SID_WALLET_603', response: 'Approve PIN prompt on phone' }),
        { status: 200 },
      );
    }

    throw new Error(`Unexpected Sifalo call in Test 12: ${url}`);
  });

  try {
    // 1. Direct e-Wallet Failed (604)
    const ordFailRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ productIdOrSlug: 'sifalo-test-voucher', quantity: 1, paymentMethod: 'SIFALO_PAY' }),
    });
    const ordFail = ((await ordFailRes.json()) as { data: { orderCode: string } }).data;
    const initFailRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        orderCode: ordFail.orderCode,
        method: 'SIFALO_PAY',
        sifaloGateway: 'edahab',
        payerPhone: '252622222222',
      }),
    });
    assert.equal(initFailRes.status, 200);
    const failData = ((await initFailRes.json()) as { data: { payment: { status: string } } }).data;
    assert.equal(failData.payment.status, 'FAILED');

    // 2. Direct e-Wallet Pending (603) -> Signed Webhook Success (601) -> Replay Dedupe -> Forged Reject -> Unknown Ref -> Refund Webhook (605)
    walletScenario = 'PENDING_603';
    const ordWhRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ productIdOrSlug: 'sifalo-test-voucher', quantity: 1, paymentMethod: 'SIFALO_PAY' }),
    });
    const ordWh = ((await ordWhRes.json()) as { data: { orderCode: string } }).data;
    const initWhRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        orderCode: ordWh.orderCode,
        method: 'SIFALO_PAY',
        sifaloGateway: 'edahab',
        payerPhone: '252622222222',
      }),
    });
    const whPayment = (
      (await initWhRes.json()) as { data: { payment: { paymentCode: string; status: string } } }
    ).data.payment;
    assert.equal(whPayment.status, 'PROCESSING');

    // A. Forged webhook signature MUST be rejected with 401
    const paidWebhookBody = JSON.stringify({
      sid: 'SID_WALLET_603',
      order_id: whPayment.paymentCode,
      account: '252622222222',
      payment_type: 'EDAHAB',
      amount: '12.00',
      currency: 'USD',
      response: 'Your Transaction has been Processed!',
      status: 'success',
      code: 601,
      event_id: 'evt_sifalo_601_once',
    });
    const nowSec = String(Math.floor(Date.now() / 1000));
    const forgedHook = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': nowSec,
        'X-Sifalo-Signature': `v1=${'deadbeef'.repeat(8)}`,
        'X-Sifalo-Delivery-Id': 'evt_sifalo_601_once',
      },
      body: paidWebhookBody,
    });
    assert.equal(forgedHook.status, 401);

    // B. Valid signed webhook with unknown reference MUST return 404 & audit
    const unknownBody = JSON.stringify({
      sid: 'SID_UNKNOWN_999',
      order_id: 'NON_EXISTENT_ORDER',
      status: 'success',
      code: 601,
      amount: '12.00',
      currency: 'USD',
      event_id: 'evt_unknown_999',
    });
    const unknownSig = `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${nowSec}.${unknownBody}`)}`;
    const unknownHook = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': nowSec,
        'X-Sifalo-Signature': unknownSig,
        'X-Sifalo-Delivery-Id': 'evt_unknown_999',
      },
      body: unknownBody,
    });
    assert.equal(unknownHook.status, 404);

    // C. Valid HMAC-signed Sifalo webhook (601 Paid) -> fulfills order
    const validSig = `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${nowSec}.${paidWebhookBody}`)}`;
    const okHook = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': nowSec,
        'X-Sifalo-Signature': validSig,
        'X-Sifalo-Delivery-Id': 'evt_sifalo_601_once',
      },
      body: paidWebhookBody,
    });
    assert.equal(okHook.status, 200);
    const okJson = ((await okHook.json()) as { data: { duplicate: boolean } }).data;
    assert.equal(okJson.duplicate, false);

    // Verify order moved to DELIVERED and exactly 1 PAYMENT_CAPTURED ledger row exists
    const ordCheck = await Order.findOne({ orderCode: ordWh.orderCode });
    assert.equal(ordCheck?.status, 'DELIVERED');

    // D. Duplicate callback delivery with same event_id -> deduplicated!
    const dupHook = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': nowSec,
        'X-Sifalo-Signature': validSig,
        'X-Sifalo-Delivery-Id': 'evt_sifalo_601_once',
      },
      body: paidWebhookBody,
    });
    assert.equal(dupHook.status, 200);
    const dupJson = ((await dupHook.json()) as { data: { duplicate: boolean } }).data;
    assert.equal(dupJson.duplicate, true);
    const captureCount = await Transaction.countDocuments({
      orderCode: ordWh.orderCode,
      type: 'PAYMENT_CAPTURED',
    });
    assert.equal(captureCount, 1);

    // E. Signed Refund webhook (code 605) -> Payment REFUNDED & REFUND transaction created
    const refundBody = JSON.stringify({
      sid: 'SID_WALLET_603',
      order_id: whPayment.paymentCode,
      status: 'refunded',
      code: 605,
      amount: '12.00',
      currency: 'USD',
      event_id: 'evt_sifalo_605_refund',
    });
    const refundSig = `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${nowSec}.${refundBody}`)}`;
    const refundHook = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': nowSec,
        'X-Sifalo-Signature': refundSig,
        'X-Sifalo-Delivery-Id': 'evt_sifalo_605_refund',
      },
      body: refundBody,
    });
    assert.equal(refundHook.status, 200);
    const payAfterRefund = await Payment.findOne({ paymentCode: whPayment.paymentCode });
    assert.equal(payAfterRefund?.status, 'REFUNDED');
    const ordAfterRefund = await Order.findOne({ orderCode: ordWh.orderCode });
    assert.equal(ordAfterRefund?.status, 'REFUNDED');
  } finally {
    sifaloClient.setFetchOverride(undefined);
  }
});

test('13. Admin Overview Pulse, Analytics Time-Series, and Enriched Customers return real MongoDB aggregates', async () => {
  const unauthAnalytics = await fetch(`${baseUrl}/api/v1/admin/analytics?range=7d`);
  assert.equal(unauthAnalytics.status, 401);

  const customerAnalytics = await fetch(`${baseUrl}/api/v1/admin/analytics?range=7d`, {
    headers: authHeader('tok_alice'),
  });
  assert.equal(customerAnalytics.status, 403);

  const overviewRes = await fetch(`${baseUrl}/api/v1/admin/overview`, {
    headers: authHeader('tok_admin'),
  });
  assert.equal(overviewRes.status, 200);
  const overviewJson = (await overviewRes.json()) as {
    data: {
      metrics: { totalOrders: number };
      orderPulse: { all: number };
      paymentPulse: { completed: number };
      customerPulse: { total: number };
    };
  };
  assert.ok(overviewJson.data.orderPulse.all >= 1);
  assert.ok(overviewJson.data.customerPulse.total >= 2);
  assert.ok(overviewJson.data.paymentPulse.completed >= 1);

  const analytics7d = await fetch(`${baseUrl}/api/v1/admin/analytics?range=7d`, {
    headers: authHeader('tok_admin'),
  });
  assert.equal(analytics7d.status, 200);
  const a7Json = (await analytics7d.json()) as {
    data: {
      granularity: string;
      series: Array<{ salesMinor: number }>;
      summary: { orderCount: number };
    };
  };
  assert.equal(a7Json.data.granularity, 'day');
  assert.ok(a7Json.data.series.length >= 7);
  assert.ok(a7Json.data.summary.orderCount >= 1);

  const analyticsToday = await fetch(`${baseUrl}/api/v1/admin/analytics?range=today`, {
    headers: authHeader('tok_admin'),
  });
  assert.equal(analyticsToday.status, 200);
  const aTodayJson = (await analyticsToday.json()) as {
    data: { granularity: string; series: Array<unknown> };
  };
  assert.equal(aTodayJson.data.granularity, 'hour');
  assert.equal(aTodayJson.data.series.length, 24);

  const customersRes = await fetch(`${baseUrl}/api/v1/admin/customers`, {
    headers: authHeader('tok_admin'),
  });
  assert.equal(customersRes.status, 200);
  const custJson = (await customersRes.json()) as {
    data: { items: Array<{ clerkUserId: string; orderCount: number; totalSpendMinor: number }> };
  };
  const aliceRow = custJson.data.items.find((u) => u.clerkUserId === 'user_alice_1');
  assert.ok(aliceRow && aliceRow.orderCount >= 1, 'Customer spend and order count enrichment required');
});

test('14. GG Soma Partner v1 Sync, Manual Override Protection, Local Upload & Channel Visibility', async () => {
  let syncPass = 1;
  ggSoma.setApiKeyForTest('gg_test_partner_v1_secret_0001');
  ggSoma.setFetchOverride((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ data: { balance: 250.5, currency: 'USD' } }), {
        status: 200,
      });
    }
    if (u.endsWith('/health')) {
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    }
    if (u.endsWith('/usage')) {
      return new Response(JSON.stringify({ rpmLimit: 60 }), { status: 200 });
    }
    if (u.includes('/catalog/providers')) {
      return new Response(
        JSON.stringify({
          data: [{ id: 101, key: 'ai-suites', name: 'AI Suites', sortOrder: 1 }],
        }),
        { status: 200 },
      );
    }
    if (u.includes('/catalog/products/501') || u.includes('/catalog/products/claude-pro-1m')) {
      return new Response(
        JSON.stringify({
          data: {
            id: 501,
            slug: 'claude-pro-1m',
            name: 'Claude Pro 1 Month',
            description:
              '<blockquote><tg-emoji emoji-id="777">✅</tg-emoji> Priority Claude access</blockquote><script>alert("xss")</script>',
            descriptionFormat: 'HTML',
            instructions: 'Activate using supplied link at claude.ai/redeem',
            updatedAt: '2026-12-09T10:00:00Z',
          },
        }),
        { status: 200 },
      );
    }
    if (u.includes('/catalog/products/502') || u.includes('/catalog/products/temp-removed-app')) {
      return new Response(
        JSON.stringify({
          data: {
            id: 502,
            slug: 'temp-removed-app',
            name: 'Temporary Removed App',
            description: 'Short lived listing',
            descriptionFormat: 'TEXT',
            instructions: 'Open app',
          },
        }),
        { status: 200 },
      );
    }
    if (u.includes('/catalog/products')) {
      const items =
        syncPass === 1
          ? [
              {
                id: 501,
                slug: 'claude-pro-1m',
                productCode: 'CLD-1M',
                name: 'Claude Pro 1 Month',
                provider: { id: 101, key: 'ai-suites', name: 'AI Suites' },
                deliveryType: 'COUPON',
                catalogPrice: 20,
                yourPrice: 14,
                currency: 'USD',
                durationDays: 30,
                warranty: { enabled: true, days: 30 },
                stock: { inStock: true, count: 12, maxQuantity: 5 },
                bulkDiscount: {
                  enabled: true,
                  tiers: [{ minQuantity: 3, discountPercent: 10, unitPrice: 12.6 }],
                },
                flags: { hasInstructions: true, instantDelivery: true },
              },
              {
                id: 502,
                slug: 'temp-removed-app',
                name: 'Temporary Removed App',
                provider: { id: 101, key: 'ai-suites', name: 'AI Suites' },
                deliveryType: 'LINK',
                catalogPrice: 10,
                yourPrice: 5,
                currency: 'USD',
                stock: { inStock: true, count: 3, maxQuantity: 2 },
              },
            ]
          : [
              {
                id: 501,
                slug: 'claude-pro-1m',
                productCode: 'CLD-1M',
                name: 'Claude Pro 1 Month Upstream Rename',
                provider: { id: 101, key: 'ai-suites', name: 'AI Suites' },
                deliveryType: 'COUPON',
                catalogPrice: 22,
                yourPrice: 15,
                currency: 'USD',
                durationDays: 30,
                warranty: { enabled: true, days: 30 },
                stock: { inStock: true, count: 8, maxQuantity: 5 },
                bulkDiscount: {
                  enabled: true,
                  tiers: [{ minQuantity: 3, discountPercent: 10, unitPrice: 13.5 }],
                },
              },
            ];
      return new Response(JSON.stringify({ data: items }), { status: 200 });
    }
    return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
  }) as typeof fetch);

  try {
    // 1. Pass 1 sync populates central catalog, providers, details, tiers, warranty & sync logs
    const sync1 = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        publishNewProducts: true,
        overwritePrices: true,
        fetchDetails: true,
        waitForDetails: true,
      }),
    });
    assert.equal(sync1.status, 200);

    const claude = await Product.findOne({ slug: 'claude-pro-1m' });
    assert.ok(claude, 'Synced GG Soma product claude-pro-1m must exist in central Product DB');
    assert.equal(claude.externalProductId, '501');
    assert.equal(claude.productCode, 'CLD-1M');
    assert.equal(claude.supplierPrice, 1400);
    assert.equal(claude.durationDays, 30);
    assert.equal(claude.warrantyEnabled, true);
    assert.equal(claude.warrantyDays, 30);
    assert.equal(claude.stockCount, 12);
    assert.equal(claude.descriptionFormat, 'HTML');
    assert.ok(!claude.description.includes('<script'), 'Unsafe script tags must be stripped');
    assert.equal(claude.instructions, 'Activate using supplied link at claude.ai/redeem');
    assert.equal(claude.bulkDiscountEnabled, true);
    assert.equal(claude.bulkPricingTiers?.[0]?.minQuantity, 3);
    assert.equal(claude.providerName, 'AI Suites');
    assert.equal(claude.image, '', 'Do not invent image URLs when API has none');

    const catProvider = await Category.findOne({ slug: 'ai-suites' });
    assert.ok(catProvider?.isProviderCategory, 'GG Soma providers must upsert into Category');

    // 2. Connection status never leaks raw API key & exposes sync logs
    const statusRes = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/status`, {
      headers: authHeader('tok_admin'),
    });
    const statusText = await statusRes.text();
    assert.equal(statusRes.status, 200, `Expected 200 for gg-soma status, got ${statusRes.status}: ${statusText}`);
    assert.ok(!statusText.includes('gg_test_partner_v1_secret_0001'), 'Never expose supplier API key');

    const logsRes = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync-logs`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(logsRes.status, 200);
    const logsCount = await SupplierSyncLog.countDocuments({});
    assert.ok(logsCount >= 1);

    // 3. Reject unsafe SVG upload, accept magic-byte verified PNG upload & serve public + signed bot media
    const badSvg = await fetch(`${baseUrl}/api/v1/admin/uploads/product-image`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
        filename: 'evil.svg',
      }),
    });
    assert.equal(badSvg.status, 400);

    const pngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const goodUpload = await fetch(`${baseUrl}/api/v1/admin/uploads/product-image`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ dataUrl: pngDataUrl, filename: 'claude.png' }),
    });
    assert.equal(goodUpload.status, 201);
    const uploaded = ((await goodUpload.json()) as { data: { filename: string; urlPath: string } })
      .data;
    assert.ok(uploaded.urlPath.startsWith('/uploads/products/'));

    const publicImgRes = await fetch(`${baseUrl}${uploaded.urlPath}`);
    assert.equal(publicImgRes.status, 200);
    assert.equal(publicImgRes.headers.get('content-type'), 'image/png');

    const unauthBotMedia = await fetch(`${baseUrl}/api/v1/bot/media/products/${uploaded.filename}`);
    assert.equal(unauthBotMedia.status, 401);

    const botMediaPath = `/api/v1/bot/media/products/${uploaded.filename}`;
    const authBotMedia = await fetch(`${baseUrl}${botMediaPath}`, {
      headers: signedBotHeaders('GET', botMediaPath, ''),
    });
    assert.equal(authBotMedia.status, 200);
    assert.equal(authBotMedia.headers.get('content-type'), 'image/png');

    // 4. Admin edits description, price, localImage, and hides only on Telegram
    const patchRes = await fetch(`${baseUrl}/api/v1/admin/products/${claude._id}`, {
      method: 'PATCH',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        description: '<p>Curated SSOMA Claude description</p>',
        price: 2599,
        localImage: uploaded.urlPath,
        visibleOnTelegram: false,
      }),
    });
    assert.equal(patchRes.status, 200);

    const webSearch = await fetch(`${baseUrl}/api/v1/catalog/products?search=claude`);
    const webJson = ((await webSearch.json()) as { data: { items: Array<{ slug: string }> } }).data;
    assert.ok(webJson.items.some((x) => x.slug === 'claude-pro-1m'));

    const botListPath = '/api/v1/bot/catalog/list?search=claude';
    const botSearchHidden = await fetch(`${baseUrl}${botListPath}`, {
      headers: signedBotHeaders('GET', botListPath, ''),
    });
    const botHiddenJson = (
      (await botSearchHidden.json()) as { data: { items: Array<{ slug: string }> } }
    ).data;
    assert.ok(!botHiddenJson.items.some((x) => x.slug === 'claude-pro-1m'));

    // 5. Pass 2 sync updates upstream cost/stock & deactivates removed product without overwriting manual edits
    syncPass = 2;
    const sync2 = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ overwritePrices: true, fetchDetails: true, waitForDetails: true }),
    });
    assert.equal(sync2.status, 200);

    const claudeAfter = await Product.findOne({ slug: 'claude-pro-1m' });
    assert.equal(claudeAfter?.supplierPrice, 1500);
    assert.equal(claudeAfter?.stockCount, 8);
    assert.equal(claudeAfter?.price, 2599, 'Manually edited price must be preserved');
    assert.equal(
      claudeAfter?.description,
      '<p>Curated SSOMA Claude description</p>',
      'Manually edited description must be preserved',
    );
    assert.equal(claudeAfter?.localImage, uploaded.urlPath, 'Uploaded localImage must be preserved');

    const removedAfter = await Product.findOne({ slug: 'temp-removed-app' });
    assert.equal(removedAfter?.supplierActive, false);
    assert.equal(removedAfter?.availability, 'OUT_OF_STOCK');

    // 6. Save sync settings interval cleanly
    const saveSettingsRes = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/settings`, {
      method: 'PATCH',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        ggSomaAutoSyncEnabled: true,
        ggSomaSyncIntervalMinutes: 30,
      }),
    });
    assert.equal(saveSettingsRes.status, 200);
  } finally {
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('15. Multi-Supplier CRUD + Encrypted Credentials, Categories + Bulk Assign, Auto Stock Hide/Restore, Safe Sync Guard & Purchase Protection', async () => {
  // 1. Idempotent migrations run cleanly and backfill supplierId + visibility fields
  const mig1 = await runPendingMigrations();
  assert.ok(mig1.applied.length >= 1, 'Expected initial migrations to apply');
  const mig2 = await runPendingMigrations();
  assert.equal(mig2.applied.length, 0, 'Repeated migration run must be idempotent');

  // 2. Multi-Supplier CRUD with AES-256-GCM encrypted credentials & zero secret leakage
  const createSupRes = await fetch(`${baseUrl}/api/v1/admin/suppliers`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Partner Vault Two',
      code: 'VAULT_TWO',
      type: 'API',
      adapterKey: 'CUSTOM_API',
      baseUrl: 'https://partner2.example/api/v1',
      apiKey: 'sup_ultra_secret_key_9999',
      notes: 'Secondary digital license supplier',
    }),
  });
  assert.equal(createSupRes.status, 201);
  const createdSup = ((await createSupRes.json()) as { data: { id: string; credentialHint: string; hasCredentials: boolean } }).data;
  assert.equal(createdSup.hasCredentials, true);
  assert.ok(createdSup.credentialHint.endsWith('9999'));

  const listSupRes = await fetch(`${baseUrl}/api/v1/admin/suppliers`, {
    headers: authHeader('tok_admin'),
  });
  assert.equal(listSupRes.status, 200);
  const listSupText = await listSupRes.text();
  assert.ok(!listSupText.includes('sup_ultra_secret_key_9999'), 'Supplier credentials must never leak in API responses');
  assert.ok(!listSupText.includes('encryptedCredentials'), 'Encrypted envelope must be stripped from responses');

  const rawSupDoc = await Supplier.findById(createdSup.id);
  assert.ok(rawSupDoc && isEncryptedEnvelope(rawSupDoc.encryptedCredentials), 'Supplier credentials must be stored AES-256-GCM encrypted');

  const disableSupRes = await fetch(`${baseUrl}/api/v1/admin/suppliers/${createdSup.id}`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ isEnabled: false }),
  });
  assert.equal(disableSupRes.status, 200);
  const disabledSup = ((await disableSupRes.json()) as { data: { status: string; isEnabled: boolean } }).data;
  assert.equal(disabledSup.isEnabled, false);
  assert.equal(disabledSup.status, 'DISABLED');

  // 3. Category management: edit, Website vs Telegram visibility, and multi-product assignment
  const createCatRes = await fetch(`${baseUrl}/api/v1/admin/categories`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Curated AI Suite',
      slug: 'curated-ai-suite',
      description: 'Top AI memberships',
      icon: 'Sparkles',
      sortOrder: 5,
      isActive: true,
      websiteVisible: true,
      telegramVisible: false,
    }),
  });
  assert.equal(createCatRes.status, 201);
  const createdCat = ((await createCatRes.json()) as { data: { _id: string } }).data;

  const webCats = ((await (await fetch(`${baseUrl}/api/v1/catalog/categories`)).json()) as {
    data: Array<{ slug: string }>;
  }).data;
  assert.ok(webCats.some((c) => c.slug === 'curated-ai-suite'));

  const botCatsPath = '/api/v1/bot/catalog/categories';
  const botCatsHidden = (
    (await (
      await fetch(`${baseUrl}${botCatsPath}`, {
        headers: signedBotHeaders('GET', botCatsPath, ''),
      })
    ).json()) as { data: Array<{ slug: string }> }
  ).data;
  assert.ok(!botCatsHidden.some((c) => c.slug === 'curated-ai-suite'), 'telegramVisible=false category must be hidden from Telegram Bot');

  // Enable Telegram visibility & bulk-assign claude-pro-1m
  const patchCatRes = await fetch(`${baseUrl}/api/v1/admin/categories/${createdCat._id}`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ telegramVisible: true }),
  });
  assert.equal(patchCatRes.status, 200);

  const claudeBefore = await Product.findOne({ slug: 'claude-pro-1m' });
  assert.ok(claudeBefore);
  // Restore Telegram visibility on claude-pro-1m (Test 14 had set visibleOnTelegram: false)
  await fetch(`${baseUrl}/api/v1/admin/products/${claudeBefore._id}`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ visibleOnTelegram: true, telegramVisible: true }),
  });

  const assignRes = await fetch(
    `${baseUrl}/api/v1/admin/categories/${createdCat._id}/assign-products`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ productIds: [String(claudeBefore._id)], mode: 'SET' }),
    },
  );
  assert.equal(assignRes.status, 200);
  const claudeAssigned = await Product.findById(claudeBefore._id);
  assert.equal(claudeAssigned?.categorySlug, 'curated-ai-suite');
  assert.equal(claudeAssigned?.manualOverrides?.category, true);

  // 4. Automatic Stock Visibility (Hide on 0 / Restore on restock) + Safe Sync Guard + Purchase Protection
  let stockMode: 'IN_STOCK' | 'ZERO_STOCK' | 'EMPTY_OUTAGE' | 'RESTOCKED' = 'IN_STOCK';
  let liveBalance = 120.0;
  let liveDetailCost = 15.0;
  let liveDetailInStock = true;
  let liveDetailCount = 6;

  ggSoma.setApiKeyForTest('gg_test_partner_v1_secret_0002');
  ggSoma.setFetchOverride((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ data: { balance: liveBalance, currency: 'USD' } }), {
        status: 200,
      });
    }
    if (u.endsWith('/health')) {
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    }
    if (u.includes('/catalog/providers')) {
      return new Response(
        JSON.stringify({ data: [{ id: 101, key: 'ai-suites', name: 'AI Suites' }] }),
        { status: 200 },
      );
    }
    if (u.includes('/catalog/products/501') || u.includes('/catalog/products/claude-pro-1m')) {
      return new Response(
        JSON.stringify({
          data: {
            id: 501,
            slug: 'claude-pro-1m',
            name: 'Claude Pro 1 Month',
            yourPrice: liveDetailCost,
            stock: { inStock: liveDetailInStock, count: liveDetailCount, maxQuantity: 5 },
          },
        }),
        { status: 200 },
      );
    }
    if (u.includes('/catalog/products')) {
      if (stockMode === 'EMPTY_OUTAGE') {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      const stockObj =
        stockMode === 'ZERO_STOCK'
          ? { inStock: false, count: 0, maxQuantity: 5 }
          : stockMode === 'RESTOCKED'
            ? { inStock: true, count: 4, maxQuantity: 4 }
            : { inStock: true, count: 6, maxQuantity: 5 };
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 501,
              slug: 'claude-pro-1m',
              productCode: 'CLD-1M',
              name: 'Claude Pro 1 Month',
              provider: { id: 101, key: 'ai-suites', name: 'AI Suites' },
              deliveryType: 'COUPON',
              catalogPrice: 22,
              yourPrice: 15,
              currency: 'USD',
              stock: stockObj,
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  }) as typeof fetch);

  try {
    // Pass A: Stock = 6 -> visible on Website & Telegram Bot, and retains admin category assignment
    stockMode = 'IN_STOCK';
    const syncA = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ stockOnly: true }),
    });
    assert.equal(syncA.status, 200);

    const prodA = await Product.findOne({ slug: 'claude-pro-1m' });
    assert.equal(prodA?.isAvailable, true);
    assert.equal(prodA?.stockStatus, 'IN_STOCK');
    assert.equal(prodA?.externalProductSlug, 'claude-pro-1m');
    assert.equal(prodA?.externalProductCode, 'CLD-1M');
    assert.ok(prodA?.supplierId && prodA.supplierId.length > 0, 'supplierId must be linked');
    assert.equal(prodA?.categorySlug, 'curated-ai-suite', 'Admin category override must survive sync');

    const webVisA = ((await (await fetch(`${baseUrl}/api/v1/catalog/products?search=claude`)).json()) as {
      data: { items: Array<{ slug: string }> };
    }).data;
    assert.ok(webVisA.items.some((p) => p.slug === 'claude-pro-1m'));

    // Pass B: Stock = 0 / inStock = false -> preserved in DB, automatically HIDDEN on Website & Telegram
    stockMode = 'ZERO_STOCK';
    const syncB = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ stockOnly: true }),
    });
    assert.equal(syncB.status, 200);

    const prodB = await Product.findOne({ slug: 'claude-pro-1m' });
    assert.ok(prodB, 'Out-of-stock product must NEVER be deleted');
    assert.equal(prodB.isAvailable, false);
    assert.equal(prodB.stockStatus, 'OUT_OF_STOCK');
    assert.equal(prodB.isActive, true, 'Admin isActive switch must remain preserved');
    assert.equal(prodB.websiteVisible, true, 'Admin websiteVisible switch must remain preserved');
    assert.equal(prodB.telegramVisible, true, 'Admin telegramVisible switch must remain preserved');

    const webVisB = ((await (await fetch(`${baseUrl}/api/v1/catalog/products?search=claude`)).json()) as {
      data: { items: Array<{ slug: string }> };
    }).data;
    assert.ok(!webVisB.items.some((p) => p.slug === 'claude-pro-1m'), 'Out-of-stock item must be hidden on Website');

    const botListUrl = '/api/v1/bot/catalog/list?search=claude';
    const botVisB = (
      (await (
        await fetch(`${baseUrl}${botListUrl}`, { headers: signedBotHeaders('GET', botListUrl, '') })
      ).json()) as { data: { items: Array<{ slug: string }> } }
    ).data;
    assert.ok(!botVisB.items.some((p) => p.slug === 'claude-pro-1m'), 'Out-of-stock item must be hidden on Telegram Bot');

    // Pass C: Stock returns (count = 4, inStock = true) -> automatically RESTORED on Website & Telegram
    stockMode = 'RESTOCKED';
    const syncC = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ stockOnly: true }),
    });
    assert.equal(syncC.status, 200);

    const prodC = await Product.findOne({ slug: 'claude-pro-1m' });
    assert.equal(prodC?.isAvailable, true);
    assert.equal(prodC?.stockStatus, 'LIMITED');
    assert.equal(prodC?.stockCount, 4);

    const webVisC = ((await (await fetch(`${baseUrl}/api/v1/catalog/products?search=claude`)).json()) as {
      data: { items: Array<{ slug: string }> };
    }).data;
    assert.ok(webVisC.items.some((p) => p.slug === 'claude-pro-1m'), 'Restocked product must restore on Website');

    const botVisC = (
      (await (
        await fetch(`${baseUrl}${botListUrl}`, { headers: signedBotHeaders('GET', botListUrl, '') })
      ).json()) as { data: { items: Array<{ slug: string }> } }
    ).data;
    assert.ok(botVisC.items.some((p) => p.slug === 'claude-pro-1m'), 'Restocked product must restore on Telegram Bot');

    // Pass D: Empty API outage response -> Safe Sync Guard preserves active catalog!
    stockMode = 'EMPTY_OUTAGE';
    const syncGuardRes = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ stockOnly: true }),
    });
    assert.equal(syncGuardRes.status, 200);
    const guardReport = ((await syncGuardRes.json()) as { data: { safeGuardTriggered?: boolean } }).data;
    assert.equal(guardReport.safeGuardTriggered, true);
    const prodAfterGuard = await Product.findOne({ slug: 'claude-pro-1m' });
    assert.equal(prodAfterGuard?.isAvailable, true, 'Safe Sync Guard must keep active products visible');

    // 5. Purchase Protection BEFORE order creation (INSUFFICIENT_BALANCE, SUPPLIER_PRICE_CHANGED, OUT_OF_STOCK, Idempotency & Duplicate guard)
    liveBalance = 2.0; // less than $15 cost
    const lowBalOrder = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ productIdOrSlug: 'claude-pro-1m', quantity: 1, paymentMethod: 'EVC_PLUS' }),
    });
    assert.equal(lowBalOrder.status, 422);
    const lowBalJson = (await lowBalOrder.json()) as { error: { code: string } };
    assert.equal(lowBalJson.error.code, 'INSUFFICIENT_BALANCE');

    liveBalance = 120.0;
    liveDetailCost = 49.0; // higher than $25.99 selling price
    const spikePriceOrder = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ productIdOrSlug: 'claude-pro-1m', quantity: 1, paymentMethod: 'EVC_PLUS' }),
    });
    assert.equal(spikePriceOrder.status, 422);
    assert.equal(((await spikePriceOrder.json()) as { error: { code: string } }).error.code, 'SUPPLIER_PRICE_CHANGED');

    liveDetailCost = 15.0;
    const idempKey = 'idemp_claude_order_test_001';
    const goodOrder1 = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: { ...authHeader('tok_alice'), 'X-Idempotency-Key': idempKey },
      body: JSON.stringify({ productIdOrSlug: 'claude-pro-1m', quantity: 1, paymentMethod: 'EVC_PLUS' }),
    });
    assert.equal(goodOrder1.status, 201);
    const ord1Code = ((await goodOrder1.json()) as { data: { orderCode: string } }).data.orderCode;

    // Exact same idempotency key returns identical orderCode cleanly (no duplicate created)
    const goodOrderRetry = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: { ...authHeader('tok_alice'), 'X-Idempotency-Key': idempKey },
      body: JSON.stringify({ productIdOrSlug: 'claude-pro-1m', quantity: 1, paymentMethod: 'EVC_PLUS' }),
    });
    assert.equal(goodOrderRetry.status, 201);
    assert.equal(
      ((await goodOrderRetry.json()) as { data: { orderCode: string } }).data.orderCode,
      ord1Code,
    );

    // Rapid duplicate without idempotency key within 10s returns 409 DUPLICATE_ORDER
    const rapidDup = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ productIdOrSlug: 'claude-pro-1m', quantity: 1, paymentMethod: 'EVC_PLUS' }),
    });
    assert.equal(rapidDup.status, 409);
    assert.equal(((await rapidDup.json()) as { error: { code: string } }).error.code, 'DUPLICATE_ORDER');

    // Live supplier OUT_OF_STOCK during pre-order check rejects with OUT_OF_STOCK and auto-hides item
    liveDetailInStock = false;
    liveDetailCount = 0;
    const oosOrder = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ productIdOrSlug: 'claude-pro-1m', quantity: 1, paymentMethod: 'EVC_PLUS' }),
    });
    assert.equal(oosOrder.status, 422);
    assert.equal(((await oosOrder.json()) as { error: { code: string } }).error.code, 'OUT_OF_STOCK');

    // 6. Admin Stock Sync, Wallets & Supplier API Logs endpoints return live telemetry
    const [stockSyncRes, walletsRes, apiLogsRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/admin/stock-sync`, { headers: authHeader('tok_admin') }),
      fetch(`${baseUrl}/api/v1/admin/suppliers/wallets`, { headers: authHeader('tok_admin') }),
      fetch(`${baseUrl}/api/v1/admin/suppliers/api-logs`, { headers: authHeader('tok_admin') }),
    ]);
    assert.equal(stockSyncRes.status, 200);
    assert.equal(walletsRes.status, 200);
    assert.equal(apiLogsRes.status, 200);
    const loggedCallsCount = await SupplierApiLog.countDocuments({});
    assert.ok(loggedCallsCount >= 3, 'Supplier API HTTP calls must be logged into SupplierApiLog');
  } finally {
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('17. Request ID Tracing, Unverified Payment Attempt Protection & Legacy object-object Category Repair Migration', async () => {
  // 1. X-Request-Id echoed on both success and structured error envelopes
  const customReqId = 'tg_trace_verify_001';
  const okRes = await fetch(`${baseUrl}/health`, {
    headers: { 'X-Request-Id': customReqId },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('x-request-id'), customReqId);

  const missingRes = await fetch(`${baseUrl}/api/v1/catalog/products/does-not-exist-9999`, {
    headers: { 'X-Request-Id': 'tg_trace_404_002' },
  });
  assert.equal(missingRes.status, 404);
  assert.equal(missingRes.headers.get('x-request-id'), 'tg_trace_404_002');
  const missingJson = (await missingRes.json()) as {
    success: false;
    error: { code: string; requestId?: string };
  };
  assert.equal(missingJson.error.requestId, 'tg_trace_404_002');

  // 2. Payment Protection: never mark unverified payment failed/completed, verify with provider before allowing another attempt
  await Product.create({
    name: 'Payment Guard Manual Item',
    slug: 'payment-guard-manual-item',
    shortDescription: 'Instant code',
    description: 'Manual voucher for payment protection tests',
    price: 1500,
    currency: 'USD',
    source: 'MANUAL',
    deliveryType: 'COUPON',
    availability: 'IN_STOCK',
    stockStatus: 'IN_STOCK',
    isAvailable: true,
    isActive: true,
    isPublished: true,
    websiteVisible: true,
    telegramVisible: true,
    manualStock: ['GUARD-CODE-001', 'GUARD-CODE-002'],
  });

  let sifaloVerifyBehavior: 'UNAVAILABLE' | 'PAID' = 'UNAVAILABLE';
  let sifaloVerifyCalls = 0;

  sifaloClient.setFetchOverride(async (input) => {
    const url = String(input);
    if (url.endsWith('/gateway/')) {
      return new Response(
        JSON.stringify({ code: 603, sid: 'SID_UNVERIFIED_GUARD_1', response: 'Waiting PIN' }),
        { status: 200 },
      );
    }
    if (url.endsWith('/gateway/verify.php')) {
      sifaloVerifyCalls += 1;
      if (sifaloVerifyBehavior === 'UNAVAILABLE') {
        throw new TypeError('connect ETIMEDOUT sifalo');
      }
      return new Response(
        JSON.stringify({
          sid: 'SID_UNVERIFIED_GUARD_1',
          amount: '15.00',
          currency: 'USD',
          payment_type: 'WAAFI',
          status: 'success',
          code: 601,
          response: 'Transaction confirmed!',
        }),
        { status: 200 },
      );
    }
    throw new Error(`Unexpected Sifalo URL: ${url}`);
  });

  try {
    const ordRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: { ...authHeader('tok_alice'), 'X-Idempotency-Key': 'idemp_pay_guard_1' },
      body: JSON.stringify({
        productIdOrSlug: 'payment-guard-manual-item',
        quantity: 1,
        paymentMethod: 'SIFALO_PAY',
      }),
    });
    assert.equal(ordRes.status, 201);
    const ord = ((await ordRes.json()) as { data: { orderCode: string } }).data;

    // Initiate direct Sifalo wallet charge -> returns PROCESSING with sid
    const initRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        orderCode: ord.orderCode,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '252615123456',
      }),
    });
    assert.equal(initRes.status, 200);
    const initData = (
      (await initRes.json()) as { data: { payment: { paymentCode: string; status: string } } }
    ).data;
    assert.equal(initData.payment.status, 'PROCESSING');

    // A. Provider timeout during verify MUST NOT mark payment FAILED or COMPLETED
    const verifyFailRes = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord.orderCode }),
    });
    assert.equal(verifyFailRes.status, 503);
    const afterTimeoutPay = await Payment.findOne({ paymentCode: initData.payment.paymentCode });
    assert.equal(afterTimeoutPay?.status, 'PROCESSING', 'Unverified payment must remain PROCESSING');

    // B. Attempting another payment method while previous attempt is unverified MUST be blocked (503 PAYMENT_STATUS_UNVERIFIED)
    const switchAttempt = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord.orderCode, method: 'EVC_PLUS' }),
    });
    assert.equal(switchAttempt.status, 503);
    const switchErr = (await switchAttempt.json()) as { error: { code: string; requestId?: string } };
    assert.equal(switchErr.error.code, 'PAYMENT_STATUS_UNVERIFIED');
    assert.ok(switchErr.error.requestId);
    const payCountAfterBlock = await Payment.countDocuments({ orderCode: ord.orderCode });
    assert.equal(payCountAfterBlock, 1, 'Must never create a second payment while first is unverified');

    // C. Cancelling an unverified payment with a providerSid while provider is unreachable MUST be blocked
    const cancelUnverified = await fetch(`${baseUrl}/api/v1/customer/payments/cancel`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord.orderCode, reason: 'Try cancel during outage' }),
    });
    assert.equal(cancelUnverified.status, 503);
    assert.equal(
      ((await cancelUnverified.json()) as { error: { code: string } }).error.code,
      'PAYMENT_STATUS_UNVERIFIED',
    );
    const stillProcessing = await Payment.findOne({ paymentCode: initData.payment.paymentCode });
    assert.equal(stillProcessing?.status, 'PROCESSING');

    // D. Once provider recovers and reports PAID (601), attempting another payment verifies with provider FIRST
    //    and returns GATEWAY_COMPLETED without creating a duplicate payment!
    sifaloVerifyBehavior = 'PAID';
    const retryAfterPaid = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord.orderCode, method: 'EVC_PLUS' }),
    });
    assert.equal(retryAfterPaid.status, 200);
    const retryData = (
      (await retryAfterPaid.json()) as {
        data: { payment: { status: string }; instructions: { mode: string } };
      }
    ).data;
    assert.equal(retryData.payment.status, 'COMPLETED');
    assert.equal(retryData.instructions.mode, 'GATEWAY_COMPLETED');
    assert.equal(await Payment.countDocuments({ orderCode: ord.orderCode }), 1);
    assert.ok(sifaloVerifyCalls >= 4);
  } finally {
    sifaloClient.setFetchOverride(undefined);
  }

  // 3. Migration 003 repairs legacy 'object-object' categorySlug on products and cleans up stray category
  await Category.create({
    name: 'Legacy Corrupt Category',
    slug: 'object-object',
    isActive: true,
    isPublished: true,
  });
  await Category.findOneAndUpdate(
    { slug: 'repaired-provider-cat' },
    {
      $set: {
        name: 'Repaired Provider Cat',
        slug: 'repaired-provider-cat',
        isActive: true,
        isPublished: true,
        websiteVisible: true,
        telegramVisible: true,
        externalKey: 'repaired-provider-cat',
        isProviderCategory: true,
      },
    },
    { upsert: true },
  );
  const brokenProd = await Product.create({
    name: 'Broken Category Product',
    slug: 'broken-cat-prod-003',
    categorySlug: 'object-object',
    providerKey: 'repaired-provider-cat',
    providerName: 'Repaired Provider Cat',
    price: 500,
    source: 'SUPPLIER',
    deliveryType: 'COUPON',
    isActive: true,
    isPublished: true,
    isAvailable: true,
    availability: 'IN_STOCK',
    stockStatus: 'IN_STOCK',
  });

  const { MIGRATIONS } = await import('../migrations/runMigrations.js');
  const m003 = MIGRATIONS.find((m) => m.name === '003_repair_legacy_object_object_categories');
  assert.ok(m003, 'Migration 003 must exist');
  const mRes = await m003.run();
  assert.ok(Number(mRes.productsRepaired) >= 1);

  const repairedProd = await Product.findById(brokenProd._id);
  assert.equal(repairedProd?.categorySlug, 'repaired-provider-cat');
  const strayCat = await Category.findOne({ slug: 'object-object' });
  assert.equal(strayCat, null, 'Stray object-object category must be cleaned up');
});

test('18. Independent Telegram Shopping without Website Login: Auto-Provisioning, Sifalo Pay Checkout, Private READY_ACCOUNT Delivery, Admin Search & Optional Account Merge', async () => {
  // Create a READY_ACCOUNT manual product via Admin API (encrypted at rest)
  const createProdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({
      name: 'Telegram Direct Pro Seat',
      slug: 'tg-direct-pro-seat',
      shortDescription: 'Instant private login seat',
      description: 'Delivered privately in Telegram after verified payment.',
      price: 1800,
      currency: 'USD',
      deliveryType: 'READY_ACCOUNT',
      deliveryInstructions: 'Sign in privately and change password if permitted.',
      source: 'MANUAL',
      isPublished: true,
      manualStockItems: [
        { email: 'seat@farah.example', password: 'SecretVaultPassword#99' },
        { email: 'seat2@farah.example', password: 'SecretVaultPassword#100' },
      ],
    }),
  });
  assert.equal(createProdRes.status, 201);

  const tgId = '8844221100';
  const makeTgHeaders = (
    method: string,
    path: string,
    rawBody: string,
    opts?: { username?: string; firstName?: string; chatType?: string; idemp?: string },
  ) => ({
    ...signedBotHeaders(method, path, rawBody, tgId, opts?.chatType ?? 'private'),
    'X-SSoma-Telegram-Chat-Id': tgId,
    ...(opts?.username ? { 'X-SSoma-Telegram-Username': opts.username } : {}),
    ...(opts?.firstName ? { 'X-SSoma-Telegram-First-Name': encodeURIComponent(opts.firstName) } : {}),
    ...(opts?.idemp ? { 'X-Idempotency-Key': opts.idemp } : {}),
  });

  // 1. Brand-new Telegram user runs /start (access-check) with ZERO website account
  const startBody = JSON.stringify({
    tgUserId: tgId,
    chatId: tgId,
    username: 'farah_tg',
    firstName: 'Farah',
    command: 'start',
    isStart: true,
  });
  const startRes = await fetch(`${baseUrl}/api/v1/bot/customer/access-check`, {
    method: 'POST',
    headers: makeTgHeaders('POST', '/api/v1/bot/customer/access-check', startBody, {
      username: 'farah_tg',
      firstName: 'Farah',
    }),
    body: startBody,
  });
  assert.equal(startRes.status, 200);

  // 2. /customer/me succeeds immediately WITHOUT website linking!
  const meRes = await fetch(`${baseUrl}/api/v1/bot/customer/me`, {
    headers: makeTgHeaders('GET', '/api/v1/bot/customer/me', '', {
      username: 'farah_tg',
      firstName: 'Farah',
    }),
  });
  assert.equal(meRes.status, 200);
  const meData = (
    (await meRes.json()) as {
      data: {
        clerkUserId: string;
        tgUserId: string;
        tgUsername: string;
        authSource: string;
        websiteLinked: boolean;
        registeredAt: string;
      };
    }
  ).data;
  assert.equal(meData.clerkUserId, `tg:${tgId}`);
  assert.equal(meData.tgUserId, tgId);
  assert.equal(meData.tgUsername, 'farah_tg');
  assert.equal(meData.authSource, 'TELEGRAM');
  assert.equal(meData.websiteLinked, false);
  assert.ok(meData.registeredAt);

  // 3. Standalone Telegram customer creates order + initiates Sifalo Pay hosted checkout directly in Telegram
  let sifaloPaid = false;
  sifaloClient.setFetchOverride(async (input) => {
    const url = String(input);
    if (url.endsWith('/gateway/')) {
      return new Response(
        JSON.stringify({ key: 'TG_KEY_999', token: 'TG_TOK_999' }),
        { status: 200 },
      );
    }
    if (url.endsWith('/gateway/verify.php')) {
      return new Response(
        JSON.stringify(
          sifaloPaid
            ? {
                sid: 'SID_TG_DIRECT_777',
                amount: '18.00',
                currency: 'USD',
                payment_type: 'WAAFI',
                status: 'success',
                code: 601,
                response: 'Paid via Sifalo!',
              }
            : {
                sid: 'SID_TG_DIRECT_777',
                status: 'pending',
                code: 603,
                response: 'Awaiting payment',
              },
        ),
        { status: 200 },
      );
    }
    throw new Error(`Unexpected Sifalo URL: ${url}`);
  });

  try {
    const ordBody = JSON.stringify({
      productIdOrSlug: 'tg-direct-pro-seat',
      quantity: 1,
      paymentMethod: 'SIFALO_PAY',
    });
    const ordRes1 = await fetch(`${baseUrl}/api/v1/bot/customer/orders`, {
      method: 'POST',
      headers: makeTgHeaders('POST', '/api/v1/bot/customer/orders', ordBody, {
        username: 'farah_tg',
        firstName: 'Farah',
        idemp: 'tg_direct_idemp_001',
      }),
      body: ordBody,
    });
    assert.equal(ordRes1.status, 201);
    const ord = ((await ordRes1.json()) as { data: { orderCode: string } }).data;

    // Retrying with same X-Idempotency-Key returns identical orderCode (no duplicate order)
    const ordResRetry = await fetch(`${baseUrl}/api/v1/bot/customer/orders`, {
      method: 'POST',
      headers: makeTgHeaders('POST', '/api/v1/bot/customer/orders', ordBody, {
        username: 'farah_tg',
        firstName: 'Farah',
        idemp: 'tg_direct_idemp_001',
      }),
      body: ordBody,
    });
    assert.equal(ordResRetry.status, 201);
    assert.equal(((await ordResRetry.json()) as { data: { orderCode: string } }).data.orderCode, ord.orderCode);

    // Initiate Sifalo Pay hosted checkout directly from Telegram bot
    const initBody = JSON.stringify({
      orderCode: ord.orderCode,
      method: 'SIFALO_PAY',
      sifaloGateway: 'checkout',
    });
    const initRes = await fetch(`${baseUrl}/api/v1/bot/customer/payments/initiate`, {
      method: 'POST',
      headers: makeTgHeaders('POST', '/api/v1/bot/customer/payments/initiate', initBody, {
        username: 'farah_tg',
      }),
      body: initBody,
    });
    assert.equal(initRes.status, 200);
    const initJson = (
      (await initRes.json()) as { data: { instructions: { checkoutUrl?: string } } }
    ).data;
    assert.ok(initJson.instructions.checkoutUrl?.startsWith('https://pay.sifalo.net/checkout/?'));

    // 4. Delivery MUST be rejected BEFORE payment verification
    const earlyDelivPath = `/api/v1/bot/customer/orders/${ord.orderCode}/delivery`;
    const earlyDeliv = await fetch(`${baseUrl}${earlyDelivPath}`, {
      headers: makeTgHeaders('GET', earlyDelivPath, ''),
    });
    assert.equal(earlyDeliv.status, 422);

    // 5. Server-side Sifalo verification completes payment & fulfills order
    sifaloPaid = true;
    const claimBody = JSON.stringify({ orderCode: ord.orderCode });
    const claimRes = await fetch(`${baseUrl}/api/v1/bot/customer/payments/claim`, {
      method: 'POST',
      headers: makeTgHeaders('POST', '/api/v1/bot/customer/payments/claim', claimBody),
      body: claimBody,
    });
    assert.equal(claimRes.status, 200);
    const claimJson = ((await claimRes.json()) as { data: { autoVerified: boolean; status: string } }).data;
    assert.equal(claimJson.autoVerified, true);
    assert.equal(claimJson.status, 'COMPLETED');

    // 6. Group chat delivery MUST be blocked (403); Private chat delivery succeeds with decrypted READY_ACCOUNT
    const groupDeliv = await fetch(`${baseUrl}${earlyDelivPath}`, {
      headers: makeTgHeaders('GET', earlyDelivPath, '', { chatType: 'supergroup' }),
    });
    assert.equal(groupDeliv.status, 403);

    const privDeliv = await fetch(`${baseUrl}${earlyDelivPath}`, {
      headers: makeTgHeaders('GET', earlyDelivPath, '', { chatType: 'private' }),
    });
    assert.equal(privDeliv.status, 200);
    const privJson = (
      (await privDeliv.json()) as { data: { deliveryType: string; delivery: { items: { email: string; password: string } } } }
    ).data;
    assert.equal(privJson.deliveryType, 'READY_ACCOUNT');
    assert.equal(privJson.delivery.items.email, 'seat@farah.example');
    assert.equal(privJson.delivery.items.password, 'SecretVaultPassword#99');

    // 7. Changing Telegram @username preserves the exact same account (numeric tgUserId is stable identity!)
    const renamedMeRes = await fetch(`${baseUrl}/api/v1/bot/customer/me`, {
      headers: makeTgHeaders('GET', '/api/v1/bot/customer/me', '', {
        username: 'farah_renamed',
        firstName: 'Farah',
      }),
    });
    assert.equal(renamedMeRes.status, 200);
    const renamedMe = ((await renamedMeRes.json()) as { data: { clerkUserId: string; tgUsername: string; orderCount: number } }).data;
    assert.equal(renamedMe.clerkUserId, `tg:${tgId}`);
    assert.equal(renamedMe.tgUsername, 'farah_renamed');
    assert.equal(renamedMe.orderCount, 1);

    // 8. Admin Dashboard can search customers & orders by Telegram ID or @username!
    const admCustById = await fetch(`${baseUrl}/api/v1/admin/customers?search=${tgId}`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(admCustById.status, 200);
    const custItemsById = ((await admCustById.json()) as { data: { items: Array<{ telegramId: string; authSource: string; purchaseCount: number }> } }).data.items;
    assert.equal(custItemsById.length, 1);
    assert.equal(custItemsById[0]!.telegramId, tgId);
    assert.equal(custItemsById[0]!.authSource, 'TELEGRAM');
    assert.equal(custItemsById[0]!.purchaseCount, 1);

    const admCustByHandle = await fetch(`${baseUrl}/api/v1/admin/customers?search=%40farah_renamed`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(admCustByHandle.status, 200);
    assert.equal(
      ((await admCustByHandle.json()) as { data: { items: Array<{ telegramId: string }> } }).data.items[0]?.telegramId,
      tgId,
    );

    const admOrdByTg = await fetch(`${baseUrl}/api/v1/admin/orders?search=${tgId}`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(admOrdByTg.status, 200);
    const ordItemsByTg = ((await admOrdByTg.json()) as { data: { items: Array<{ orderCode: string; channel: string; telegramUserId: string }> } }).data.items;
    assert.ok(ordItemsByTg.some((o) => o.orderCode === ord.orderCode && o.channel === 'telegram' && o.telegramUserId === tgId));

    // 9. Standalone Telegram user CANNOT access Admin Bot & CANNOT be promoted to ADMIN without website Clerk account
    const adminBotDeny = await fetch(`${baseUrl}/api/v1/bot/admin/overview`, {
      headers: makeTgHeaders('GET', '/api/v1/bot/admin/overview', ''),
    });
    assert.equal(adminBotDeny.status, 403);

    const promoteDeny = await fetch(`${baseUrl}/api/v1/admin/customers/${encodeURIComponent(`tg:${tgId}`)}/role`, {
      method: 'PATCH',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ role: 'ADMIN' }),
    });
    assert.equal(promoteDeny.status, 422);

    // 10. Optional Website Account Linking later seamlessly merges standalone Telegram orders into Clerk account!
    const tokenIssueRes = await fetch(`${baseUrl}/api/v1/customer/telegram/link-token`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({}),
    });
    assert.equal(tokenIssueRes.status, 201);
    const linkToken = ((await tokenIssueRes.json()) as { data: { token: string } }).data.token;

    const linkBody = JSON.stringify({
      token: linkToken,
      tgUserId: tgId,
      tgUsername: 'farah_renamed',
      tgFirstName: 'Farah',
    });
    const linkRes = await fetch(`${baseUrl}/api/v1/bot/customer/link`, {
      method: 'POST',
      headers: makeTgHeaders('POST', '/api/v1/bot/customer/link', linkBody),
      body: linkBody,
    });
    assert.equal(linkRes.status, 200);

    // Prior Telegram order now appears on Farah's website dashboard AND Telegram /orders with ZERO duplicate customer records!
    const webOrdersRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      headers: authHeader('tok_farah'),
    });
    assert.equal(webOrdersRes.status, 200);
    const webOrders = ((await webOrdersRes.json()) as { data: { items: Array<{ orderCode: string }> } }).data.items;
    assert.ok(webOrders.some((o) => o.orderCode === ord.orderCode), 'Prior Telegram order must migrate cleanly to linked website account');

    const oldPlaceholder = await User.findOne({ clerkUserId: `tg:${tgId}` });
    assert.equal(oldPlaceholder, null, 'Placeholder standalone Telegram user must be merged cleanly without duplicates');
  } finally {
    sifaloClient.setFetchOverride(undefined);
  }
});

test('19. GGSoma Image Sync: Relative URLs, Multi-Image Galleries, Emoji Sticker Caching & Manual Upload Protection', async () => {
  const {
    batchResolveGgSomaEmojiImages,
    extractExplicitSupplierImages,
  } = await import('../services/supplierMediaService.js');
  const {
    extractSupplierImageUrl,
    extractSupplierImages,
  } = await import('../services/ggSomaService.js');

  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );

  // 1. Relative image paths + snake_case `image_url` + object `images[]` resolve cleanly against GGSoma baseUrl
  const relExtraction = extractExplicitSupplierImages(
    {
      id: 901,
      name: 'Rel Media Test',
      image_url: '/media/rel-primary.png',
      images: [
        '/media/rel-primary.png',
        { url: 'assets/gallery-2.webp' },
        { src: 'https://cdn.ggsoma.store/gallery-3.jpg' },
        'javascript:alert(1)',
      ],
    },
    'https://ggsoma.store/api/partner/v1',
  );
  assert.equal(relExtraction.primaryUrl, 'https://ggsoma.store/media/rel-primary.png');
  assert.deepEqual(relExtraction.images, [
    'https://ggsoma.store/media/rel-primary.png',
    'https://ggsoma.store/assets/gallery-2.webp',
    'https://cdn.ggsoma.store/gallery-3.jpg',
  ]);

  assert.equal(
    extractSupplierImageUrl({
      name: 'HighRes over Thumbnail',
      thumbnail: 'https://ggsoma.store/thumb-low.webp',
      originalImage: 'https://ggsoma.store/hd-original.png',
    }),
    'https://ggsoma.store/hd-original.png',
  );
  assert.equal(
    extractSupplierImageUrl({
      name: 'Gallery over Thumbnail',
      thumbnail: 'https://ggsoma.store/thumb-low.webp',
      images: [{ url: 'https://ggsoma.store/full-card.png', thumbnail: 'https://ggsoma.store/thumb-100.webp' }],
    }),
    'https://ggsoma.store/full-card.png',
  );
  assert.equal(
    extractSupplierImageUrl({ name: 'Relative', thumbnailUrl: '/thumb/abc.png' }),
    'https://ggsoma.store/thumb/abc.png',
  );
  assert.equal(
    extractSupplierImages({
      name: 'Multi',
      images: ['https://cdn.example.com/a.png', '/b.webp'],
    }).length,
    2,
  );

  // 2. Telegram customTelegramId sticker resolution caches verified local image without exposing bot token
  const emojiMap = await batchResolveGgSomaEmojiImages(
    [{ externalProductId: '8801', emojiId: '998877665544' }],
    {
      baseUrl: 'https://ggsoma.store/api/partner/v1',
      botToken: 'test_bot_token_never_exposed',
      fetchImpl: (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('/getCustomEmojiStickers')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: [
                {
                  custom_emoji_id: '998877665544',
                  is_animated: false,
                  is_video: false,
                  file_id: 'sticker_file_99',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/getFile')) {
          return new Response(
            JSON.stringify({ ok: true, result: { file_path: 'stickers/brand_99.png' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/file/bottest_bot_token_never_exposed/stickers/brand_99.png')) {
          return new Response(png1x1, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return new Response('Not found', { status: 404 });
      }) as typeof fetch,
    },
  );
  const cachedEmojiUrl = emojiMap.get('998877665544') ?? '';
  assert.ok(cachedEmojiUrl.startsWith('/uploads/products/ggsoma-emoji-998877665544.'));
  assert.ok(!cachedEmojiUrl.includes('test_bot_token_never_exposed'));

  // 3. Full sync test: initial relative + multi-image import, update when supplier image changes, and manual override preservation
  let syncImagePhase = 1;
  ggSoma.setApiKeyForTest('gg_test_img_secret_001');
  ggSoma.setFetchOverride((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/catalog/providers')) {
      return new Response(
        JSON.stringify({
          providers: [{ id: 77, key: 'media-test', name: 'MediaBrand' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/catalog/products')) {
      return new Response(
        JSON.stringify({
          products: [
            {
              id: 7701,
              slug: 'media-sync-pass',
              name: 'Media Sync Pass 1M',
              provider: { id: 77, key: 'media-test', name: 'MediaBrand' },
              deliveryType: 'LINK',
              yourPrice: '4.00',
              image_url:
                syncImagePhase === 1
                  ? '/images/pass-v1.png'
                  : 'https://cdn.ggsoma.store/pass-v2.png',
              images:
                syncImagePhase === 1
                  ? ['/images/pass-v1.png', 'https://cdn.ggsoma.store/pass-extra.webp']
                  : ['https://cdn.ggsoma.store/pass-v2.png'],
              stock: { inStock: true, count: 10, maxQuantity: 5 },
            },
            {
              id: 7702,
              slug: 'media-manual-keep',
              name: 'Media Manual Lock 1M',
              provider: { id: 77, key: 'media-test', name: 'MediaBrand' },
              deliveryType: 'LINK',
              yourPrice: '5.00',
              imageUrl: 'https://cdn.ggsoma.store/manual-supplier-orig.png',
              stock: { inStock: true, count: 10, maxQuantity: 5 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch);

  try {
    const sync1 = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ publishNewProducts: true, fetchDetails: false }),
    });
    assert.equal(sync1.status, 200);

    const p1 = await Product.findOne({ slug: 'media-sync-pass' });
    assert.equal(p1?.image, 'https://ggsoma.store/images/pass-v1.png');
    assert.equal(p1?.imageSource, 'SUPPLIER');
    assert.deepEqual(p1?.images, [
      'https://ggsoma.store/images/pass-v1.png',
      'https://cdn.ggsoma.store/pass-extra.webp',
    ]);

    // Upload a manual image override on product 7702 via Admin PATCH
    const p2 = await Product.findOne({ slug: 'media-manual-keep' });
    assert.ok(p2);
    const patchManual = await fetch(`${baseUrl}/api/v1/admin/products/${p2._id}`, {
      method: 'PATCH',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        localImage: '/uploads/products/prod-manual-custom.png',
        image: '/uploads/products/prod-manual-custom.png',
      }),
    });
    assert.equal(patchManual.status, 200);
    const patchedDto = ((await patchManual.json()) as { data: { imageSource: string } }).data;
    assert.equal(patchedDto.imageSource, 'MANUAL');

    // Second sync updates 7701 image automatically while preserving 7702 manual upload!
    syncImagePhase = 2;
    const sync2 = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ publishNewProducts: true, fetchDetails: false }),
    });
    assert.equal(sync2.status, 200);

    const p1After = await Product.findOne({ slug: 'media-sync-pass' });
    assert.equal(p1After?.image, 'https://cdn.ggsoma.store/pass-v2.png');
    assert.equal(p1After?.imageSource, 'SUPPLIER');

    const p2After = await Product.findOne({ slug: 'media-manual-keep' });
    assert.equal(p2After?.image, '/uploads/products/prod-manual-custom.png');
    assert.equal(p2After?.localImage, '/uploads/products/prod-manual-custom.png');
    assert.equal(p2After?.imageSource, 'MANUAL');

    // Public API exposes multi-images & imageSource without any supplier credentials
    const pubDetailRes = await fetch(`${baseUrl}/api/v1/catalog/products/media-sync-pass`);
    assert.equal(pubDetailRes.status, 200);
    const pubDetail = ((await pubDetailRes.json()) as {
      data: { image: string; images: string[]; imageSource: string };
    }).data;
    assert.equal(pubDetail.image, 'https://cdn.ggsoma.store/pass-v2.png');
    assert.equal(pubDetail.imageSource, 'SUPPLIER');
    assert.deepEqual(pubDetail.images, ['https://cdn.ggsoma.store/pass-v2.png']);

    // Ensure high-res explicit image is never downgraded to thumbnail during subsequent sync
    syncImagePhase = 3;
    ggSoma.setFetchOverride((async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('/catalog/providers')) {
        return new Response(
          JSON.stringify({ providers: [{ id: 77, key: 'media-test', name: 'MediaBrand' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes('/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                id: 7701,
                slug: 'media-sync-pass',
                name: 'Media Sync Pass 1M',
                provider: { id: 77, key: 'media-test', name: 'MediaBrand' },
                deliveryType: 'LINK',
                yourPrice: '4.00',
                thumbnail: 'https://cdn.ggsoma.store/pass-thumb-tiny.webp',
                stock: { inStock: true, count: 10, maxQuantity: 5 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch);

    const sync3 = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ publishNewProducts: true, fetchDetails: false }),
    });
    assert.equal(sync3.status, 200);
    const p1Preserved = await Product.findOne({ slug: 'media-sync-pass' });
    assert.equal(p1Preserved?.image, 'https://cdn.ggsoma.store/pass-v2.png');
  } finally {
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('20. Separate Account Categories (Customers, Users, Admins, Super Admins) & RBAC Privilege Protections', async () => {
  // Ensure Bob exists cleanly and starts as CUSTOMER
  await fetch(`${baseUrl}/api/v1/customer/me`, { headers: authHeader('tok_bob') });

  // Super Admin assigns Bob the regular USER role (separating USER vs CUSTOMER)
  const assignUserRes = await fetch(`${baseUrl}/api/v1/admin/accounts/user_bob_2/role`, {
    method: 'PATCH',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({ role: 'USER' }),
  });
  assert.equal(assignUserRes.status, 200);
  const assignUserJson = (await assignUserRes.json()) as { data: { role: string } };
  assert.equal(assignUserJson.data.role, 'USER');

  // Verify non-privileged USER cannot access admin accounts management (403 + audit)
  const userDeniedRes = await fetch(`${baseUrl}/api/v1/admin/accounts`, {
    headers: authHeader('tok_bob'),
  });
  assert.equal(userDeniedRes.status, 403);

  // Verify each category returns only matching role records with zero duplicates across tabs
  const categoriesToVerify: Array<{
    cat: 'CUSTOMER' | 'USER' | 'ADMIN' | 'SUPER_ADMIN';
    expectedClerkId: string;
  }> = [
    { cat: 'CUSTOMER', expectedClerkId: 'user_alice_1' },
    { cat: 'USER', expectedClerkId: 'user_bob_2' },
    { cat: 'ADMIN', expectedClerkId: 'user_admin_1' },
    { cat: 'SUPER_ADMIN', expectedClerkId: 'user_superadmin_1' },
  ];

  const seenAcrossTabs = new Set<string>();
  let latestCounts: {
    all: number;
    customers: number;
    users: number;
    admins: number;
    superAdmins: number;
  } | null = null;

  for (const check of categoriesToVerify) {
    const res = await fetch(`${baseUrl}/api/v1/admin/accounts?category=${check.cat}&limit=100`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      data: {
        items: Array<{ clerkUserId: string; role: string; accountCategory: string }>;
        counts: {
          all: number;
          customers: number;
          users: number;
          admins: number;
          superAdmins: number;
        };
      };
    };
    latestCounts = json.data.counts;
    assert.ok(
      json.data.items.some((i) => i.clerkUserId === check.expectedClerkId),
      `Expected ${check.expectedClerkId} inside ${check.cat} category`,
    );
    for (const item of json.data.items) {
      assert.equal(item.role, check.cat);
      assert.equal(item.accountCategory, check.cat);
      assert.equal(
        seenAcrossTabs.has(item.clerkUserId),
        false,
        `Duplicate account ${item.clerkUserId} across categories`,
      );
      seenAcrossTabs.add(item.clerkUserId);
    }
  }

  assert.ok(latestCounts);
  assert.equal(
    latestCounts.customers + latestCounts.users + latestCounts.admins + latestCounts.superAdmins,
    latestCounts.all,
  );

  // Security 1: ADMIN cannot promote themselves or anyone else to SUPER_ADMIN
  const adminSelfEscalate = await fetch(`${baseUrl}/api/v1/admin/accounts/user_admin_1/role`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ role: 'SUPER_ADMIN' }),
  });
  assert.equal(adminSelfEscalate.status, 403);

  // Security 2: SUPER_ADMIN cannot modify their own privileges (even status/role self-change rejected)
  const superSelfModify = await fetch(
    `${baseUrl}/api/v1/admin/accounts/user_superadmin_1/role`,
    {
      method: 'PATCH',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ role: 'ADMIN' }),
    },
  );
  assert.equal(superSelfModify.status, 403);
  const superSelfStatus = await fetch(
    `${baseUrl}/api/v1/admin/accounts/user_superadmin_1/status`,
    {
      method: 'PATCH',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ isActive: false }),
    },
  );
  assert.equal(superSelfStatus.status, 403);

  // Security 3: ADMIN cannot suspend SUPER_ADMIN or ADMIN accounts
  const adminTouchSuper = await fetch(
    `${baseUrl}/api/v1/admin/accounts/user_superadmin_1/status`,
    {
      method: 'PATCH',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ isActive: false }),
    },
  );
  assert.equal(adminTouchSuper.status, 403);

  const adminSelfSuspend = await fetch(`${baseUrl}/api/v1/admin/accounts/user_admin_1/status`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(adminSelfSuspend.status, 403);

  // Allowed action: ADMIN CAN suspend and reactivate a non-privileged USER account (Bob)
  const suspendBob = await fetch(`${baseUrl}/api/v1/admin/accounts/user_bob_2/status`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(suspendBob.status, 200);
  const reactivateBob = await fetch(`${baseUrl}/api/v1/admin/accounts/user_bob_2/status`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ isActive: true }),
  });
  assert.equal(reactivateBob.status, 200);

  // Security audit trail recorded self-privilege & privileged modification attempts
  const selfBlockLog = await AuditLog.findOne({
    action: 'security.self_privilege_modification_blocked',
    entityId: 'user_superadmin_1',
  });
  assert.ok(selfBlockLog, 'Blocked self privilege modification must be audited');

  // Restore Bob to CUSTOMER cleanly
  const restoreBob = await fetch(`${baseUrl}/api/v1/admin/accounts/user_bob_2/role`, {
    method: 'PATCH',
    headers: authHeader('tok_superadmin'),
    body: JSON.stringify({ role: 'CUSTOMER' }),
  });
  assert.equal(restoreBob.status, 200);
});

test('21. GGSoma createOrder validates integer productId, converts numeric strings, and preserves supplier ID across sync', async () => {
  const { parsePositiveIntegerSupplierId } = await import('../integrations/gg-soma/client.js');

  // 1. Strict positive integer parser validation
  assert.equal(parsePositiveIntegerSupplierId(220), 220);
  assert.equal(parsePositiveIntegerSupplierId('220'), 220);
  assert.equal(parsePositiveIntegerSupplierId(' 220 '), 220);
  assert.equal(parsePositiveIntegerSupplierId(null), null);
  assert.equal(parsePositiveIntegerSupplierId(undefined), null);
  assert.equal(parsePositiveIntegerSupplierId(''), null);
  assert.equal(parsePositiveIntegerSupplierId('   '), null);
  assert.equal(parsePositiveIntegerSupplierId(NaN), null);
  assert.equal(parsePositiveIntegerSupplierId(12.5), null);
  assert.equal(parsePositiveIntegerSupplierId('12.5'), null);
  assert.equal(parsePositiveIntegerSupplierId(0), null);
  assert.equal(parsePositiveIntegerSupplierId('0'), null);
  assert.equal(parsePositiveIntegerSupplierId(-5), null);
  assert.equal(parsePositiveIntegerSupplierId('220abc'), null);
  assert.equal(parsePositiveIntegerSupplierId('6b18661441a7464a0c5b8bc9'), null);

  // 2. Direct client validation prevents outbound POST /orders for invalid IDs and converts "220" -> 220
  ggSoma.setApiKeyForTest('gg_test_int_order_key');
  const orderCapture: { body: Record<string, unknown> | null } = { body: null };
  let postOrderAttempts = 0;
  ggSoma.setFetchOverride((async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/orders') && init?.method === 'POST') {
      postOrderAttempts++;
      orderCapture.body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          orderCode: 'GG-ORD-INT-220',
          externalOrderId: orderCapture.body.externalOrderId,
          status: 'DELIVERED',
          deliveryType: 'LINK',
          delivery: { inviteUrl: 'https://redeem.example/220' },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ balance: 100, currency: 'USD' }), { status: 200 });
    }
    if (u.includes('/catalog/products/220')) {
      return new Response(
        JSON.stringify({
          id: 220,
          slug: 'synced-int-220',
          name: 'Synced Integer 220 Product',
          yourPrice: 5.0,
          stock: { inStock: true, count: 10 },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/catalog/providers')) {
      return new Response(JSON.stringify({ providers: [] }), { status: 200 });
    }
    if (u.includes('/catalog/products')) {
      return new Response(
        JSON.stringify({
          products: [
            {
              id: 220,
              slug: 'synced-int-220',
              name: 'Synced Integer 220 Product',
              description: 'Synced numeric ID item',
              yourPrice: 5.0,
              catalogPrice: 6.0,
              deliveryType: 'LINK',
              provider: { name: 'OpenAI', key: 'openai', id: 1 },
              stock: { inStock: true, count: 10 },
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch);

  for (const badId of ['', 'abc', '12.5', '0', '-1'] as const) {
    await assert.rejects(
      () =>
        ggSoma.createOrder({
          productId: badId,
          quantity: 1,
          externalOrderId: `ext_bad_${badId}`,
        }),
      (err: unknown) => (err as { code?: string }).code === 'INVALID_SUPPLIER_PRODUCT_ID',
    );
  }
  assert.equal(postOrderAttempts, 0, 'Invalid supplier productId must not call POST /orders');

  // Numeric string converts to integer number
  await ggSoma.createOrder({
    productId: '220',
    quantity: 1,
    externalOrderId: 'ext_str_220',
  });
  assert.equal(postOrderAttempts, 1);
  assert.deepEqual(orderCapture.body, {
    productId: 220,
    quantity: 1,
    externalOrderId: 'ext_str_220',
  });
  assert.equal(typeof orderCapture.body?.productId, 'number');

  // 3. Sync preserves supplier integer ID separately from SSOM _id and full purchase sends integer 220
  const syncRes = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ overwritePrices: false }),
  });
  assert.equal(syncRes.status, 200);

  const syncedDoc = await Product.findOne({ slug: 'synced-int-220' });
  assert.ok(syncedDoc);
  assert.equal(syncedDoc.externalProductId, '220');
  assert.notEqual(String(syncedDoc._id), '220');

  // Ensure published for customer checkout
  const publishRes = await fetch(`${baseUrl}/api/v1/admin/products/${syncedDoc._id}`, {
    method: 'PATCH',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ isPublished: true, isActive: true }),
  });
  assert.equal(publishRes.status, 200);

  // Second sync where remote item omits id must NOT lose stored externalProductId
  ggSoma.setFetchOverride((async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/catalog/providers')) {
      return new Response(JSON.stringify({ providers: [] }), { status: 200 });
    }
    if (u.includes('/catalog/products/220') || u.includes('/catalog/products/synced-int-220')) {
      return new Response(
        JSON.stringify({
          id: 220,
          slug: 'synced-int-220',
          name: 'Synced Integer 220 Product',
          yourPrice: 5.0,
          stock: { inStock: true, count: 9 },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/catalog/products') || u.includes('/catalog/products?')) {
      return new Response(
        JSON.stringify({
          products: [
            {
              slug: 'synced-int-220',
              name: 'Synced Integer 220 Product',
              yourPrice: 5.0,
              deliveryType: 'LINK',
              provider: { name: 'OpenAI', key: 'openai', id: 1 },
              stock: { inStock: true, count: 9 },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ balance: 100, currency: 'USD' }), { status: 200 });
    }
    if (u.endsWith('/orders') && init?.method === 'POST') {
      postOrderAttempts++;
      orderCapture.body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          orderCode: 'GG-ORD-FULL-220',
          externalOrderId: orderCapture.body.externalOrderId,
          status: 'DELIVERED',
          deliveryType: 'LINK',
          delivery: { inviteUrl: 'https://redeem.example/full-220' },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch);

  // Even calling sync endpoints or detail sync preserves externalProductId='220'
  const sync2Res = await fetch(`${baseUrl}/api/v1/admin/suppliers/gg-soma/sync`, {
    method: 'POST',
    headers: authHeader('tok_admin'),
    body: JSON.stringify({ stockOnly: true }),
  });
  assert.equal(sync2Res.status, 200);
  const afterSecondSync = await Product.findById(syncedDoc._id);
  assert.equal(afterSecondSync?.externalProductId, '220');

  // Complete purchase flow for synced-int-220 (must send integer 220, never SSOM _id)
  orderCapture.body = null as Record<string, unknown> | null;
  const ordRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      productIdOrSlug: 'synced-int-220',
      quantity: 1,
      paymentMethod: 'EVC_PLUS',
    }),
  });
  assert.equal(ordRes.status, 201);
  const ordJson = (await ordRes.json()) as { data: { orderCode: string } };

  const payInitRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({ orderCode: ordJson.data.orderCode, method: 'EVC_PLUS' }),
  });
  assert.equal(payInitRes.status, 200);
  const payInitJson = (await payInitRes.json()) as {
    data: { payment: { paymentCode: string } };
  };

  const claimPayRes = await fetch(`${baseUrl}/api/v1/customer/payments/claim`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      orderCode: ordJson.data.orderCode,
      reference: 'EVC-INT-220-REF',
      payerPhone: '0615000220',
    }),
  });
  assert.equal(claimPayRes.status, 200);

  const approvePayRes = await fetch(
    `${baseUrl}/api/v1/admin/payments/${payInitJson.data.payment.paymentCode}/review`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Verified int ID order' }),
    },
  );
  assert.equal(approvePayRes.status, 200);
  const deliveredOrder = await Order.findOne({ orderCode: ordJson.data.orderCode }).lean();
  assert.ok(deliveredOrder);
  assert.equal(deliveredOrder.status, 'DELIVERED');
  assert.ok(orderCapture.body);
  assert.equal(typeof orderCapture.body.productId, 'number');
  assert.equal(Number.isInteger(orderCapture.body.productId), true);
  assert.equal(orderCapture.body.productId, 220);

  // Missing/invalid supplier productId rejects cleanly before calling POST /orders
  const brokenSupProd = await Product.create({
    name: 'Broken Supplier Mapping Item',
    slug: 'broken-supplier-mapping-item',
    price: 500,
    deliveryType: 'LINK',
    source: 'SUPPLIER',
    externalProductId: '',
    supplierRef: { productSlug: 'broken-remote-slug' },
    isPublished: true,
    isActive: true,
    isAvailable: true,
  });
  postOrderAttempts = 0;
  ggSoma.setFetchOverride((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ balance: 100, currency: 'USD' }), { status: 200 });
    }
    if (u.includes('/catalog/products/broken-remote-slug')) {
      return new Response(
        JSON.stringify({
          id: 'not-an-integer',
          slug: 'broken-remote-slug',
          name: 'Broken Supplier Mapping Item',
          yourPrice: 3.0,
          stock: { inStock: true, count: 5 },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/orders')) {
      postOrderAttempts++;
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch);

  const brokenOrdRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
    method: 'POST',
    headers: authHeader('tok_alice'),
    body: JSON.stringify({
      productIdOrSlug: String(brokenSupProd._id),
      quantity: 1,
      paymentMethod: 'EVC_PLUS',
    }),
  });
  assert.equal(brokenOrdRes.status, 422);
  const brokenOrdJson = (await brokenOrdRes.json()) as { error?: { code?: string } };
  assert.equal(brokenOrdJson.error?.code, 'INVALID_SUPPLIER_PRODUCT_ID');
  assert.equal(postOrderAttempts, 0);

  ggSoma.setFetchOverride(undefined);
  ggSoma.setApiKeyForTest(undefined);
});

test('22. Order Recovery: verifies payment, deduplicates existing supplier orders, reuses externalOrderId, and preserves diagnostics', async () => {
  const syncedProduct = await Product.findOne({ slug: 'synced-int-220' });
  assert.ok(syncedProduct);

  // 1. Unpaid PAYMENT_PENDING order CANNOT be retried via RETRY_FULFILLMENT
  const unpaidCode = 'SSM-RECOVERY-UNPAID-1';
  await Order.create({
    orderCode: unpaidCode,
    userClerkId: 'user_alice_1',
    product: String(syncedProduct._id),
    productSlug: syncedProduct.slug,
    productName: syncedProduct.name,
    quantity: 1,
    unitPrice: syncedProduct.price,
    amount: syncedProduct.price,
    currency: 'USD',
    paymentMethod: 'SIFALO_PAY',
    status: 'PAYMENT_PENDING',
    externalOrderId: `ssoma_${unpaidCode}_unpaid`,
  });
  const unpaidRetryRes = await fetch(
    `${baseUrl}/api/v1/admin/orders/${unpaidCode}/action`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    },
  );
  assert.equal(unpaidRetryRes.status, 422);
  const unpaidRetryJson = (await unpaidRetryRes.json()) as { error?: { code?: string } };
  assert.equal(unpaidRetryJson.error?.code, 'PAYMENT_NOT_VERIFIED');

  // 2. Paid FAILED order (previously failed with "productId must be an integer number") recovers cleanly
  const failedOrderCode = 'SSM-RECOVERY-FAILED-220';
  const failedExtOrderId = 'ssoma_SSM-RECOVERY-FAILED-220_stable01';
  const failedPaymentCode = 'SIF-REC-220-OK';

  await Order.create({
    orderCode: failedOrderCode,
    userClerkId: 'user_alice_1',
    product: String(syncedProduct._id),
    productSlug: syncedProduct.slug,
    productName: syncedProduct.name,
    quantity: 1,
    unitPrice: syncedProduct.price,
    amount: syncedProduct.price,
    currency: 'USD',
    paymentMethod: 'SIFALO_PAY',
    paymentCode: failedPaymentCode,
    status: 'FAILED',
    failureReason: 'GG Soma createOrder failed: productId must be an integer number',
    externalOrderId: failedExtOrderId,
    history: [
      { status: 'PAYMENT_PENDING', at: new Date(), note: 'Order created' },
      { status: 'PAID', at: new Date(), note: 'Payment verified' },
      { status: 'PROCESSING', at: new Date(), note: 'Initial attempt' },
      {
        status: 'FAILED',
        at: new Date(),
        note: 'GG Soma createOrder failed: productId must be an integer number',
      },
    ],
  });
  await Payment.create({
    paymentCode: failedPaymentCode,
    orderCode: failedOrderCode,
    userClerkId: 'user_alice_1',
    method: 'SIFALO_PAY',
    status: 'COMPLETED',
    amount: syncedProduct.price,
    currency: 'USD',
    idempotencyKey: `idem_${failedPaymentCode}`,
    verificationSource: 'PROVIDER_API',
    verifiedAt: new Date(),
  });
  await Transaction.create({
    orderCode: failedOrderCode,
    paymentCode: failedPaymentCode,
    userClerkId: 'user_alice_1',
    type: 'PAYMENT_CAPTURED',
    method: 'SIFALO_PAY',
    amount: syncedProduct.price,
    currency: 'USD',
    dedupeKey: `capture:${failedOrderCode}`,
    note: 'Initial verified payment capture',
  });
  await SupplierOrder.create({
    orderCode: failedOrderCode,
    supplier: 'GG_SOMA',
    externalOrderId: failedExtOrderId,
    productId: '220',
    quantity: 1,
    amount: syncedProduct.supplierCost ?? 500,
    currency: 'USD',
    status: 'FAILED',
    attempts: 1,
    lastError: 'GG Soma createOrder failed: productId must be an integer number',
  });

  // Verify admin orders list exposes eligibility and diagnostics
  const adminOrdersRes = await fetch(
    `${baseUrl}/api/v1/admin/orders?search=${encodeURIComponent(failedOrderCode)}`,
    { headers: authHeader('tok_admin') },
  );
  assert.equal(adminOrdersRes.status, 200);
  const adminOrdersJson = (await adminOrdersRes.json()) as {
    data: {
      items: Array<{
        orderCode: string;
        paymentVerified: boolean;
        canRetryFulfillment: boolean;
        supplierStatus?: { attempts: number; lastError?: string | null };
      }>;
    };
  };
  const listed = adminOrdersJson.data.items.find((x) => x.orderCode === failedOrderCode);
  assert.ok(listed);
  assert.equal(listed.paymentVerified, true);
  assert.equal(listed.canRetryFulfillment, true);
  assert.equal(listed.supplierStatus?.attempts, 1);
  assert.equal(
    listed.supplierStatus?.lastError,
    'GG Soma createOrder failed: productId must be an integer number',
  );

  ggSoma.setApiKeyForTest('gg_test_recovery_secret');
  const recoveryCapture: { postCount: number; body: Record<string, unknown> | null } = {
    postCount: 0,
    body: null,
  };
  ggSoma.setFetchOverride((async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/orders') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    if (u.includes('/orders?')) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ balance: 100, currency: 'USD' }), { status: 200 });
    }
    if (u.includes('/catalog/products/220')) {
      return new Response(
        JSON.stringify({
          id: 220,
          slug: 'synced-int-220',
          name: syncedProduct.name,
          yourPrice: 5.0,
          stock: { inStock: true, count: 10 },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/orders') && init?.method === 'POST') {
      recoveryCapture.postCount++;
      recoveryCapture.body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          orderCode: 'GG-REC-220-OK',
          externalOrderId: recoveryCapture.body.externalOrderId,
          status: 'DELIVERED',
          deliveryType: 'LINK',
          delivery: { inviteUrl: 'https://redeem.example/recovered-220' },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch);

  const recoverRes = await fetch(
    `${baseUrl}/api/v1/admin/orders/${failedOrderCode}/action`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        action: 'RETRY_FULFILLMENT',
        note: 'Recovered after integer productId fix',
      }),
    },
  );
  assert.equal(recoverRes.status, 200);
  const recoverJson = (await recoverRes.json()) as { data: { status: string; hasDelivery: boolean } };
  assert.equal(recoverJson.data.status, 'DELIVERED');
  assert.equal(recoverJson.data.hasDelivery, true);

  assert.equal(recoveryCapture.postCount, 1);
  assert.equal(recoveryCapture.body?.productId, 220);
  assert.equal(typeof recoveryCapture.body?.productId, 'number');
  assert.equal(recoveryCapture.body?.externalOrderId, failedExtOrderId);

  // Confirm no duplicate customer charges or duplicate Order/SupplierOrder rows
  assert.equal(await Order.countDocuments({ orderCode: failedOrderCode }), 1);
  assert.equal(await SupplierOrder.countDocuments({ orderCode: failedOrderCode }), 1);
  assert.equal(
    await Transaction.countDocuments({ orderCode: failedOrderCode, type: 'PAYMENT_CAPTURED' }),
    1,
  );
  const updatedSupOrder = await SupplierOrder.findOne({ orderCode: failedOrderCode }).lean();
  assert.equal(updatedSupOrder?.status, 'CONFIRMED');
  assert.equal(updatedSupOrder?.attempts, 2);
  assert.equal(updatedSupOrder?.supplierOrderCode, 'GG-REC-220-OK');
  const updatedOrder = await Order.findOne({ orderCode: failedOrderCode }).lean();
  assert.ok(updatedOrder?.history?.some((h) => h.status === 'PROCESSING'));
  assert.equal(updatedOrder?.history?.[updatedOrder.history.length - 1]?.status, 'DELIVERED');

  // 3. If supplier order already exists upstream (same externalOrderId), recovery completes WITHOUT POST /orders
  const upstreamCode = 'SSM-RECOVERY-UPSTREAM-220';
  const upstreamExtId = 'ssoma_SSM-RECOVERY-UPSTREAM-220_idemp';
  await Order.create({
    orderCode: upstreamCode,
    userClerkId: 'user_alice_1',
    product: String(syncedProduct._id),
    productSlug: syncedProduct.slug,
    productName: syncedProduct.name,
    quantity: 1,
    unitPrice: syncedProduct.price,
    amount: syncedProduct.price,
    currency: 'USD',
    paymentMethod: 'SIFALO_PAY',
    paymentCode: 'SIF-REC-UPSTREAM',
    status: 'PROCESSING',
    externalOrderId: upstreamExtId,
  });
  await Payment.create({
    paymentCode: 'SIF-REC-UPSTREAM',
    orderCode: upstreamCode,
    userClerkId: 'user_alice_1',
    method: 'SIFALO_PAY',
    status: 'COMPLETED',
    amount: syncedProduct.price,
    currency: 'USD',
    idempotencyKey: 'idem_SIF_REC_UPSTREAM',
    verificationSource: 'PROVIDER_API',
    verifiedAt: new Date(),
  });
  await SupplierOrder.create({
    orderCode: upstreamCode,
    supplier: 'GG_SOMA',
    externalOrderId: upstreamExtId,
    productId: '220',
    quantity: 1,
    amount: syncedProduct.supplierCost ?? 500,
    currency: 'USD',
    status: 'UNKNOWN',
    attempts: 1,
    updatedAt: new Date(Date.now() - 120_000),
    createdAt: new Date(Date.now() - 120_000),
  });
  // Backdate updatedAt in DB so stale-processing guard allows recovery
  await SupplierOrder.updateOne(
    { orderCode: upstreamCode },
    { $set: { updatedAt: new Date(Date.now() - 120_000) } },
    { timestamps: false },
  );

  let upstreamPostCount = 0;
  ggSoma.setFetchOverride((async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/orders') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify({
          orders: [
            {
              orderCode: 'GG-ALREADY-CREATED-99',
              externalOrderId: upstreamExtId,
              status: 'DELIVERED',
              deliveryType: 'LINK',
              delivery: { inviteUrl: 'https://redeem.example/already-created' },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/orders') && init?.method === 'POST') {
      upstreamPostCount++;
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch);

  const upstreamRes = await fetch(
    `${baseUrl}/api/v1/admin/orders/${upstreamCode}/action`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    },
  );
  assert.equal(upstreamRes.status, 200);
  const upstreamJson = (await upstreamRes.json()) as { data: { status: string; hasDelivery: boolean } };
  assert.equal(upstreamJson.data.status, 'DELIVERED');
  assert.equal(upstreamJson.data.hasDelivery, true);
  assert.equal(upstreamPostCount, 0, 'Must NEVER create a duplicate supplier order when externalOrderId already exists upstream');

  // 4. Failed retry preserves diagnostics cleanly on Order and SupplierOrder
  const failingCode = 'SSM-RECOVERY-FAIL-KEEP';
  await Order.create({
    orderCode: failingCode,
    userClerkId: 'user_alice_1',
    product: String(syncedProduct._id),
    productSlug: syncedProduct.slug,
    productName: syncedProduct.name,
    quantity: 1,
    unitPrice: syncedProduct.price,
    amount: syncedProduct.price,
    currency: 'USD',
    paymentMethod: 'SIFALO_PAY',
    paymentCode: 'SIF-REC-FAIL-KEEP',
    status: 'FAILED',
    failureReason: 'Initial failure',
    externalOrderId: `ssoma_${failingCode}_ext`,
  });
  await Payment.create({
    paymentCode: 'SIF-REC-FAIL-KEEP',
    orderCode: failingCode,
    userClerkId: 'user_alice_1',
    method: 'SIFALO_PAY',
    status: 'COMPLETED',
    amount: syncedProduct.price,
    currency: 'USD',
    idempotencyKey: 'idem_SIF_REC_FAIL_KEEP',
    verificationSource: 'PROVIDER_API',
    verifiedAt: new Date(),
  });
  await SupplierOrder.create({
    orderCode: failingCode,
    supplier: 'GG_SOMA',
    externalOrderId: `ssoma_${failingCode}_ext`,
    productId: '220',
    quantity: 1,
    amount: 500,
    currency: 'USD',
    status: 'FAILED',
    attempts: 1,
    lastError: 'Initial failure',
  });

  ggSoma.setFetchOverride((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/orders') || u.includes('/orders?')) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    if (u.endsWith('/balance')) {
      return new Response(JSON.stringify({ balance: 0.5, currency: 'USD' }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch);

  const failAgainRes = await fetch(
    `${baseUrl}/api/v1/admin/orders/${failingCode}/action`,
    {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    },
  );
  assert.equal(failAgainRes.status, 200);
  const failAgainJson = (await failAgainRes.json()) as {
    data: { status: string; failureReason?: string | null };
  };
  assert.equal(failAgainJson.data.status, 'FAILED');
  assert.match(failAgainJson.data.failureReason ?? '', /balance shortfall/i);
  const failSupAfter = await SupplierOrder.findOne({ orderCode: failingCode }).lean();
  assert.equal(failSupAfter?.attempts, 2);
  assert.match(failSupAfter?.lastError ?? '', /balance shortfall/i);

  ggSoma.setFetchOverride(undefined);
  ggSoma.setApiKeyForTest(undefined);
});

test('23. Secure Customer Wallet: Top-Up Verification, Atomic Concurrent Checkout, GG Soma Failure Auto-Refund & RBAC', async () => {
  ggSoma.setApiKeyForTest('gg_test_partner_key_23');

  try {
    // 0. Ensure Alice/Farah wallet starts clean at $0.00 (USD)
    const initWalletRes = await fetch(`${baseUrl}/api/v1/customer/wallet`, {
      headers: authHeader('tok_farah'),
    });
    assert.equal(initWalletRes.status, 200);
    const initWalletJson = (
      (await initWalletRes.json()) as {
        data: { wallet: { availableBalanceMinor: number; currency: string } };
      }
    ).data;
    assert.equal(initWalletJson.wallet.currency, 'USD');
    assert.equal(initWalletJson.wallet.availableBalanceMinor, 0);

    // 1. Manual EVC Top-Up + Fraud Guard: submitting proof must NOT credit wallet before Admin approval
    const evcTopupRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        amountUsd: 15,
        method: 'EVC_PLUS',
        payerPhone: '252615555555',
        idempotencyKey: 'idem_wal_evc_15',
      }),
    });
    assert.equal(evcTopupRes.status, 201);
    const evcDep = (
      (await evcTopupRes.json()) as {
        data: { deposit: { depositCode: string; status: string; amount: number } };
      }
    ).data.deposit;
    assert.equal(evcDep.status, 'PENDING');
    assert.equal(evcDep.amount, 1500);

    const claimRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/claim`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        depositCode: evcDep.depositCode,
        reference: 'SMS-EVC-88991',
        payerPhone: '252615555555',
        proofNote: 'Paid via EVC SMS receipt #88991',
        proofUrl: 'https://proofs.example/evc-88991.png',
      }),
    });
    assert.equal(claimRes.status, 200);
    const claimJson = ((await claimRes.json()) as { data: { status: string; autoVerified: boolean } }).data;
    assert.equal(claimJson.status, 'REVIEW');
    assert.equal(claimJson.autoVerified, false);
    const depAfterClaim = await WalletDeposit.findOne({ depositCode: evcDep.depositCode }).lean();
    assert.equal(depAfterClaim?.status, 'REVIEW');

    const walletBeforeApprove = await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean();
    assert.equal(walletBeforeApprove?.availableBalanceMinor ?? 0, 0, 'Proof upload must NEVER credit balance');

    // Admin approves manual EVC deposit -> credits $15.00 cleanly
    const approveRes = await fetch(
      `${baseUrl}/api/v1/admin/wallets/deposits/${evcDep.depositCode}/review`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Matched EVC SMS #88991' }),
      },
    );
    assert.equal(approveRes.status, 200);

    const walletAfterEvc = await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean();
    assert.equal(walletAfterEvc?.availableBalanceMinor, 1500);

    // Re-approving same deposit must NOT double-credit
    const dupApproveRes = await fetch(
      `${baseUrl}/api/v1/admin/wallets/deposits/${evcDep.depositCode}/review`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Duplicate attempt' }),
      },
    );
    assert.equal(dupApproveRes.status, 200);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 1500);
    assert.equal(
      await WalletTransaction.countDocuments({ userClerkId: 'user_farah_web', depositCode: evcDep.depositCode }),
      1,
    );

    // 2. Sifalo Pay Wallet Top-Up + Duplicate Webhook Protection
    sifaloClient.setFetchOverride(async (input) => {
      const u = String(input);
      if (u.endsWith('/gateway/')) {
        return new Response(
          JSON.stringify({ code: '603', sid: 'SID_WAL_TOPUP_10', response: 'PIN prompt sent' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'pending', code: 603 }), { status: 200 });
    });

    const sifTopupRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        amountUsd: 10,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '252615555555',
        idempotencyKey: 'idem_wal_sif_10',
      }),
    });
    assert.equal(sifTopupRes.status, 201);
    const sifInitData = (
      (await sifTopupRes.json()) as {
        data: { deposit: { depositCode: string }; payment: { paymentCode: string } };
      }
    ).data;

    const sendTopupWebhook = async (eventId: string) => {
      const payload = JSON.stringify({
        sid: 'SID_WAL_TOPUP_10',
        order_id: sifInitData.payment.paymentCode,
        payment_type: 'WAAFI',
        amount: '10.00',
        currency: 'USD',
        status: 'success',
        code: 601,
        event_id: eventId,
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${ts}.${payload}`)}`;
      return fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sifalo-Timestamp': ts,
          'X-Sifalo-Signature': sig,
          'X-Sifalo-Delivery-Id': eventId,
        },
        body: payload,
      });
    };

    const wh1 = await sendTopupWebhook('evt_wal_sif_once');
    assert.equal(wh1.status, 200);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 2500);

    // Replay webhook with different delivery/event ID -> must NOT double-credit!
    const wh2 = await sendTopupWebhook('evt_wal_sif_replay_diff_id');
    assert.equal(wh2.status, 200);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 2500);

    // 3. Admin Reject Deposit keeps balance unchanged
    const rejTopupRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        amountUsd: 5,
        method: 'EVC_PLUS',
        idempotencyKey: 'idem_wal_evc_rej',
      }),
    });
    assert.equal(rejTopupRes.status, 201);
    const rejDepCode = ((await rejTopupRes.json()) as { data: { deposit: { depositCode: string } } }).data.deposit.depositCode;
    const rejRes = await fetch(`${baseUrl}/api/v1/admin/wallets/deposits/${rejDepCode}/review`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ decision: 'REJECT', reviewNote: 'Invalid EVC SMS reference' }),
    });
    assert.equal(rejRes.status, 200);
    const rejDoc = await WalletDeposit.findOne({ depositCode: rejDepCode }).lean();
    assert.equal(rejDoc?.status, 'FAILED');
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 2500);

    // 4. Seed GG Soma synced $12.00 product + $30.00 product for wallet checkout tests
    const walProd12 = await Product.create({
      name: 'Wallet GG Sync $12',
      slug: 'wallet-gg-sync-12',
      shortDescription: 'GG Soma instant wallet test item',
      description: 'GG Soma instant wallet test item description',
      providerName: 'GG Soma',
      price: 1200,
      supplierCost: 900,
      currency: 'USD',
      source: 'SUPPLIER',
      externalProductId: '331',
      externalProductCode: 'WAL_SYNC_12',
      supplierRef: {
        productId: '331',
        productCode: 'WAL_SYNC_12',
        productSlug: 'wallet-gg-sync-12',
      },
      deliveryType: 'COUPON',
      availability: 'IN_STOCK',
      stockStatus: 'IN_STOCK',
      stockCount: 25,
      isAvailable: true,
      isActive: true,
      isPublished: true,
      websiteVisible: true,
      telegramVisible: true,
    });
    await Product.create({
      name: 'Wallet Expensive $30',
      slug: 'wallet-expensive-30',
      shortDescription: 'Expensive item above $25 balance',
      description: 'Expensive item above $25 balance',
      providerName: 'SSoma Direct',
      price: 3000,
      supplierCost: 2000,
      currency: 'USD',
      source: 'MANUAL',
      deliveryType: 'COUPON',
      availability: 'IN_STOCK',
      stockStatus: 'IN_STOCK',
      manualStock: ['EXP-CODE-1'],
      isAvailable: true,
      isActive: true,
      isPublished: true,
      websiteVisible: true,
      telegramVisible: true,
    });

    // Insufficient balance error exact copy + 0 orders created
    const insuffRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({ productIdOrSlug: 'wallet-expensive-30', quantity: 1, paymentMethod: 'WALLET' }),
    });
    assert.equal(insuffRes.status, 422);
    const insuffJson = (await insuffRes.json()) as { error?: { message?: string; code?: string } };
    assert.equal(insuffJson.error?.code, 'INSUFFICIENT_WALLET_BALANCE');
    assert.equal(
      insuffJson.error?.message,
      'Insufficient balance. Please top up your wallet to continue.',
    );
    assert.equal(await Order.countDocuments({ userClerkId: 'user_farah_web', productSlug: 'wallet-expensive-30' }), 0);

    // 5. Admin vs SUPER_ADMIN RBAC on balance adjustment & freeze + adjust balance from $25 -> $20
    const adminAdjBlocked = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/adjust`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ direction: 'DEBIT', amountUsd: 5, reason: 'Unauthorized admin debit' }),
    });
    assert.equal(adminAdjBlocked.status, 403);

    const shortReasonBlocked = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/adjust`, {
      method: 'POST',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ direction: 'DEBIT', amountUsd: 5, reason: 'bad' }),
    });
    assert.equal(shortReasonBlocked.status, 400);

    const superAdjOk = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/adjust`, {
      method: 'POST',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ direction: 'DEBIT', amountUsd: 5, reason: 'Set wallet float to 20.00 for concurrency test' }),
    });
    assert.equal(superAdjOk.status, 200);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 2000);

    // 6. Concurrent wallet purchases: $20.00 balance trying two parallel $12.00 purchases -> strictly 1 succeeds, 1 rejected
    let ggCreateOrderHits = 0;
    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (u.endsWith('/balance')) {
        return new Response(JSON.stringify({ balance: 200.0, currency: 'USD' }), { status: 200 });
      }
      if (u.endsWith('/orders') && init?.method === 'POST') {
        ggCreateOrderHits++;
        const payload = JSON.parse(String(init.body || '{}')) as { productId?: unknown; externalOrderId?: string };
        assert.equal(payload.productId, 331);
        return new Response(
          JSON.stringify({
            id: `GG-WAL-${ggCreateOrderHits}`,
            externalOrderId: payload.externalOrderId,
            status: 'completed',
            delivery: { coupons: ['WALLET-KEY-CONCURRENT-1'] },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    });

    const [conc1, conc2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/customer/orders`, {
        method: 'POST',
        headers: authHeader('tok_farah'),
        body: JSON.stringify({
          productIdOrSlug: walProd12.slug,
          quantity: 1,
          paymentMethod: 'WALLET',
          idempotencyKey: 'idem_conc_1',
        }),
      }),
      fetch(`${baseUrl}/api/v1/customer/orders`, {
        method: 'POST',
        headers: authHeader('tok_farah'),
        body: JSON.stringify({
          productIdOrSlug: walProd12.slug,
          quantity: 1,
          paymentMethod: 'WALLET',
          idempotencyKey: 'idem_conc_2',
        }),
      }),
    ]);

    const statuses = [conc1.status, conc2.status].sort();
    assert.deepEqual(statuses, [201, 422], 'Strictly one concurrent $12 purchase may succeed out of $20 balance');
    assert.equal(ggCreateOrderHits, 1, 'GG Soma must only be called once for the winning purchase');
    const balAfterConc = (await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor;
    assert.equal(balAfterConc, 800, 'Remaining wallet balance must be exact $8.00 and never negative');

    // 7. Idempotent replay of winning wallet checkout returns same order with zero extra debit
    const winKey = conc1.status === 201 ? 'idem_conc_1' : 'idem_conc_2';
    const winBody = (await (conc1.status === 201 ? conc1 : conc2).json()) as { data: { orderCode: string; status: string } };
    assert.equal(winBody.data.status, 'DELIVERED');

    const replayWinRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        productIdOrSlug: walProd12.slug,
        quantity: 1,
        paymentMethod: 'WALLET',
        idempotencyKey: winKey,
      }),
    });
    assert.equal(replayWinRes.status, 201);
    const replayWinBody = (await replayWinRes.json()) as { data: { orderCode: string } };
    assert.equal(replayWinBody.data.orderCode, winBody.data.orderCode);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 800);

    // 8. Definite GG Soma failure during wallet checkout -> automatic wallet refund + no double refund
    const topupBackRes = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/adjust`, {
      method: 'POST',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ direction: 'CREDIT', amountUsd: 7, reason: 'Restore balance to 15.00 for refund test' }),
    });
    assert.equal(topupBackRes.status, 200);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 1500);

    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (u.endsWith('/balance')) {
        return new Response(JSON.stringify({ balance: 200.0, currency: 'USD' }), { status: 200 });
      }
      if (u.endsWith('/orders') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ message: 'Supplier stock depleted for batch' }),
          { status: 400 },
        );
      }
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    });

    const failOrderRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        productIdOrSlug: walProd12.slug,
        quantity: 1,
        paymentMethod: 'WALLET',
        idempotencyKey: 'idem_wal_supplier_fail_refund',
      }),
    });
    assert.equal(failOrderRes.status, 201);
    const failOrderJson = ((await failOrderRes.json()) as { data: { orderCode: string; status: string } }).data;
    assert.equal(failOrderJson.status, 'REFUNDED');
    assert.equal(
      (await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor,
      1500,
      'Automatic wallet refund must restore full $15.00 balance',
    );

    const refundTxs = await WalletTransaction.find({
      userClerkId: 'user_farah_web',
      orderCode: failOrderJson.orderCode,
    }).lean();
    assert.equal(refundTxs.filter((t) => t.type === 'PURCHASE').length, 1);
    assert.equal(refundTxs.filter((t) => t.type === 'REFUND').length, 1);

    // Admin attempting manual REFUND again on already-refunded order must NOT double-credit wallet
    const dupManualRefundRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${failOrderJson.orderCode}/action`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ action: 'REFUND', note: 'Duplicate manual refund guard' }),
      },
    );
    assert.equal(dupManualRefundRes.status, 200);
    assert.equal((await Wallet.findOne({ userClerkId: 'user_farah_web' }).lean())?.availableBalanceMinor, 1500);
    assert.equal(
      await WalletTransaction.countDocuments({
        userClerkId: 'user_farah_web',
        orderCode: failOrderJson.orderCode,
        type: 'REFUND',
      }),
      1,
    );

    // 9. Wallet Freeze governance (SUPER_ADMIN only) blocks wallet checkout cleanly
    const adminFreezeBlocked = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/freeze`, {
      method: 'PATCH',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ isFrozen: true, reason: 'Unauthorized freeze' }),
    });
    assert.equal(adminFreezeBlocked.status, 403);

    const superFreezeOk = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/freeze`, {
      method: 'PATCH',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ isFrozen: true, reason: 'Security review hold' }),
    });
    assert.equal(superFreezeOk.status, 200);

    const frozenCheckoutRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_farah'),
      body: JSON.stringify({
        productIdOrSlug: walProd12.slug,
        quantity: 1,
        paymentMethod: 'WALLET',
        idempotencyKey: 'idem_wal_frozen_block',
      }),
    });
    assert.equal(frozenCheckoutRes.status, 403);
    const frozenErr = (await frozenCheckoutRes.json()) as { error?: { code?: string } };
    assert.equal(frozenErr.error?.code, 'WALLET_FROZEN');

    // Verify Admin Wallets & Ledger list APIs return Farah's records & AuditLogs captured adjustments
    const adminWalletsRes = await fetch(`${baseUrl}/api/v1/admin/wallets?search=farah`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(adminWalletsRes.status, 200);
    const adminWalletsJson = ((await adminWalletsRes.json()) as { data: { items: Array<{ userClerkId: string; isFrozen: boolean }> } }).data;
    assert.ok(adminWalletsJson.items.some((w) => w.userClerkId === 'user_farah_web' && w.isFrozen === true));

    const adjAuditCount = await AuditLog.countDocuments({
      action: 'wallet.admin_adjustment',
      entityId: 'user_farah_web',
    });
    assert.equal(adjAuditCount, 2);

    const unfreezeOk = await fetch(`${baseUrl}/api/v1/admin/wallets/user_farah_web/freeze`, {
      method: 'PATCH',
      headers: authHeader('tok_superadmin'),
      body: JSON.stringify({ isFrozen: false, reason: 'Review passed' }),
    });
    assert.equal(unfreezeOk.status, 200);
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('24. Paid Order Fulfillment Recovery: upstream dedup without SupplierOrder, transient hold -> retry, Sifalo verify recovery, admin audit inspector & external refund', async () => {
  ggSoma.setApiKeyForTest('gg_test_partner_key_24');

  try {
    // Seed product with legacy slug mapping (missing externalProductId initially)
    const legacyProd = await Product.create({
      name: 'Legacy Slug GG Product',
      slug: 'legacy-slug-gg-product',
      shortDescription: 'Slug lookup repair product',
      description: 'Tests fallback slug lookup and integer productId repair',
      providerName: 'GG Soma',
      price: 1200,
      supplierCost: 800,
      currency: 'USD',
      source: 'SUPPLIER',
      externalProductId: '',
      externalProductSlug: 'gg-legacy-slug',
      supplierRef: { productSlug: 'gg-legacy-slug' },
      deliveryType: 'LINK',
      availability: 'IN_STOCK',
      stockStatus: 'IN_STOCK',
      stockCount: 15,
      isAvailable: true,
      isActive: true,
      isPublished: true,
      websiteVisible: true,
      telegramVisible: true,
    });

    // 1. Order paid (PAYMENT_PENDING stuck even though Payment=COMPLETED) & NO local SupplierOrder doc yet,
    // while GGSoma ALREADY accepted upstream order ('PROCESSING') with same externalOrderId.
    const stuckCode = 'SSM-REC24-NOPOST-1';
    const stuckExtId = `ssoma_${stuckCode}_stable`;
    await Order.create({
      orderCode: stuckCode,
      userClerkId: 'user_alice_1',
      customerEmail: 'alice@example.com',
      product: String(legacyProd._id),
      productSlug: legacyProd.slug,
      productName: legacyProd.name,
      quantity: 1,
      unitPrice: legacyProd.price,
      amount: legacyProd.price,
      currency: 'USD',
      paymentMethod: 'EVC_PLUS',
      paymentCode: 'PAY-REC24-1',
      status: 'PAYMENT_PENDING',
      externalOrderId: stuckExtId,
    });
    await Payment.create({
      paymentCode: 'PAY-REC24-1',
      orderCode: stuckCode,
      userClerkId: 'user_alice_1',
      method: 'EVC_PLUS',
      status: 'COMPLETED',
      amount: legacyProd.price,
      currency: 'USD',
      idempotencyKey: 'idem_PAY_REC24_1',
      reference: 'EVC-REC24-001',
      verificationSource: 'ADMIN_MANUAL',
      verifiedAt: new Date(),
    });

    let postCount1 = 0;
    let upstreamDeliverReady = false;
    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (u.includes('/orders/GG-UP-PROC-24')) {
        return new Response(
          JSON.stringify(
            upstreamDeliverReady
              ? {
                  orderCode: 'GG-UP-PROC-24',
                  externalOrderId: stuckExtId,
                  status: 'DELIVERED',
                  deliveryType: 'LINK',
                  delivery: { inviteUrl: 'https://redeem.example/up-proc-24' },
                }
              : {
                  orderCode: 'GG-UP-PROC-24',
                  externalOrderId: stuckExtId,
                  status: 'PROCESSING',
                },
          ),
          { status: 200 },
        );
      }
      if (u.includes('/orders') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            orders: [
              {
                orderCode: 'GG-UP-PROC-24',
                externalOrderId: stuckExtId,
                status: 'PROCESSING',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith('/orders') && init?.method === 'POST') {
        postCount1++;
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    // Retry 1: discovers existing upstream order even with NO local SupplierOrder row, keeps Order in PROCESSING (not FAILED or DELIVERED)
    const r1 = await fetch(`${baseUrl}/api/v1/admin/orders/${stuckCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT', note: 'Recover paid stuck order' }),
    });
    assert.equal(r1.status, 200);
    const r1Json = ((await r1.json()) as { data: { status: string; hasDelivery: boolean } }).data;
    assert.equal(r1Json.status, 'PROCESSING');
    assert.equal(r1Json.hasDelivery, false);
    assert.equal(postCount1, 0, 'Must NEVER POST duplicate order when GGSoma already has externalOrderId');

    // Retry 2: GGSoma finishes processing -> Order transitions to DELIVERED with zero re-charges
    upstreamDeliverReady = true;
    const r2 = await fetch(`${baseUrl}/api/v1/admin/orders/${stuckCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    });
    assert.equal(r2.status, 200);
    const r2Json = ((await r2.json()) as { data: { status: string; hasDelivery: boolean } }).data;
    assert.equal(r2Json.status, 'DELIVERED');
    assert.equal(r2Json.hasDelivery, true);
    assert.equal(postCount1, 0);

    // 2. Temporary 503 preserves PAID ('Paid / Awaiting Fulfillment'), then slug fallback repairs integer productId 445 & fulfills
    const slugOrderCode = 'SSM-REC24-SLUG-2';
    const slugExtId = `ssoma_${slugOrderCode}_stable`;
    await Order.create({
      orderCode: slugOrderCode,
      userClerkId: 'user_alice_1',
      customerEmail: 'alice@example.com',
      product: String(legacyProd._id),
      productSlug: legacyProd.slug,
      productName: legacyProd.name,
      quantity: 1,
      unitPrice: legacyProd.price,
      amount: legacyProd.price,
      currency: 'USD',
      paymentMethod: 'BINANCE',
      paymentCode: 'PAY-REC24-2',
      status: 'PAID',
      externalOrderId: slugExtId,
    });
    await Payment.create({
      paymentCode: 'PAY-REC24-2',
      orderCode: slugOrderCode,
      userClerkId: 'user_alice_1',
      method: 'BINANCE',
      status: 'COMPLETED',
      amount: legacyProd.price,
      currency: 'USD',
      idempotencyKey: 'idem_PAY_REC24_2',
      reference: 'BIN-REC24-TXHASH',
      verificationSource: 'PROVIDER_API',
      verifiedAt: new Date(),
    });

    let simulateTransient503 = true;
    let capturedBody2: Record<string, unknown> | null = null;
    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (simulateTransient503) {
        return new Response(JSON.stringify({ message: 'Upstream temporarily busy' }), { status: 503 });
      }
      if (u.includes('/orders') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ orders: [] }), { status: 200 });
      }
      if (u.endsWith('/balance')) {
        return new Response(JSON.stringify({ balance: 100.0, currency: 'USD' }), { status: 200 });
      }
      if (u.includes('/catalog/products/gg-legacy-slug')) {
        return new Response(
          JSON.stringify({
            id: '445',
            slug: 'gg-legacy-slug',
            name: legacyProd.name,
            yourPrice: 8.0,
            stock: { inStock: true, count: 10 },
          }),
          { status: 200 },
        );
      }
      if (u.endsWith('/orders') && init?.method === 'POST') {
        capturedBody2 = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            orderCode: 'GG-SLUG-445-OK',
            externalOrderId: capturedBody2.externalOrderId,
            status: 'DELIVERED',
            deliveryType: 'LINK',
            delivery: { inviteUrl: 'https://redeem.example/slug-445' },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const transientRetryRes = await fetch(`${baseUrl}/api/v1/admin/orders/${slugOrderCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    });
    assert.equal(transientRetryRes.status, 200);
    const transientJson = ((await transientRetryRes.json()) as { data: { status: string } }).data;
    assert.equal(transientJson.status, 'PAID', 'Transient 503 must preserve PAID state for safe retry');

    simulateTransient503 = false;
    const repairedRetryRes = await fetch(`${baseUrl}/api/v1/admin/orders/${slugOrderCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    });
    assert.equal(repairedRetryRes.status, 200);
    const repairedJson = ((await repairedRetryRes.json()) as { data: { status: string; hasDelivery: boolean } }).data;
    assert.equal(repairedJson.status, 'DELIVERED');
    assert.equal(repairedJson.hasDelivery, true);
    assert.equal(capturedBody2?.['productId'], 445);
    assert.equal(typeof capturedBody2?.['productId'], 'number');
    assert.equal(capturedBody2?.['externalOrderId'], slugExtId);
    const repairedProdDoc = await Product.findById(legacyProd._id).lean();
    assert.equal(repairedProdDoc?.externalProductId, '445');

    // Verify Admin Order Inspection endpoint exposes payment verification, supplierOrder, and auditLogs
    const inspectRes = await fetch(`${baseUrl}/api/v1/admin/orders/${slugOrderCode}`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(inspectRes.status, 200);
    const inspectJson = (
      (await inspectRes.json()) as {
        data: {
          paymentVerification: { verified: boolean; paymentCode: string; verificationSource: string };
          supplierOrder: { supplierOrderCode: string; productId: string; attempts: number };
          auditLogs: Array<{ action: string }>;
        };
      }
    ).data;
    assert.equal(inspectJson.paymentVerification.verified, true);
    assert.equal(inspectJson.paymentVerification.paymentCode, 'PAY-REC24-2');
    assert.equal(inspectJson.supplierOrder.supplierOrderCode, 'GG-SLUG-445-OK');
    assert.equal(inspectJson.supplierOrder.productId, '445');
    assert.ok(inspectJson.auditLogs.some((a) => a.action === 'order.admin_retry_fulfillment_succeeded'));

    // 3. Sifalo Pay unsynced webhook recovery via RETRY_FULFILLMENT + unpaid rejection check
    const sifOrderCode = 'SSM-REC24-SIF-3';
    await Order.create({
      orderCode: sifOrderCode,
      userClerkId: 'user_alice_1',
      product: String(legacyProd._id),
      productSlug: legacyProd.slug,
      productName: legacyProd.name,
      quantity: 1,
      unitPrice: legacyProd.price,
      amount: legacyProd.price,
      currency: 'USD',
      paymentMethod: 'SIFALO_PAY',
      paymentCode: 'SIF-REC24-UNSYNC',
      status: 'PAYMENT_PENDING',
      externalOrderId: `ssoma_${sifOrderCode}_stable`,
    });
    await Payment.create({
      paymentCode: 'SIF-REC24-UNSYNC',
      orderCode: sifOrderCode,
      userClerkId: 'user_alice_1',
      method: 'SIFALO_PAY',
      sifaloGateway: 'waafi',
      providerSid: 'SID_REC24_UNSYNC',
      status: 'PROCESSING',
      amount: legacyProd.price,
      currency: 'USD',
      idempotencyKey: 'idem_SIF_REC24_UNSYNC',
    });

    sifaloClient.setFetchOverride(async () =>
      new Response(
        JSON.stringify({
          status: 'success',
          code: 601,
          sid: 'SID_REC24_UNSYNC',
          order_id: 'SIF-REC24-UNSYNC',
          amount: '12.00',
          currency: 'USD',
          payment_type: 'WAAFI',
          response: 'Transaction Completed',
        }),
        { status: 200 },
      ),
    );

    const sifRecoverRes = await fetch(`${baseUrl}/api/v1/admin/orders/${sifOrderCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    });
    assert.equal(sifRecoverRes.status, 200);
    const sifRecoverJson = ((await sifRecoverRes.json()) as { data: { status: string; hasDelivery: boolean } }).data;
    assert.equal(sifRecoverJson.status, 'DELIVERED');
    assert.equal(sifRecoverJson.hasDelivery, true);
    assert.equal(
      await Transaction.countDocuments({ orderCode: sifOrderCode, type: 'PAYMENT_CAPTURED' }),
      1,
    );

    // Unpaid order MUST still be rejected cleanly (never fulfilled without verified payment)
    const unpaidOrderCode = 'SSM-REC24-UNPAID-4';
    await Order.create({
      orderCode: unpaidOrderCode,
      userClerkId: 'user_alice_1',
      product: String(legacyProd._id),
      productSlug: legacyProd.slug,
      productName: legacyProd.name,
      quantity: 1,
      unitPrice: legacyProd.price,
      amount: legacyProd.price,
      currency: 'USD',
      paymentMethod: 'EVC_PLUS',
      paymentCode: 'PAY-REC24-UNPAID',
      status: 'PAYMENT_PENDING',
      externalOrderId: `ssoma_${unpaidOrderCode}_stable`,
    });
    await Payment.create({
      paymentCode: 'PAY-REC24-UNPAID',
      orderCode: unpaidOrderCode,
      userClerkId: 'user_alice_1',
      method: 'EVC_PLUS',
      status: 'PENDING',
      amount: legacyProd.price,
      currency: 'USD',
      idempotencyKey: 'idem_PAY_REC24_UNPAID',
    });
    const unpaidRetryRes = await fetch(`${baseUrl}/api/v1/admin/orders/${unpaidOrderCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'RETRY_FULFILLMENT' }),
    });
    assert.equal(unpaidRetryRes.status, 422);
    const unpaidErr = (await unpaidRetryRes.json()) as { error?: { code?: string } };
    assert.equal(unpaidErr.error?.code, 'PAYMENT_NOT_VERIFIED');

    // 4. Non-wallet FAILED paid order refund marks BOTH Order and Payment REFUNDED
    const extFailCode = 'SSM-REC24-EXTFAIL-5';
    await Order.create({
      orderCode: extFailCode,
      userClerkId: 'user_alice_1',
      product: String(legacyProd._id),
      productSlug: legacyProd.slug,
      productName: legacyProd.name,
      quantity: 1,
      unitPrice: legacyProd.price,
      amount: legacyProd.price,
      currency: 'USD',
      paymentMethod: 'EVC_PLUS',
      paymentCode: 'PAY-REC24-EXTFAIL',
      status: 'FAILED',
      failureReason: 'Out of stock upstream',
      externalOrderId: `ssoma_${extFailCode}_stable`,
    });
    await Payment.create({
      paymentCode: 'PAY-REC24-EXTFAIL',
      orderCode: extFailCode,
      userClerkId: 'user_alice_1',
      method: 'EVC_PLUS',
      status: 'COMPLETED',
      amount: legacyProd.price,
      currency: 'USD',
      idempotencyKey: 'idem_PAY_REC24_EXTFAIL',
      reference: 'EVC-REC24-FAIL-REF',
      verificationSource: 'ADMIN_MANUAL',
      verifiedAt: new Date(),
    });
    const extRefundRes = await fetch(`${baseUrl}/api/v1/admin/orders/${extFailCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'REFUND', note: 'Supplier out of stock; refunded EVC' }),
    });
    assert.equal(extRefundRes.status, 200);
    const extRefundedPay = await Payment.findOne({ paymentCode: 'PAY-REC24-EXTFAIL' }).lean();
    assert.equal(extRefundedPay?.status, 'REFUNDED');
    assert.equal(
      await Transaction.countDocuments({ orderCode: extFailCode, type: 'REFUND' }),
      1,
    );

    // 5. Customer My Orders API includes real-time paymentVerified & paymentStatus
    const custOrdersRes = await fetch(`${baseUrl}/api/v1/customer/orders?limit=20`, {
      headers: authHeader('tok_alice'),
    });
    assert.equal(custOrdersRes.status, 200);
    const custOrdersJson = (
      (await custOrdersRes.json()) as {
        data: { items: Array<{ orderCode: string; status: string; paymentVerified?: boolean }> };
      }
    ).data;
    const foundDelivered = custOrdersJson.items.find((o) => o.orderCode === slugOrderCode);
    assert.equal(foundDelivered?.status, 'DELIVERED');
    assert.equal(foundDelivered?.paymentVerified, true);
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('25. FAILED Order Payment Initiation Guard: payment-failed safe retry, paid-but-failed-fulfillment duplicate block & auto-recovery, REOPEN_PAYMENT RBAC/validation', async () => {
  ggSoma.setApiKeyForTest('gg_test_partner_key_25');

  try {
    const prod = await Product.findOne({ slug: 'legacy-slug-gg-product' });
    assert.ok(prod);

    // Mock GG Soma healthy for recovery & delivery
    let ggPostCount25 = 0;
    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (u.endsWith('/balance')) {
        return new Response(JSON.stringify({ balance: 150.0, currency: 'USD' }), { status: 200 });
      }
      if (u.includes('/catalog/products/445') || u.includes('/catalog/products/gg-legacy-slug')) {
        return new Response(
          JSON.stringify({
            id: 445,
            slug: 'gg-legacy-slug',
            name: prod.name,
            yourPrice: 8.0,
            stock: { inStock: true, count: 10 },
          }),
          { status: 200 },
        );
      }
      if (u.endsWith('/orders') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ orders: [] }), { status: 200 });
      }
      if (u.endsWith('/orders') && init?.method === 'POST') {
        ggPostCount25++;
        const payload = JSON.parse(String(init.body)) as { externalOrderId: string; productId: number };
        assert.equal(payload.productId, 445);
        return new Response(
          JSON.stringify({
            orderCode: `GG-REC25-${ggPostCount25}`,
            externalOrderId: payload.externalOrderId,
            status: 'DELIVERED',
            deliveryType: 'LINK',
            delivery: { inviteUrl: `https://redeem.example/rec25-${ggPostCount25}` },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    // 1. Original payment FAILED BEFORE money collected (Sifalo 604 -> Order=FAILED, Payment=FAILED)
    //    Customer safely retries using the SAME existing order without "Cannot initiate payment for order in state FAILED"
    sifaloClient.setFetchOverride(async (input) => {
      const u = String(input);
      if (u.endsWith('/gateway/')) {
        return new Response(
          JSON.stringify({ code: '604', sid: 'SID_REC25_FAIL_1', response: 'Insufficient funds on wallet' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'failed', code: 604 }), { status: 200 });
    });

    const ordRes1 = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ productIdOrSlug: prod.slug, quantity: 1, paymentMethod: 'SIFALO_PAY' }),
    });
    assert.equal(ordRes1.status, 201);
    const ord1 = ((await ordRes1.json()) as { data: { orderCode: string } }).data;

    const failInitRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        orderCode: ord1.orderCode,
        method: 'SIFALO_PAY',
        sifaloGateway: 'edahab',
        payerPhone: '252625550001',
      }),
    });
    assert.equal(failInitRes.status, 200);
    const failedOrderInDb = await Order.findOne({ orderCode: ord1.orderCode }).lean();
    assert.equal(failedOrderInDb?.status, 'FAILED');
    const failedPay1 = await Payment.findOne({ orderCode: ord1.orderCode }).lean();
    assert.equal(failedPay1?.status, 'FAILED');

    // Customer retries payment on the EXACT same failed order by switching to EVC_PLUS -> succeeds cleanly!
    const retryInitEvcRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        orderCode: ord1.orderCode,
        method: 'EVC_PLUS',
        payerPhone: '0615550001',
      }),
    });
    assert.equal(retryInitEvcRes.status, 200);
    const retryEvcData = (
      (await retryInitEvcRes.json()) as {
        data: { payment: { paymentCode: string; status: string }; instructions: { mode: string } };
      }
    ).data;
    assert.equal(retryEvcData.payment.status, 'PENDING');
    assert.notEqual(retryEvcData.payment.paymentCode, failedPay1?.paymentCode);

    // Original failed Sifalo Payment record must still be preserved intact alongside the new EVC Payment
    assert.equal((await Payment.findOne({ paymentCode: failedPay1?.paymentCode }).lean())?.status, 'FAILED');
    assert.equal(await Order.countDocuments({ orderCode: ord1.orderCode }), 1);

    // Customer submits EVC ref and Admin approves -> delivers once cleanly
    const claimRetryRes = await fetch(`${baseUrl}/api/v1/customer/payments/claim`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, reference: 'EVC-REC25-PASS-1', payerPhone: '0615550001' }),
    });
    assert.equal(claimRetryRes.status, 200);

    const approveRetryRes = await fetch(
      `${baseUrl}/api/v1/admin/payments/${retryEvcData.payment.paymentCode}/review`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Verified EVC retry' }),
      },
    );
    assert.equal(approveRetryRes.status, 200);
    assert.equal((await Order.findOne({ orderCode: ord1.orderCode }).lean())?.status, 'DELIVERED');
    assert.equal(await Transaction.countDocuments({ orderCode: ord1.orderCode, type: 'PAYMENT_CAPTURED' }), 1);
    assert.equal(ggPostCount25, 1);

    // Calling /payments/initiate on an already-DELIVERED order returns clean 409 ORDER_ALREADY_DELIVERED (never raw state leak)
    const delivPayRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ord1.orderCode, method: 'EVC_PLUS' }),
    });
    assert.equal(delivPayRes.status, 409);
    const delivPayErr = (await delivPayRes.json()) as { error?: { code?: string; message?: string } };
    assert.equal(delivPayErr.error?.code, 'ORDER_ALREADY_DELIVERED');

    // 2. Original payment SUCCEEDED (COMPLETED) while Order is FAILED (supplier failed earlier):
    //    Calling /payments/initiate MUST NOT create a duplicate payment or charge again — instead recovers fulfillment!
    const paidFailedCode = 'SSM-REC25-PAIDFAIL-2';
    await Order.create({
      orderCode: paidFailedCode,
      userClerkId: 'user_alice_1',
      product: String(prod._id),
      productSlug: prod.slug,
      productName: prod.name,
      quantity: 1,
      unitPrice: prod.price,
      amount: prod.price,
      currency: 'USD',
      paymentMethod: 'SIFALO_PAY',
      paymentCode: 'SIF-REC25-PAID-ONCE',
      status: 'FAILED',
      failureReason: 'Previous GGSoma outage',
      externalOrderId: `ssoma_${paidFailedCode}_stable`,
    });
    await Payment.create({
      paymentCode: 'SIF-REC25-PAID-ONCE',
      orderCode: paidFailedCode,
      userClerkId: 'user_alice_1',
      method: 'SIFALO_PAY',
      status: 'COMPLETED',
      amount: prod.price,
      currency: 'USD',
      idempotencyKey: 'idem_SIF_REC25_PAID_ONCE',
      reference: 'SID_REC25_PAID_ONCE',
      verificationSource: 'PROVIDER_WEBHOOK',
      verifiedAt: new Date(),
    });
    await Transaction.create({
      orderCode: paidFailedCode,
      paymentCode: 'SIF-REC25-PAID-ONCE',
      userClerkId: 'user_alice_1',
      type: 'PAYMENT_CAPTURED',
      method: 'SIFALO_PAY',
      reference: 'SID_REC25_PAID_ONCE',
      amount: prod.price,
      currency: 'USD',
      dedupeKey: `capture:${paidFailedCode}`,
    });

    // Blind Admin REOPEN_PAYMENT MUST be blocked with 409 ORDER_ALREADY_PAID when payment already succeeded!
    const blindReopenRes = await fetch(`${baseUrl}/api/v1/admin/orders/${paidFailedCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'REOPEN_PAYMENT' }),
    });
    assert.equal(blindReopenRes.status, 409);
    assert.equal(((await blindReopenRes.json()) as { error?: { code?: string } }).error?.code, 'ORDER_ALREADY_PAID');

    // Customer hits /payments/initiate on that paid FAILED order -> zero duplicate Payment, recovers GGSoma fulfillment!
    const dupBlockedInitRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: paidFailedCode, method: 'BINANCE' }),
    });
    assert.equal(dupBlockedInitRes.status, 200);
    const dupBlockedJson = (
      (await dupBlockedInitRes.json()) as {
        data: { payment: { paymentCode: string; status: string }; instructions: { mode: string } };
      }
    ).data;
    assert.equal(dupBlockedJson.instructions.mode, 'GATEWAY_COMPLETED');
    assert.equal(dupBlockedJson.payment.paymentCode, 'SIF-REC25-PAID-ONCE');
    assert.equal(await Payment.countDocuments({ orderCode: paidFailedCode }), 1, 'Must NEVER create a second Payment record');
    assert.equal(await Transaction.countDocuments({ orderCode: paidFailedCode, type: 'PAYMENT_CAPTURED' }), 1);
    assert.equal((await Order.findOne({ orderCode: paidFailedCode }).lean())?.status, 'DELIVERED');
    assert.equal(ggPostCount25, 2);

    // 3. Admin REOPEN_PAYMENT on genuinely unpaid FAILED order unlocks PAYMENT_PENDING + notifies customer
    const unpaidFailCode = 'SSM-REC25-REOPEN-3';
    await Order.create({
      orderCode: unpaidFailCode,
      userClerkId: 'user_alice_1',
      product: String(prod._id),
      productSlug: prod.slug,
      productName: prod.name,
      quantity: 1,
      unitPrice: prod.price,
      amount: prod.price,
      currency: 'USD',
      paymentMethod: 'SIFALO_PAY',
      paymentCode: 'SIF-REC25-UNPAID-FAIL',
      status: 'FAILED',
      failureReason: 'Customer cancelled PIN prompt',
      externalOrderId: `ssoma_${unpaidFailCode}_stable`,
    });
    await Payment.create({
      paymentCode: 'SIF-REC25-UNPAID-FAIL',
      orderCode: unpaidFailCode,
      userClerkId: 'user_alice_1',
      method: 'SIFALO_PAY',
      status: 'FAILED',
      amount: prod.price,
      currency: 'USD',
      idempotencyKey: 'idem_SIF_REC25_UNPAID_FAIL',
    });

    const reopenOkRes = await fetch(`${baseUrl}/api/v1/admin/orders/${unpaidFailCode}/action`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ action: 'REOPEN_PAYMENT', note: 'Confirmed unpaid on Sifalo; unlocked retry' }),
    });
    assert.equal(reopenOkRes.status, 200);
    assert.equal((await Order.findOne({ orderCode: unpaidFailCode }).lean())?.status, 'PAYMENT_PENDING');
    assert.ok(
      await AuditLog.exists({ action: 'order.payment_retry_unlocked', entityId: unpaidFailCode }),
    );
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('26. Sifalo Pay Wallet Top-Up Verification, Webhook Deduplication, Replay Guard & Admin Tracking', async () => {
  try {
    await User.findOneAndUpdate(
      { clerkUserId: 'user_bob_2' },
      {
        $setOnInsert: {
          clerkUserId: 'user_bob_2',
          email: 'bob@example.com',
          fullName: 'Bob Customer',
          role: 'CUSTOMER',
          isActive: true,
        },
      },
      { upsert: true },
    );

    const aliceBefore = await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json() as {
      data: { wallet: { availableBalanceMinor: number; totalDepositedMinor: number; totalSpentMinor: number } };
    };
    const bobBefore = await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json() as {
      data: { wallet: { availableBalanceMinor: number; totalDepositedMinor: number } };
    };

    const aliceStartBal = aliceBefore.data.wallet.availableBalanceMinor;
    const aliceStartDep = aliceBefore.data.wallet.totalDepositedMinor;
    const bobStartBal = bobBefore.data.wallet.availableBalanceMinor;

    // Mock Sifalo gateway + verify endpoint
    let verifyMode: 'PENDING' | 'BOB_PAID' = 'PENDING';
    sifaloClient.setFetchOverride(async (url, init) => {
      const urlStr = String(url);
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      if (urlStr.endsWith('/verify.php')) {
        if (verifyMode === 'BOB_PAID') {
          return new Response(
            JSON.stringify({
              sid: String(parsedBody.sid ?? 'SID_WLT_BOB_26'),
              order_id: String(parsedBody.order_id ?? ''),
              account: '252615551234',
              payment_type: 'WAAFI',
              amount: '10.00',
              currency: 'USD',
              status: 'success',
              code: 601,
              response: 'Approved via verify.php',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            sid: 'SID_WLT_ALICE_26',
            order_id: String(parsedBody.order_id ?? ''),
            payment_type: 'CHECKOUT',
            amount: '25.00',
            currency: 'USD',
            status: 'pending',
            code: 603,
            response: 'Pending confirmation',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // Gateway checkout or wallet charge
      if (parsedBody.gateway === 'checkout') {
        return new Response(
          JSON.stringify({
            key: `KEY_${String(parsedBody.order_id)}`,
            token: `TOK_${String(parsedBody.order_id)}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // e-Wallet charge declines cleanly with code 604 when Bob tests failed tx
      return new Response(
        JSON.stringify({
          sid: 'SID_WLT_BOB_26',
          code: 604,
          response: 'Insufficient wallet balance on paying phone',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    // 1. Alice initiates Sifalo Hosted Checkout top-up for $25.00
    const aliceInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        amountMinor: 2500,
        method: 'SIFALO_PAY',
        sifaloGateway: 'checkout',
        idempotencyKey: 'wlt26_alice_sifalo',
      }),
    });
    assert.equal(aliceInitRes.status, 201);
    const aliceInit = (await aliceInitRes.json()) as {
      data: {
        deposit: { depositCode: string; paymentCode: string; status: string };
        payment: { paymentCode: string; providerCheckoutUrl: string };
        instructions: { mode: string; checkoutUrl: string };
      };
    };
    assert.equal(aliceInit.data.instructions.mode, 'SIFALO_HOSTED_CHECKOUT');
    assert.ok(aliceInit.data.deposit.depositCode.startsWith('DEP-'));

    // Balance must NOT be credited just from initiating top-up
    const alicePendingCheck = await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json() as { data: { wallet: { availableBalanceMinor: number; pendingDepositsMinor: number } } };
    assert.equal(alicePendingCheck.data.wallet.availableBalanceMinor, aliceStartBal);
    assert.ok(alicePendingCheck.data.wallet.pendingDepositsMinor >= 2500);

    // Helper for signed Business Portal webhooks
    const sendSignedSifaloWebhook = async (payloadObj: Record<string, unknown>, sigOverride?: string) => {
      const raw = JSON.stringify(payloadObj);
      const ts = String(Math.floor(Date.now() / 1000));
      const sig =
        sigOverride ??
        `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${ts}.${raw}`)}`;
      return fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sifalo-Timestamp': ts,
          'X-Sifalo-Signature': sig,
          'X-Sifalo-Delivery-Id': String(payloadObj.event_id ?? `dlv_${Math.random()}`),
        },
        body: raw,
      });
    };

    // 2. Forged signature rejected (401)
    const forgedRes = await sendSignedSifaloWebhook(
      {
        event_id: 'evt_wlt26_forged',
        sid: 'SID_WLT_ALICE_26',
        order_id: aliceInit.data.payment.paymentCode,
        status: 'success',
        code: 601,
        amount: '25.00',
        currency: 'USD',
      },
      'v1=0000000000000000000000000000000000000000000000000000000000000000',
    );
    assert.equal(forgedRes.status, 401);

    // 3. Currency mismatch rejected (SOS != USD) & zero credit
    const badCurrRes = await sendSignedSifaloWebhook({
      event_id: 'evt_wlt26_curr',
      sid: 'SID_WLT_ALICE_26',
      order_id: aliceInit.data.payment.paymentCode,
      status: 'success',
      code: 601,
      amount: '25.00',
      currency: 'SOS',
    });
    assert.equal(badCurrRes.status, 422);

    // 4. Amount mismatch underpayment rejected ($20.00 < $25.00) & zero credit
    const badAmtRes = await sendSignedSifaloWebhook({
      event_id: 'evt_wlt26_amt',
      sid: 'SID_WLT_ALICE_26',
      order_id: aliceInit.data.payment.paymentCode,
      status: 'success',
      code: 601,
      amount: '20.00',
      currency: 'USD',
    });
    assert.equal(badAmtRes.status, 422);

    // 5. Valid signed webhook credits Alice +2500 cents exactly once
    const validHookPayload = {
      event_id: 'evt_wlt26_valid_1',
      sid: 'SID_WLT_ALICE_26',
      order_id: aliceInit.data.payment.paymentCode,
      status: 'success',
      code: 601,
      amount: '25.00',
      currency: 'USD',
      payment_type: 'CARD',
      response: 'Payment approved',
    };
    const validHookRes = await sendSignedSifaloWebhook(validHookPayload);
    assert.equal(validHookRes.status, 200);

    // Duplicate webhook with same delivery/event_id must return duplicate: true and NEVER credit twice
    const replayHookRes = await sendSignedSifaloWebhook(validHookPayload);
    assert.equal(replayHookRes.status, 200);
    const replayHookJson = (await replayHookRes.json()) as { data: { duplicate: boolean } };
    assert.equal(replayHookJson.data.duplicate, true);

    const aliceAfterHook = await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json() as {
      data: {
        wallet: { availableBalanceMinor: number; totalDepositedMinor: number };
        deposits: Array<{ depositCode: string; status: string; providerSid?: string | null }>;
      };
    };
    assert.equal(aliceAfterHook.data.wallet.availableBalanceMinor, aliceStartBal + 2500);
    assert.equal(aliceAfterHook.data.wallet.totalDepositedMinor, aliceStartDep + 2500);
    const aliceDepRow = aliceAfterHook.data.deposits.find(
      (d) => d.depositCode === aliceInit.data.deposit.depositCode,
    );
    assert.equal(aliceDepRow?.status, 'COMPLETED');
    assert.equal(aliceDepRow?.providerSid, 'SID_WLT_ALICE_26');

    // Bob's wallet must be completely untouched by Alice's deposit
    const bobUnchanged = await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json() as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(bobUnchanged.data.wallet.availableBalanceMinor, bobStartBal);

    // 6. Bob initiates e-Wallet top-up -> declines (code 604) -> FAILED state preserved & replay of Alice SID blocked
    const bobInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        amountMinor: 1000,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0615551234',
        idempotencyKey: 'wlt26_bob_sifalo_fail',
      }),
    });
    assert.equal(bobInitRes.status, 201);
    const bobInit = (await bobInitRes.json()) as {
      data: {
        deposit: { depositCode: string; paymentCode: string; status: string };
        payment: { paymentCode: string; status: string; providerSid?: string };
      };
    };
    assert.equal(bobInit.data.deposit.status, 'FAILED');
    assert.equal(bobInit.data.payment.status, 'FAILED');

    // Bob tries replaying Alice's SID 'SID_WLT_ALICE_26' against Bob's deposit -> 409 DUPLICATE_PAYMENT_REFERENCE!
    const bobReplayRes = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        orderCode: bobInit.data.deposit.depositCode,
        paymentCode: bobInit.data.payment.paymentCode,
        sid: 'SID_WLT_ALICE_26',
      }),
    });
    assert.equal(bobReplayRes.status, 409);

    // 7. Admin inspects failed deposit & Sifalo SID via /admin/wallets/deposits?status=FAILED
    const adminFailedRes = await fetch(
      `${baseUrl}/api/v1/admin/wallets/deposits?status=FAILED&search=SID_WLT_BOB_26`,
      { headers: authHeader('tok_admin') },
    );
    assert.equal(adminFailedRes.status, 200);
    const adminFailedJson = (await adminFailedRes.json()) as {
      data: {
        items: Array<{
          depositCode: string;
          paymentCode: string;
          providerSid?: string | null;
          providerResponseCode?: string | null;
          status: string;
        }>;
      };
    };
    const foundFailed = adminFailedJson.data.items.find(
      (d) => d.depositCode === bobInit.data.deposit.depositCode,
    );
    assert.ok(foundFailed, 'Failed deposit must be searchable by Sifalo SID');
    assert.equal(foundFailed?.providerSid, 'SID_WLT_BOB_26');
    assert.equal(foundFailed?.providerResponseCode, '604');

    // 8. Admin Customer Wallet Inspector returns deposits + transactions cleanly
    const adminDetailRes = await fetch(`${baseUrl}/api/v1/admin/wallets/user_alice_1`, {
      headers: authHeader('tok_admin'),
    });
    assert.equal(adminDetailRes.status, 200);
    const adminDetailJson = (await adminDetailRes.json()) as {
      data: {
        wallet: { availableBalanceMinor: number; totalDepositedMinor: number };
        deposits: unknown[];
        transactions: unknown[];
        recentTransactions: unknown[];
      };
    };
    assert.ok(Array.isArray(adminDetailJson.data.deposits) && adminDetailJson.data.deposits.length > 0);
    assert.ok(
      Array.isArray(adminDetailJson.data.transactions) &&
        Array.isArray(adminDetailJson.data.recentTransactions),
    );
    assert.equal(
      await WalletTransaction.countDocuments({ dedupeKey: `wallet_deposit:${aliceInit.data.deposit.depositCode}` }),
      1,
    );

    // 9. Admin verifies Bob's deposit server-side against Sifalo verify.php -> credits Bob +$10.00
    verifyMode = 'BOB_PAID';
    const adminVerifyBobRes = await fetch(
      `${baseUrl}/api/v1/admin/payments/${bobInit.data.payment.paymentCode}/verify`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ sid: 'SID_WLT_BOB_26' }),
      },
    );
    assert.equal(adminVerifyBobRes.status, 200);
    const adminVerifyBobJson = (await adminVerifyBobRes.json()) as {
      data: { status: string; orderStatus: string; autoVerified: boolean };
    };
    assert.equal(adminVerifyBobJson.data.status, 'COMPLETED');
    assert.equal(adminVerifyBobJson.data.orderStatus, 'COMPLETED');
    assert.equal(adminVerifyBobJson.data.autoVerified, true);

    const bobAfterVerify = await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json() as {
      data: { wallet: { availableBalanceMinor: number; totalDepositedMinor: number } };
    };
    assert.equal(bobAfterVerify.data.wallet.availableBalanceMinor, bobStartBal + 1000);
    assert.equal(bobAfterVerify.data.wallet.totalDepositedMinor, 1000);
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('27. Sifalo Non-Blocking Dispatch (>4s Grace), In-Flight Duplicate Guard, Safe Verify Fallback & Checkout Retry', async () => {
  try {
    const bobBefore = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    const startBal = bobBefore.data.wallet.availableBalanceMinor;

    let walletChargeCalls = 0;
    let checkoutCalls = 0;
    let verifyAvailable = false;

    sifaloClient.setFetchOverride(async (url, init) => {
      const urlStr = String(url);
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      if (urlStr.endsWith('/verify.php')) {
        if (!verifyAvailable) {
          return new Response(JSON.stringify({ message: 'gateway busy' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            sid: 'SID_SLOW_27',
            order_id: String(parsedBody.order_id ?? ''),
            payment_type: 'WAAFI',
            amount: '15.00',
            currency: 'USD',
            status: 'success',
            code: 601,
            response: 'Approved after user PIN',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (parsedBody.gateway === 'checkout') {
        checkoutCalls += 1;
        if (checkoutCalls === 1) {
          // Transient 502 on first Hosted Checkout init -> client must retry once automatically
          return new Response(JSON.stringify({ message: 'Bad Gateway' }), { status: 502 });
        }
        return new Response(
          JSON.stringify({
            key: `KEY_27_${String(parsedBody.order_id)}`,
            token: `TOK_27_${String(parsedBody.order_id)}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // Simulate customer taking 4.7 seconds (> 4s grace) to type USSD PIN on phone
      walletChargeCalls += 1;
      await new Promise((r) => setTimeout(r, 4700));
      return new Response(
        JSON.stringify({
          sid: 'SID_SLOW_27',
          code: 601,
          response: 'Transaction confirmed after PIN entry',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    // 1. Slow e-Wallet initiation detaches at 4s grace and returns PROCESSING immediately
    const startedMs = Date.now();
    const slowInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        amountMinor: 1500,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0615557777',
        idempotencyKey: 'wlt27_slow_async',
      }),
    });
    const elapsedMs = Date.now() - startedMs;
    assert.equal(slowInitRes.status, 201);
    assert.ok(elapsedMs < 4600, `Expected non-blocking response under 4.6s, took ${elapsedMs}ms`);
    const slowJson = (await slowInitRes.json()) as {
      data: {
        deposit: { depositCode: string; status: string };
        payment: { paymentCode: string; status: string };
        instructions: { mode: string };
      };
    };
    assert.equal(slowJson.data.payment.status, 'PROCESSING');
    assert.equal(slowJson.data.deposit.status, 'PROCESSING');
    assert.equal(slowJson.data.instructions.mode, 'SIFALO_WALLET_PENDING');

    // 2. Concurrent retry while in-flight returns same session cleanly with ZERO duplicate chargeWallet
    const dupRetryStart = Date.now();
    const dupRetryRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        amountMinor: 1500,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0615557777',
        idempotencyKey: 'wlt27_slow_async',
      }),
    });
    assert.equal(dupRetryRes.status, 201);
    assert.ok(Date.now() - dupRetryStart < 1000);
    assert.equal(walletChargeCalls, 1, 'Must never dispatch duplicate Sifalo chargeWallet while in-flight');

    // 3. Verify poll while in-flight and verify.php returns 503 stays cleanly PROCESSING (never FAILED/503)
    const pollRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({ depositCode: slowJson.data.deposit.depositCode }),
    });
    assert.equal(pollRes.status, 200);
    const pollJson = (await pollRes.json()) as { data: { status: string; autoVerified: boolean } };
    assert.equal(pollJson.data.status, 'PROCESSING');
    assert.equal(pollJson.data.autoVerified, false);

    // 4. Wait for background USSD charge to finish -> Bob credited +$15.00
    await new Promise((r) => setTimeout(r, 1200));
    verifyAvailable = true;
    const bobAfterSlow = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(bobAfterSlow.data.wallet.availableBalanceMinor, startBal + 1500);

    // 5. Hosted Checkout transient 502 retries automatically and returns valid checkoutUrl
    const chkInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        amountMinor: 500,
        method: 'SIFALO_PAY',
        sifaloGateway: 'checkout',
        idempotencyKey: 'wlt27_checkout_retry',
      }),
    });
    assert.equal(chkInitRes.status, 201);
    const chkJson = (await chkInitRes.json()) as {
      data: { instructions: { mode: string; checkoutUrl: string } };
    };
    assert.equal(chkJson.data.instructions.mode, 'SIFALO_HOSTED_CHECKOUT');
    assert.ok(chkJson.data.instructions.checkoutUrl.includes('KEY_27_'));
    assert.equal(checkoutCalls, 2);
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('28. Separated Wallet Deposits (Flow B) vs Product Orders (Flow A), Premature order_id not found Protection, Cross-Flow Anti-Replay & Reconciliation', async () => {
  try {
    // Ensure a manual coupon product with stock exists for Flow A product order verification
    const flowAProdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({
        name: 'Flow A Separation Voucher',
        slug: 'flow-a-separation-voucher-28',
        price: 900, // $9.00
        deliveryType: 'COUPON',
        source: 'MANUAL',
        manualStockItems: [{ value: 'FLOW-A-VOUCHER-001' }, { value: 'FLOW-A-VOUCHER-002' }],
        isPublished: true,
      }),
    });
    assert.equal(flowAProdRes.status, 201);

    const aliceStart = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number; totalDepositedMinor: number } } };
    const aliceStartBal = aliceStart.data.wallet.availableBalanceMinor;
    const aliceStartDep = aliceStart.data.wallet.totalDepositedMinor;

    const bobStart = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number; totalDepositedMinor: number } } };
    const bobStartBal = bobStart.data.wallet.availableBalanceMinor;

    let observedDepositOrderIdSent = '';
    let observedPbwalletAccount = '';
    let depositVerifyPhase: 'NOT_FOUND_YET' | 'PAID' = 'NOT_FOUND_YET';
    let orderVerifyPhase: 'NOT_FOUND_YET' | 'PAID' = 'NOT_FOUND_YET';

    sifaloClient.setFetchOverride(async (url, init) => {
      const u = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      if (u.endsWith('/gateway/')) {
        if (body.gateway === 'checkout') {
          const ref = String(body.order_id ?? '');
          if (ref.startsWith('DEP-')) {
            observedDepositOrderIdSent = ref;
          }
          return new Response(
            JSON.stringify({
              key: `KEY28_${ref}`,
              token: `TOK28_${ref}`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (body.gateway === 'pbwallet') {
          observedPbwalletAccount = String(body.account ?? '');
          return new Response(
            JSON.stringify({
              sid: 'SID_PBWALLET_28',
              code: '601',
              response: 'Approved via Premier Wallet',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (u.endsWith('/gateway/verify.php')) {
        const lookupOrderId = String(body.order_id ?? '');
        const lookupSid = String(body.sid ?? '');

        // Legacy recovery deposit for Bob
        if (lookupOrderId === 'DEP-20261215-LEGACY28BOB' || lookupSid === 'SID_RECOVERED_BOB_28') {
          return new Response(
            JSON.stringify({
              sid: 'SID_RECOVERED_BOB_28',
              account: '252610000123',
              payment_type: 'WAAFI',
              amount: '12.00',
              currency: 'USD',
              order_id: 'DEP-20261215-LEGACY28BOB',
              response: 'Your Transaction has been Processed!',
              status: 'success',
              code: 601,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        // Premier Wallet verify
        if (lookupSid === 'SID_PBWALLET_28' || lookupOrderId.includes('PBW')) {
          return new Response(
            JSON.stringify({
              sid: 'SID_PBWALLET_28',
              account: '00252610000123',
              payment_type: 'PREMIER WALLET',
              amount: '5.00',
              currency: 'USD',
              order_id: lookupOrderId || undefined,
              response: 'Approved',
              status: 'success',
              code: 601,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        // Flow B Wallet Deposit verify
        if (lookupOrderId.startsWith('DEP-') || lookupSid === 'SID_FLOW_B_28') {
          if (depositVerifyPhase === 'NOT_FOUND_YET' && lookupSid !== 'SID_FLOW_B_28') {
            // Exact live Sifalo verify.php payload before customer completes checkout / PIN
            return new Response(
              JSON.stringify({
                sid: null,
                account: null,
                payment_type: null,
                amount: null,
                currency: null,
                order_id: lookupOrderId,
                response: 'order_id not found',
                status: 'failed',
                code: 600,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              sid: 'SID_FLOW_B_28',
              account: '252610000123',
              payment_type: 'WAAFI',
              amount: '20.00',
              currency: 'USD',
              order_id: observedDepositOrderIdSent || lookupOrderId,
              response: 'Your Transaction has been Processed!',
              status: 'success',
              code: 601,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        // Flow A Product Order verify (SIF-...)
        if (lookupOrderId.startsWith('SIF-') || lookupSid === 'SID_FLOW_A_28') {
          if (orderVerifyPhase === 'NOT_FOUND_YET' && lookupSid !== 'SID_FLOW_A_28') {
            return new Response(
              JSON.stringify({
                sid: null,
                account: null,
                payment_type: null,
                amount: null,
                currency: null,
                order_id: lookupOrderId,
                response: 'order_id not found',
                status: 'failed',
                code: 600,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              sid: 'SID_FLOW_A_28',
              account: '252611112222',
              payment_type: 'CARD',
              amount: '9.00',
              currency: 'USD',
              order_id: lookupOrderId || undefined,
              response: 'Order Payment Approved',
              status: 'success',
              code: 601,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      throw new Error(`Unexpected Sifalo request in Test 28: ${u} ${JSON.stringify(body)}`);
    });

    // -------------------------------------------------------------------------
    // PART 1: Flow B — Dedicated Wallet Deposit creates NO Order & NO Payment
    // -------------------------------------------------------------------------
    const depInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        amountMinor: 2000,
        method: 'SIFALO_PAY',
        sifaloGateway: 'checkout',
        idempotencyKey: 'flow_b_sep_28_alice',
      }),
    });
    assert.equal(depInitRes.status, 201);
    const depInitJson = (await depInitRes.json()) as {
      data: {
        deposit: {
          depositId: string;
          depositCode: string;
          userId: string;
          amount: number;
          currency: string;
          paymentProvider: string;
          paymentStatus: string;
        };
        instructions: { checkoutUrl: string };
      };
    };
    const depId = depInitJson.data.deposit.depositId || depInitJson.data.deposit.depositCode;
    assert.ok(depId.startsWith('DEP-'), 'Wallet deposit must use its own DEP-... reference');
    assert.equal(observedDepositOrderIdSent, depId, 'Sifalo order_id must be the dedicated depositId');

    // Verify ZERO Order and ZERO Payment documents exist for this wallet deposit
    const coupledOrderCount = await Order.countDocuments({ orderCode: depId });
    const coupledPaymentCount = await Payment.countDocuments({
      $or: [{ orderCode: depId }, { depositCode: depId }, { paymentCode: depId }],
    });
    assert.equal(coupledOrderCount, 0, 'Wallet deposits must NEVER create an Order document');
    assert.equal(coupledPaymentCount, 0, 'New wallet deposits must NEVER create a coupled Payment document');

    const rawDepDoc = await WalletDeposit.findOne({ depositId: depId }).lean();
    assert.ok(rawDepDoc);
    assert.equal(rawDepDoc.depositId, depId);
    assert.equal(rawDepDoc.userId, 'user_alice_1');
    assert.equal(rawDepDoc.amount, 2000);
    assert.equal(rawDepDoc.currency, 'USD');
    assert.equal(rawDepDoc.paymentProvider, 'SIFALO_PAY');
    assert.equal(rawDepDoc.paymentStatus, 'PENDING');
    assert.ok(rawDepDoc.createdAt instanceof Date);

    // -------------------------------------------------------------------------
    // PART 2: Premature "order_id not found" from Sifalo verify.php MUST NOT fail deposit
    // -------------------------------------------------------------------------
    const failNotifBefore = await Notification.countDocuments({
      userClerkId: 'user_alice_1',
      type: 'PAYMENT_FAILED',
    });

    const earlyVerifyRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ depositId: depId }),
    });
    assert.equal(earlyVerifyRes.status, 200);
    const earlyVerifyJson = (await earlyVerifyRes.json()) as {
      data: { status: string; autoVerified: boolean; providerMessage?: string };
    };
    assert.equal(
      earlyVerifyJson.data.status,
      'PENDING',
      'Premature "order_id not found" must keep deposit PENDING, never FAILED',
    );
    assert.equal(earlyVerifyJson.data.autoVerified, false);

    const failNotifAfter = await Notification.countDocuments({
      userClerkId: 'user_alice_1',
      type: 'PAYMENT_FAILED',
    });
    assert.equal(failNotifAfter, failNotifBefore, 'Must NEVER send false Payment Failed notification');

    // -------------------------------------------------------------------------
    // PART 3: Customer completes payment (601) -> Wallet credited strictly once
    // -------------------------------------------------------------------------
    depositVerifyPhase = 'PAID';
    const paidVerifyRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ depositId: depId }),
    });
    assert.equal(paidVerifyRes.status, 200);
    const paidVerifyJson = (await paidVerifyRes.json()) as {
      data: { status: string; autoVerified: boolean };
    };
    assert.equal(paidVerifyJson.data.status, 'COMPLETED');
    assert.equal(paidVerifyJson.data.autoVerified, true);

    const confirmedDep = await WalletDeposit.findOne({ depositId: depId }).lean();
    assert.equal(confirmedDep?.paymentStatus, 'COMPLETED');
    assert.equal(confirmedDep?.sifaloSid, 'SID_FLOW_B_28');
    assert.equal(confirmedDep?.transactionReference, 'SID_FLOW_B_28');
    assert.ok(confirmedDep?.confirmedAt instanceof Date);

    // Duplicate callback / webhook retries (matching by depositId and by sifaloSid) must NOT double-credit
    const sendSignedHook = async (payloadObj: Record<string, unknown>) => {
      const raw = JSON.stringify(payloadObj);
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${ts}.${raw}`)}`;
      return fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sifalo-Timestamp': ts,
          'X-Sifalo-Signature': sig,
          'X-Sifalo-Delivery-Id': String(payloadObj.event_id),
        },
        body: raw,
      });
    };

    const hookRetry1 = await sendSignedHook({
      event_id: 'evt_flow_b_28_retry1',
      sid: 'SID_FLOW_B_28',
      order_id: depId,
      status: 'success',
      code: 601,
      amount: '20.00',
      currency: 'USD',
    });
    assert.equal(hookRetry1.status, 200);

    const hookRetryBySidOnly = await sendSignedHook({
      event_id: 'evt_flow_b_28_sid_only',
      sid: 'SID_FLOW_B_28',
      status: 'success',
      code: 601,
      amount: '20.00',
      currency: 'USD',
    });
    assert.equal(hookRetryBySidOnly.status, 200);

    const aliceAfterDep = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number; totalDepositedMinor: number } } };
    assert.equal(aliceAfterDep.data.wallet.availableBalanceMinor, aliceStartBal + 2000);
    assert.equal(aliceAfterDep.data.wallet.totalDepositedMinor, aliceStartDep + 2000);
    assert.equal(
      await WalletTransaction.countDocuments({ dedupeKey: `wallet_deposit:${depId}` }),
      1,
      'Immutable wallet ledger must contain strictly 1 credit entry',
    );

    // -------------------------------------------------------------------------
    // PART 4: Premier Wallet 9-digit Somali number normalizes to 252... & credits
    // -------------------------------------------------------------------------
    const pbwRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        amountMinor: 500,
        method: 'SIFALO_PAY',
        sifaloGateway: 'pbwallet',
        payerPhone: '610000123',
        idempotencyKey: 'flow_b_pbwallet_norm_28',
      }),
    });
    assert.equal(pbwRes.status, 201);
    assert.equal(observedPbwalletAccount, '252610000123');
    const aliceAfterPbw = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(aliceAfterPbw.data.wallet.availableBalanceMinor, aliceStartBal + 2500);

    // -------------------------------------------------------------------------
    // PART 5: Flow A — Independent Product Order Payment & Cross-Flow Anti-Replay
    // -------------------------------------------------------------------------
    const ordRes = await fetch(`${baseUrl}/api/v1/customer/orders`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        productIdOrSlug: 'flow-a-separation-voucher-28',
        quantity: 1,
        paymentMethod: 'SIFALO_PAY',
      }),
    });
    assert.equal(ordRes.status, 201);
    const ordData = ((await ordRes.json()) as { data: { orderCode: string } }).data;

    const ordInitRes = await fetch(`${baseUrl}/api/v1/customer/payments/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        orderCode: ordData.orderCode,
        method: 'SIFALO_PAY',
        sifaloGateway: 'checkout',
      }),
    });
    assert.equal(ordInitRes.status, 200);
    const ordPayCode = (
      (await ordInitRes.json()) as { data: { payment: { paymentCode: string } } }
    ).data.payment.paymentCode;
    assert.ok(ordPayCode.startsWith('SIF-'));
    assert.equal(
      await WalletDeposit.countDocuments({
        $or: [{ depositCode: ordData.orderCode }, { paymentCode: ordPayCode }],
      }),
      0,
      'Product Order Flow A must NEVER create a WalletDeposit record',
    );

    // Cross-flow replay: using Flow B WalletDeposit's SID on Flow A Product Order -> 409 Conflict!
    const crossReplayOrderRes = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        orderCode: ordData.orderCode,
        paymentCode: ordPayCode,
        sid: 'SID_FLOW_B_28',
      }),
    });
    assert.equal(crossReplayOrderRes.status, 409);

    // Premature "order_id not found" on Flow A Product Order keeps payment PENDING & order PAYMENT_PENDING
    const ordEarlyVerify = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ordData.orderCode, paymentCode: ordPayCode }),
    });
    assert.equal(ordEarlyVerify.status, 200);
    const ordEarlyJson = (await ordEarlyVerify.json()) as {
      data: { status: string; orderStatus: string };
    };
    assert.equal(ordEarlyJson.data.status, 'PENDING');
    assert.equal(ordEarlyJson.data.orderStatus, 'PAYMENT_PENDING');

    // Flow A settles (601) -> delivers voucher without touching Alice's wallet balance
    orderVerifyPhase = 'PAID';
    const ordPaidVerify = await fetch(`${baseUrl}/api/v1/customer/payments/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({ orderCode: ordData.orderCode, paymentCode: ordPayCode }),
    });
    assert.equal(ordPaidVerify.status, 200);
    const ordPaidJson = (await ordPaidVerify.json()) as {
      data: { status: string; orderStatus: string };
    };
    assert.equal(ordPaidJson.data.status, 'COMPLETED');
    assert.ok(['DELIVERED', 'COMPLETED'].includes(ordPaidJson.data.orderStatus));

    const aliceBalUnchangedByFlowA = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(aliceBalUnchangedByFlowA.data.wallet.availableBalanceMinor, aliceStartBal + 2500);

    // Reverse cross-flow replay: using Flow A Order's SID on a Flow B WalletDeposit -> 409 Conflict!
    const bobCrossDepRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        amountMinor: 900,
        method: 'SIFALO_PAY',
        sifaloGateway: 'checkout',
        idempotencyKey: 'bob_reverse_cross_replay_28',
      }),
    });
    assert.equal(bobCrossDepRes.status, 201);
    const bobCrossDepId = (
      (await bobCrossDepRes.json()) as { data: { deposit: { depositCode: string } } }
    ).data.deposit.depositCode;

    const reverseReplayRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/sifalo/verify`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        depositId: bobCrossDepId,
        depositCode: bobCrossDepId,
        sid: 'SID_FLOW_A_28',
      }),
    });
    assert.equal(reverseReplayRes.status, 409);

    // -------------------------------------------------------------------------
    // PART 6: Admin Batch Reconciliation recovers prematurely FAILED legacy deposit
    // -------------------------------------------------------------------------
    await WalletDeposit.create({
      depositId: 'DEP-20261215-LEGACY28BOB',
      depositCode: 'DEP-20261215-LEGACY28BOB',
      userId: 'user_bob_2',
      userClerkId: 'user_bob_2',
      idempotencyKey: 'legacy_28_bob_idem',
      paymentProvider: 'SIFALO_PAY',
      method: 'SIFALO_PAY',
      sifaloGateway: 'waafi',
      paymentStatus: 'FAILED',
      status: 'FAILED',
      amount: 1200,
      currency: 'USD',
      reviewNote: 'order_id not found',
    });

    const reconcileRes = await fetch(`${baseUrl}/api/v1/admin/wallets/deposits/reconcile`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ depositCode: 'DEP-20261215-LEGACY28BOB' }),
    });
    assert.equal(reconcileRes.status, 200);
    const reconcileJson = (await reconcileRes.json()) as {
      data: { checkedCount: number; creditedCount: number };
    };
    assert.equal(reconcileJson.data.checkedCount, 1);
    assert.equal(reconcileJson.data.creditedCount, 1);

    // Re-running reconciliation must be 100% idempotent (0 newly credited, no duplicate credit)
    const reconcileAgainRes = await fetch(`${baseUrl}/api/v1/admin/wallets/deposits/reconcile`, {
      method: 'POST',
      headers: authHeader('tok_admin'),
      body: JSON.stringify({ depositCode: 'DEP-20261215-LEGACY28BOB' }),
    });
    assert.equal(reconcileAgainRes.status, 200);
    const reconcileAgainJson = (await reconcileAgainRes.json()) as {
      data: { creditedCount: number };
    };
    assert.equal(reconcileAgainJson.data.creditedCount, 0);

    const bobAfterReconcile = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(bobAfterReconcile.data.wallet.availableBalanceMinor, bobStartBal + 1200);

    const recoveredDoc = await WalletDeposit.findOne({
      depositId: 'DEP-20261215-LEGACY28BOB',
    }).lean();
    assert.equal(recoveredDoc?.paymentStatus, 'COMPLETED');
    assert.equal(recoveredDoc?.sifaloSid, 'SID_RECOVERED_BOB_28');
    assert.ok(recoveredDoc?.confirmedAt instanceof Date);
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('29. Sifalo PIN Failure Forensics: Zero-Retry Charge, Uncertain HTTP Cross-Verify, Concurrent Charge Guard, Verify Override & Admin Diagnostics', async () => {
  try {
    const aliceStart = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    const aliceStartBal = aliceStart.data.wallet.availableBalanceMinor;

    const bobStart = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    const bobStartBal = bobStart.data.wallet.availableBalanceMinor;

    let chargeMode: 'HTTP_502_UNCERTAIN' | 'SPURIOUS_600_PAID_ON_VERIFY' | 'GENUINE_PIN_FAIL_600' =
      'HTTP_502_UNCERTAIN';
    let gatewayChargeCalls = 0;

    sifaloClient.setFetchOverride(async (url, init) => {
      const u = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      if (u.endsWith('/gateway/')) {
        gatewayChargeCalls += 1;
        if (chargeMode === 'HTTP_502_UNCERTAIN') {
          return new Response(JSON.stringify({ message: 'Bad Gateway upstream' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (chargeMode === 'SPURIOUS_600_PAID_ON_VERIFY') {
          return new Response(
            JSON.stringify({
              code: '600',
              sid: 'SID_PIN_OVERRIDE_601_29',
              response: 'Payment Failed (failed to verify pin)',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            code: '600',
            sid: 'SID_GENUINE_PIN_600_29',
            response: 'Payment Failed (failed to verify pin) pin=9876 api_key=sp_secret_leak',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (u.endsWith('/gateway/verify.php')) {
        const sid = String(body.sid ?? '');
        const orderId = String(body.order_id ?? '');

        if (chargeMode === 'HTTP_502_UNCERTAIN' || sid === 'SID_UNCERTAIN_603_29') {
          return new Response(
            JSON.stringify({
              sid: 'SID_UNCERTAIN_603_29',
              order_id: orderId || undefined,
              account: '252610000123',
              payment_type: 'ZAAD',
              amount: '11.00',
              currency: 'USD',
              response: 'Customer Approval Required',
              status: 'pending',
              code: 603,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (sid === 'SID_PIN_OVERRIDE_601_29') {
          return new Response(
            JSON.stringify({
              sid: 'SID_PIN_OVERRIDE_601_29',
              account: '252610000123',
              payment_type: 'ZAAD',
              amount: '14.00',
              currency: 'USD',
              response: 'Your Transaction has been Processed!',
              status: 'success',
              code: 601,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (sid === 'SID_GENUINE_PIN_600_29') {
          return new Response(
            JSON.stringify({
              sid: 'SID_GENUINE_PIN_600_29',
              account: '252610000123',
              payment_type: 'ZAAD',
              amount: '7',
              currency: 'USD',
              response: 'Payment Failed (failed to verify pin) pin=9876 api_key=sp_secret_leak',
              status: 'failed',
              code: 600,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      throw new Error(`Unexpected Sifalo call in Test 29: ${u} ${JSON.stringify(body)}`);
    });

    // -------------------------------------------------------------------------
    // 1. Non-2xx (502) /gateway/ charge: maxRetries=0 (single call), cross-verifies 603 -> stays PROCESSING
    // -------------------------------------------------------------------------
    const uncertainInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        amountMinor: 1100,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0610000123',
        idempotencyKey: 'test29_uncertain_502',
      }),
    });
    assert.equal(uncertainInitRes.status, 201);
    assert.equal(
      gatewayChargeCalls,
      1,
      'chargeWallet MUST enforce maxRetries=0 and never fire duplicate USSD pushes on 502/timeout',
    );
    const uncertainInitJson = (await uncertainInitRes.json()) as {
      data: {
        deposit: { depositId: string; depositCode: string; paymentStatus: string; sifaloSid?: string };
        payment: { status: string };
      };
    };
    const uncertainDepId =
      uncertainInitJson.data.deposit.depositId || uncertainInitJson.data.deposit.depositCode;
    assert.equal(
      uncertainInitJson.data.payment.status,
      'PROCESSING',
      'Uncertain 502 charge with 603 verify must stay PROCESSING, never FAILED',
    );

    // -------------------------------------------------------------------------
    // 2. Concurrent charge guard (Req 6): second charge blocked while 603 is unresolved
    // -------------------------------------------------------------------------
    const collidingInitRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        amountMinor: 1100,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0610000123',
        idempotencyKey: 'test29_colliding_new_attempt',
      }),
    });
    assert.equal(
      collidingInitRes.status,
      409,
      'Must block new mobile-money charge until previous 603 transaction resolves',
    );
    assert.equal(gatewayChargeCalls, 1, 'Blocked concurrent charge must make ZERO /gateway/ calls');

    // Customer completes approval -> signed webhook settles deposit & credits Alice +$11.00
    const hookPayload = {
      event_id: 'evt_test29_uncertain_paid',
      sid: 'SID_UNCERTAIN_603_29',
      order_id: uncertainDepId,
      account: '252610000123',
      payment_type: 'ZAAD',
      amount: '11.00',
      currency: 'USD',
      status: 'success',
      code: 601,
      response: 'Approved after mobile confirmation',
    };
    const rawHook = JSON.stringify(hookPayload);
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = `v1=${hmacSha256Hex(process.env.SIFALO_WEBHOOK_SECRET!, `${ts}.${rawHook}`)}`;
    const hookRes = await fetch(`${baseUrl}/api/v1/webhooks/sifalo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sifalo-Timestamp': ts,
        'X-Sifalo-Signature': sig,
        'X-Sifalo-Delivery-Id': hookPayload.event_id,
      },
      body: rawHook,
    });
    assert.equal(hookRes.status, 200);

    const aliceAfter1 = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(aliceAfter1.data.wallet.availableBalanceMinor, aliceStartBal + 1100);

    // -------------------------------------------------------------------------
    // 3. Spurious /gateway/ 600 overridden by authoritative verify.php 601 -> Paid & Credited!
    // -------------------------------------------------------------------------
    chargeMode = 'SPURIOUS_600_PAID_ON_VERIFY';
    const overrideRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_alice'),
      body: JSON.stringify({
        amountMinor: 1400,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0610000123',
        idempotencyKey: 'test29_spurious_600_override',
      }),
    });
    assert.equal(overrideRes.status, 201);
    const overrideJson = (await overrideRes.json()) as {
      data: { payment: { status: string }; deposit: { depositCode: string } };
    };
    assert.equal(
      overrideJson.data.payment.status,
      'COMPLETED',
      'Authoritative verify.php 601 must override spurious gateway 600 and credit customer wallet',
    );

    const aliceAfter2 = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(aliceAfter2.data.wallet.availableBalanceMinor, aliceStartBal + 1100 + 1400);

    // -------------------------------------------------------------------------
    // 4. Genuine Carrier PIN Failure confirmed by verify.php + Admin Diagnostics & Secret Scrubbing
    // -------------------------------------------------------------------------
    chargeMode = 'GENUINE_PIN_FAIL_600';
    const pinFailRes = await fetch(`${baseUrl}/api/v1/customer/wallet/topup/initiate`, {
      method: 'POST',
      headers: authHeader('tok_bob'),
      body: JSON.stringify({
        amountMinor: 700,
        method: 'SIFALO_PAY',
        sifaloGateway: 'waafi',
        payerPhone: '0610000123',
        idempotencyKey: 'test29_bob_genuine_pin_fail',
      }),
    });
    assert.equal(pinFailRes.status, 201);
    const pinFailJson = (await pinFailRes.json()) as {
      data: { deposit: { depositCode: string }; payment: { status: string } };
    };
    assert.equal(pinFailJson.data.payment.status, 'FAILED');

    const bobAfterFail = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_bob') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(bobAfterFail.data.wallet.availableBalanceMinor, bobStartBal);

    // Inspect Admin Diagnostics for Bob's PIN failure
    const diagFailRes = await fetch(
      `${baseUrl}/api/v1/admin/wallets/deposits/${encodeURIComponent(pinFailJson.data.deposit.depositCode)}/diagnostics`,
      { headers: authHeader('tok_admin') },
    );
    assert.equal(diagFailRes.status, 200);
    const diagFailRawText = await diagFailRes.text();
    assert.equal(
      diagFailRawText.includes('9876'),
      false,
      'Diagnostics must NEVER expose or store raw PIN values',
    );
    assert.equal(
      diagFailRawText.includes('sp_secret_leak'),
      false,
      'Diagnostics must NEVER expose or store API secrets',
    );
    assert.equal(
      diagFailRawText.includes('252610000123'),
      false,
      'Diagnostics must mask customer account numbers',
    );

    const diagFailJson = JSON.parse(diagFailRawText) as {
      data: {
        deposit: {
          paymentStatus: string;
          sifaloSid: string;
          maskedPayerPhone: string;
          providerResponseCode: string;
          lastHttpStatus: number;
          verificationAttempts: number;
        };
        classification: { category: string };
        diagnosticEvents: Array<{ source: string; httpStatus?: number; providerCode?: string }>;
      };
    };
    assert.equal(diagFailJson.data.classification.category, 'PIN_VERIFICATION_FAILED');
    assert.equal(diagFailJson.data.deposit.paymentStatus, 'FAILED');
    assert.equal(diagFailJson.data.deposit.sifaloSid, 'SID_GENUINE_PIN_600_29');
    assert.equal(diagFailJson.data.deposit.maskedPayerPhone, '25261***123');
    assert.equal(diagFailJson.data.deposit.providerResponseCode, '600');
    assert.equal(diagFailJson.data.deposit.lastHttpStatus, 200);
    assert.ok(diagFailJson.data.deposit.verificationAttempts >= 1);
    assert.ok(diagFailJson.data.diagnosticEvents.some((e) => e.source === 'GATEWAY_CHARGE'));
    assert.ok(diagFailJson.data.diagnosticEvents.some((e) => e.source === 'VERIFY_API'));

    // Also confirm webhook delivery diagnostics on Alice's settled deposit
    const diagAliceRes = await fetch(
      `${baseUrl}/api/v1/admin/wallets/deposits/${encodeURIComponent(uncertainDepId)}/diagnostics`,
      { headers: authHeader('tok_admin') },
    );
    assert.equal(diagAliceRes.status, 200);
    const diagAliceJson = (await diagAliceRes.json()) as {
      data: {
        classification: { category: string };
        webhookDeliveries: Array<{ providerCode: string; signatureVerified: boolean }>;
      };
    };
    assert.equal(diagAliceJson.data.classification.category, 'PAID_VERIFIED');
    assert.equal(diagAliceJson.data.webhookDeliveries.length, 1);
    assert.equal(diagAliceJson.data.webhookDeliveries[0]?.providerCode, '601');
    assert.equal(diagAliceJson.data.webhookDeliveries[0]?.signatureVerified, true);
  } finally {
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});

test('30. Admin Manual Order Fulfillment System: Scenarios A–G, Separated Statuses, RBAC, Concurrency, Email Retry & Migration 004', async () => {
  ggSoma.setApiKeyForTest('gg_test_partner_key_30');
  const sentEmails: Array<{ to: string; subject: string; text: string }> = [];
  let shouldSmtpFail = false;

  setSmtpSenderForTest(async (msg) => {
    if (shouldSmtpFail) {
      throw new Error('SMTP 550 relay temporarily unavailable');
    }
    sentEmails.push({ to: msg.to, subject: msg.subject, text: msg.text });
  });

  try {
    // Ensure Alice has a wallet initialized cleanly
    const aliceWalInit = await fetch(`${baseUrl}/api/v1/customer/wallet`, {
      headers: authHeader('tok_alice'),
    });
    assert.equal(aliceWalInit.status, 200);
    const aliceStartBal = ((await aliceWalInit.json()) as {
      data: { wallet: { availableBalanceMinor: number } };
    }).data.wallet.availableBalanceMinor;

    // Seed supplier product with durationDays = 30
    const supProd = await Product.create({
      name: 'Manual Fulfill Target Pro 30d',
      slug: 'manual-fulfill-target-pro-30d',
      shortDescription: '30-day supplier subscription for manual fulfillment suite',
      description: 'Tests automated supplier failure fallback to admin manual fulfillment.',
      providerName: 'GG Soma',
      price: 1800,
      supplierCost: 1100,
      currency: 'USD',
      source: 'SUPPLIER',
      externalProductId: '551',
      externalProductCode: 'MFT_PRO_30',
      supplierRef: {
        productId: '551',
        productCode: 'MFT_PRO_30',
        productSlug: 'manual-fulfill-target-pro-30d',
      },
      durationDays: 30,
      deliveryType: 'READY_ACCOUNT',
      availability: 'IN_STOCK',
      stockStatus: 'IN_STOCK',
      stockCount: 50,
      isAvailable: true,
      isActive: true,
      isPublished: true,
      websiteVisible: true,
      telegramVisible: true,
    });

    // Helper to create a paid Sifalo Pay order where GGSoma fulfillment fails
    const createPaidFailedSupplierOrder = async (
      suffix: string,
      opts?: { orderStatus?: 'FAILED' | 'SUPPLIER_FAILED'; supplierStatus?: 'FAILED' | 'UNKNOWN' },
    ) => {
      const ordCode = `SSM-MF-${suffix}`;
      const payCode = `PAY-MF-${suffix}`;
      const extId = `ssoma_${ordCode}_ext`;
      await Order.create({
        orderCode: ordCode,
        externalOrderId: extId,
        userClerkId: 'user_alice_1',
        customerEmail: 'alice@example.com',
        product: String(supProd._id),
        productSlug: supProd.slug,
        productName: supProd.name,
        quantity: 1,
        unitPrice: supProd.price,
        amount: supProd.price,
        currency: 'USD',
        paymentMethod: 'SIFALO_PAY',
        paymentCode: payCode,
        status: opts?.orderStatus ?? 'SUPPLIER_FAILED',
        fulfillmentStatus: 'SUPPLIER_FAILED',
        fulfillmentMethod: 'SUPPLIER_API',
        failureReason: 'Temporary supplier wallet balance shortfall — internal debug only',
        history: [{ status: 'PAID', at: new Date(), note: 'Payment confirmed', actor: 'system' }],
      });
      await Payment.create({
        paymentCode: payCode,
        orderCode: ordCode,
        userClerkId: 'user_alice_1',
        method: 'SIFALO_PAY',
        status: 'COMPLETED',
        amount: supProd.price,
        currency: 'USD',
        idempotencyKey: `idem_${payCode}`,
        verificationSource: 'PROVIDER_API',
        verifiedAt: new Date(),
        paidAt: new Date(),
      });
      await Transaction.create({
        orderCode: ordCode,
        paymentCode: payCode,
        userClerkId: 'user_alice_1',
        type: 'PAYMENT_CAPTURED',
        method: 'SIFALO_PAY',
        amount: supProd.price,
        currency: 'USD',
        dedupeKey: `cap_${ordCode}`,
      });
      await SupplierOrder.create({
        orderCode: ordCode,
        supplier: 'GG_SOMA',
        externalOrderId: extId,
        productId: '551',
        quantity: 1,
        amount: supProd.supplierCost ?? 1100,
        currency: 'USD',
        status: opts?.supplierStatus ?? 'FAILED',
        attempts: 1,
        lastError: 'GGSoma balance shortfall',
      });
      return { ordCode, payCode, extId };
    };

    // -------------------------------------------------------------------------
    // Scenario A: Manual Fulfillment After Supplier Failure (+ sanitization & zero double charge)
    // -------------------------------------------------------------------------
    const scenA = await createPaidFailedSupplierOrder('SCEN-A');

    // Customer view of supplier-failed order must show friendly message & NEVER expose raw internal debug error
    const custBeforeRes = await fetch(`${baseUrl}/api/v1/my-orders/${scenA.ordCode}`, {
      headers: authHeader('tok_alice'),
    });
    assert.equal(custBeforeRes.status, 200);
    const custBeforeJson = (await custBeforeRes.json()) as {
      data: {
        fulfillmentStatus: string;
        customerStatusMessage?: string | null;
        failureReason?: string | null;
      };
    };
    assert.equal(custBeforeJson.data.fulfillmentStatus, 'SUPPLIER_FAILED');
    assert.equal(
      custBeforeJson.data.customerStatusMessage,
      'Your payment was received successfully, but automatic delivery could not be completed. Our team is reviewing your order.',
    );
    assert.equal(
      (custBeforeJson.data.failureReason ?? '').includes('Temporary supplier wallet balance shortfall'),
      false,
      'Customer API must never expose internal supplier debug error strings',
    );

    // Admin inspects Orders filter view=SUPPLIER_FAILED
    const listSupFailRes = await fetch(
      `${baseUrl}/api/v1/admin/orders?view=SUPPLIER_FAILED`,
      { headers: authHeader('tok_admin') },
    );
    assert.equal(listSupFailRes.status, 200);
    const listSupFailJson = (await listSupFailRes.json()) as {
      data: { items: Array<{ orderCode: string; canManualFulfill?: boolean; canRefund?: boolean; productDurationDays?: number | null }> };
    };
    const foundA = listSupFailJson.data.items.find((i) => i.orderCode === scenA.ordCode);
    assert.ok(foundA, 'SUPPLIER_FAILED view must list supplier-failed paid order');
    assert.equal(foundA?.canManualFulfill, true);
    assert.equal(foundA?.canRefund, true);
    assert.equal(foundA?.productDurationDays, 30);

    // Admin performs Manual Fulfillment with ACCOUNT_DETAILS + private adminInternalNotes
    const mfRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenA.ordCode}/manual-fulfill`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          deliveryMethod: 'ACCOUNT_DETAILS',
          payload: {
            email: 'vip-member@example.com',
            password: 'UltraSecretManualPassword#99',
            pin: '4488',
          },
          deliveryInstructions: 'Sign in cleanly without changing recovery settings.',
          adminInternalNotes: 'INTERNAL_SECRET_NOTE_DO_NOT_LEAK_TO_CUSTOMER',
          confirm: true,
        }),
      },
    );
    assert.equal(mfRes.status, 200);
    const mfJson = (await mfRes.json()) as {
      data: {
        order: {
          status: string;
          fulfillmentStatus: string;
          fulfillmentMethod: string;
          manualDeliveryMethod: string;
          hasDelivery: boolean;
        };
        fulfillmentCode: string;
        emailStatus: string;
      };
    };
    assert.equal(mfJson.data.order.status, 'COMPLETED');
    assert.equal(mfJson.data.order.fulfillmentStatus, 'COMPLETED');
    assert.equal(mfJson.data.order.fulfillmentMethod, 'ADMIN_MANUAL');
    assert.equal(mfJson.data.order.manualDeliveryMethod, 'ACCOUNT_DETAILS');
    assert.equal(mfJson.data.order.hasDelivery, true);
    assert.equal(mfJson.data.emailStatus, 'SENT');

    // Customer decrypts delivery & sees zero internal admin notes or raw password in notification/summary
    const custAfterRes = await fetch(`${baseUrl}/api/v1/my-orders/${scenA.ordCode}`, {
      headers: authHeader('tok_alice'),
    });
    assert.equal(custAfterRes.status, 200);
    const custAfterRaw = await custAfterRes.text();
    assert.equal(custAfterRaw.includes('INTERNAL_SECRET_NOTE_DO_NOT_LEAK_TO_CUSTOMER'), false);
    assert.equal(custAfterRaw.includes('UltraSecretManualPassword#99'), false);

    const custDelivRes = await fetch(`${baseUrl}/api/v1/my-orders/${scenA.ordCode}/delivery`, {
      headers: authHeader('tok_alice'),
    });
    assert.equal(custDelivRes.status, 200);
    const custDelivJson = (await custDelivRes.json()) as {
      data: {
        fulfillmentMethod: string;
        manualDeliveryMethod: string;
        delivery: {
          items: { email?: string; password?: string; pin?: string };
          instructions?: string;
        };
      };
    };
    assert.equal(custDelivJson.data.fulfillmentMethod, 'ADMIN_MANUAL');
    assert.equal(custDelivJson.data.manualDeliveryMethod, 'ACCOUNT_DETAILS');
    assert.equal(custDelivJson.data.delivery.items.email, 'vip-member@example.com');
    assert.equal(custDelivJson.data.delivery.items.password, 'UltraSecretManualPassword#99');

    // Supplier charge must NOT be created for manual fulfillment, and customer wallet must NOT change
    assert.equal(
      await Transaction.countDocuments({ orderCode: scenA.ordCode, type: 'SUPPLIER_CHARGE' }),
      0,
    );
    const aliceAfterA = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(aliceAfterA.data.wallet.availableBalanceMinor, aliceStartBal);

    // Audit logs recorded without exposing secrets
    const auditA = await AuditLog.find({ entityId: scenA.ordCode }).lean();
    assert.ok(auditA.some((a) => a.action === 'order.manual_fulfillment_started'));
    assert.ok(auditA.some((a) => a.action === 'order.manual_fulfillment_completed'));
    const auditAStr = JSON.stringify(auditA);
    assert.equal(auditAStr.includes('UltraSecretManualPassword#99'), false);

    // -------------------------------------------------------------------------
    // Scenario D: Double Fulfillment Prevention
    // -------------------------------------------------------------------------
    const doubleMfRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenA.ordCode}/manual-fulfill`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          deliveryMethod: 'REDEEM_CODE',
          payload: { code: 'DUPLICATE-SHOULD-REJECT' },
          confirm: true,
        }),
      },
    );
    assert.equal(doubleMfRes.status, 409);
    const doubleMfJson = (await doubleMfRes.json()) as { error?: { code?: string } };
    assert.equal(doubleMfJson.error?.code, 'ORDER_ALREADY_FULFILLED');
    assert.equal(
      await OrderFulfillment.countDocuments({ orderCode: scenA.ordCode, status: 'COMPLETED' }),
      1,
    );

    // -------------------------------------------------------------------------
    // Scenario B: Uncertain Supplier Outcome -> Reconciliation Guard + Safe Recovery
    // -------------------------------------------------------------------------
    const scenB = await createPaidFailedSupplierOrder('SCEN-B', { supplierStatus: 'UNKNOWN' });
    let scenBPosts = 0;
    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (u.endsWith('/orders') && init?.method === 'POST') {
        scenBPosts++;
      }
      throw new Error('Upstream GG Soma API timeout during reconciliation');
    });

    const uncertainBlockedRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenB.ordCode}/retry-supplier`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ note: 'Test uncertain supplier guard' }),
      },
    );
    assert.equal(uncertainBlockedRes.status, 409);
    const uncertainBlockedJson = (await uncertainBlockedRes.json()) as { error?: { code?: string } };
    assert.equal(uncertainBlockedJson.error?.code, 'SUPPLIER_RECONCILIATION_REQUIRED');
    assert.equal(scenBPosts, 0, 'Must NEVER blindly POST a second supplier order when outcome is UNKNOWN');

    const supBAfterBlock = await SupplierOrder.findOne({ orderCode: scenB.ordCode }).lean();
    assert.equal(supBAfterBlock?.retryHistory?.some((r) => r.outcome === 'UNCERTAIN_BLOCKED'), true);
    const ordBAfterBlock = await Order.findOne({ orderCode: scenB.ordCode }).lean();
    assert.equal(ordBAfterBlock?.status, 'MANUAL_REVIEW');

    // Now simulate upstream returning the already-created order -> safe retry restores without POST
    ggSoma.setFetchOverride(async (input, init) => {
      const u = String(input);
      if (u.endsWith('/orders') && init?.method === 'POST') {
        scenBPosts++;
      }
      if (u.includes('/orders')) {
        return new Response(
          JSON.stringify({
            orders: [
              {
                orderCode: 'GG-RECOVERED-SCEN-B',
                externalOrderId: scenB.extId,
                status: 'DELIVERED',
                deliveryType: 'COUPON',
                delivery: { coupons: ['GG-RECOVERED-COUPON-30'] },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const recoverBRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenB.ordCode}/retry-supplier`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ note: 'Reconcile existing upstream delivery' }),
      },
    );
    assert.equal(recoverBRes.status, 200);
    const recoverBJson = (await recoverBRes.json()) as {
      data: { order: { status: string; hasDelivery: boolean } };
    };
    assert.equal(recoverBJson.data.order.status, 'DELIVERED');
    assert.equal(recoverBJson.data.order.hasDelivery, true);
    assert.equal(scenBPosts, 0);

    // -------------------------------------------------------------------------
    // Scenario C: Refund After Permanent Failure (Atomic Wallet Credit + Duplicate Guard)
    // -------------------------------------------------------------------------
    const scenC = await createPaidFailedSupplierOrder('SCEN-C');

    // Reject missing/short reason & excessive amount
    const badReasonRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenC.ordCode}/refund`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({ reason: 'bad' }),
      },
    );
    assert.equal(badReasonRes.status, 400);

    const overAmountRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenC.ordCode}/refund`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          reason: 'Attempt excessive refund amount',
          amountMinor: supProd.price + 500,
        }),
      },
    );
    assert.equal(overAmountRes.status, 422);

    // Valid refund
    const refundRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenC.ordCode}/refund`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          reason: 'Supplier permanently discontinued product SKU',
          destination: 'WALLET',
        }),
      },
    );
    assert.equal(refundRes.status, 200);
    const refundJson = (await refundRes.json()) as {
      data: {
        order: { status: string; refundStatus: string };
        refundCode: string;
        walletTransactionCode: string;
      };
    };
    assert.equal(refundJson.data.order.status, 'REFUNDED');
    assert.equal(refundJson.data.order.refundStatus, 'REFUNDED');
    assert.ok(refundJson.data.refundCode);

    const aliceAfterRefund = (await (
      await fetch(`${baseUrl}/api/v1/customer/wallet`, { headers: authHeader('tok_alice') })
    ).json()) as { data: { wallet: { availableBalanceMinor: number } } };
    assert.equal(aliceAfterRefund.data.wallet.availableBalanceMinor, aliceStartBal + supProd.price);
    assert.equal(
      await WalletTransaction.countDocuments({
        userClerkId: 'user_alice_1',
        orderCode: scenC.ordCode,
        type: 'REFUND',
      }),
      1,
    );
    const refundRecord = await OrderRefund.findOne({ orderCode: scenC.ordCode }).lean();
    assert.equal(refundRecord?.supplierBalanceAffected, false);

    // Duplicate refund rejected with 409 and zero second credit
    const dupRefundRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenC.ordCode}/refund`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          reason: 'Duplicate refund call must fail',
          destination: 'WALLET',
        }),
      },
    );
    assert.equal(dupRefundRes.status, 409);
    assert.equal(
      await WalletTransaction.countDocuments({
        userClerkId: 'user_alice_1',
        orderCode: scenC.ordCode,
        type: 'REFUND',
      }),
      1,
    );

    // -------------------------------------------------------------------------
    // Scenario E: Unauthorized Access Protection (CUSTOMER + Restricted ADMIN)
    // -------------------------------------------------------------------------
    const scenE = await createPaidFailedSupplierOrder('SCEN-E');

    const custAttemptRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenE.ordCode}/manual-fulfill`,
      {
        method: 'POST',
        headers: authHeader('tok_alice'),
        body: JSON.stringify({
          deliveryMethod: 'REDEEM_CODE',
          payload: { code: 'HACK-123' },
          confirm: true,
        }),
      },
    );
    assert.equal(custAttemptRes.status, 403);

    // Restrict tok_admin manual fulfill & refund permissions temporarily -> must return 403
    await User.updateOne(
      { clerkUserId: 'user_admin_1' },
      { $set: { canManualFulfillOrders: false, canRefundOrders: false } },
    );
    try {
      const restrictedMfRes = await fetch(
        `${baseUrl}/api/v1/admin/orders/${scenE.ordCode}/manual-fulfill`,
        {
          method: 'POST',
          headers: authHeader('tok_admin'),
          body: JSON.stringify({
            deliveryMethod: 'REDEEM_CODE',
            payload: { code: 'REVOKED-ADMIN-KEY' },
            confirm: true,
          }),
        },
      );
      assert.equal(restrictedMfRes.status, 403);
      const restrictedRefundRes = await fetch(
        `${baseUrl}/api/v1/admin/orders/${scenE.ordCode}/refund`,
        {
          method: 'POST',
          headers: authHeader('tok_admin'),
          body: JSON.stringify({ reason: 'Unauthorized admin refund attempt' }),
        },
      );
      assert.equal(restrictedRefundRes.status, 403);
    } finally {
      await User.updateOne(
        { clerkUserId: 'user_admin_1' },
        { $set: { canManualFulfillOrders: true, canRefundOrders: true } },
      );
    }

    // -------------------------------------------------------------------------
    // Scenario F: Email Notification Failure -> Order Remains COMPLETED -> Safe Retry
    // -------------------------------------------------------------------------
    const scenF = await createPaidFailedSupplierOrder('SCEN-F');
    shouldSmtpFail = true;

    const mfEmailFailRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenF.ordCode}/manual-fulfill`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          deliveryMethod: 'REDEEM_CODE',
          payload: { code: 'REDEEM-SCENF-SAFE-777' },
          deliveryInstructions: 'Redeem inside your account.',
          confirm: true,
        }),
      },
    );
    assert.equal(mfEmailFailRes.status, 200);
    const mfEmailFailJson = (await mfEmailFailRes.json()) as {
      data: { order: { status: string; hasDelivery: boolean }; emailStatus: string };
    };
    assert.equal(mfEmailFailJson.data.order.status, 'COMPLETED');
    assert.equal(mfEmailFailJson.data.order.hasDelivery, true);
    assert.equal(mfEmailFailJson.data.emailStatus, 'RETRY_QUEUED');

    const queuedNotif = await Notification.findOne({
      orderCode: scenF.ordCode,
      emailStatus: 'RETRY_QUEUED',
    }).lean();
    assert.ok(queuedNotif, 'Failed email must be persisted as RETRY_QUEUED');

    // Recover SMTP and retry email notification without duplicating fulfillment
    shouldSmtpFail = false;
    const retryEmailRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenF.ordCode}/retry-notification`,
      {
        method: 'POST',
        headers: authHeader('tok_admin'),
      },
    );
    assert.equal(retryEmailRes.status, 200);
    const retryEmailJson = (await retryEmailRes.json()) as {
      data: { sentCount: number; emailNotificationStatus: string };
    };
    assert.equal(retryEmailJson.data.sentCount, 1);
    assert.equal(retryEmailJson.data.emailNotificationStatus, 'SENT');
    assert.equal(
      await OrderFulfillment.countDocuments({ orderCode: scenF.ordCode, status: 'COMPLETED' }),
      1,
      'Retrying email must NEVER create duplicate fulfillments',
    );
    assert.ok(sentEmails.some((e) => e.subject.includes(scenF.ordCode)));

    // -------------------------------------------------------------------------
    // Scenario G: Concurrent Admin Manual Fulfillment Attempts -> Strictly 1 Wins (200), 1 Rejected (409)
    // -------------------------------------------------------------------------
    const scenG = await createPaidFailedSupplierOrder('SCEN-G');
    const [concAdminRes, concSuperRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/admin/orders/${scenG.ordCode}/manual-fulfill`, {
        method: 'POST',
        headers: authHeader('tok_admin'),
        body: JSON.stringify({
          deliveryMethod: 'ACTIVATION_LINK',
          payload: { activationLink: 'https://activate.example/invite/concurrent-admin' },
          confirm: true,
        }),
      }),
      fetch(`${baseUrl}/api/v1/admin/orders/${scenG.ordCode}/manual-fulfill`, {
        method: 'POST',
        headers: authHeader('tok_superadmin'),
        body: JSON.stringify({
          deliveryMethod: 'ACTIVATION_LINK',
          payload: { activationLink: 'https://activate.example/invite/concurrent-super' },
          confirm: true,
        }),
      }),
    ]);

    const concStatuses = [concAdminRes.status, concSuperRes.status].sort();
    assert.deepEqual(
      concStatuses,
      [200, 409],
      'Concurrent manual fulfillments must let strictly ONE administrator succeed and reject the other with 409 Conflict',
    );
    assert.equal(
      await OrderFulfillment.countDocuments({ orderCode: scenG.ordCode, status: 'COMPLETED' }),
      1,
    );

    // Fulfillment history endpoint returns complete unified timeline
    const histRes = await fetch(
      `${baseUrl}/api/v1/admin/orders/${scenG.ordCode}/fulfillment-history`,
      { headers: authHeader('tok_admin') },
    );
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as {
      data: { timeline: Array<{ source: string; title: string }> };
    };
    assert.ok(histJson.data.timeline.some((e) => e.source === 'FULFILLMENT'));
    assert.ok(histJson.data.timeline.some((e) => e.source === 'AUDIT'));

    // -------------------------------------------------------------------------
    // Migration 004 Backfill Verification on Legacy Orders
    // -------------------------------------------------------------------------
    const legacyOrdCode = 'SSM-LEGACY-MIG-004';
    await Order.collection.insertOne({
      orderCode: legacyOrdCode,
      externalOrderId: `ssoma_${legacyOrdCode}`,
      userClerkId: 'user_alice_1',
      product: String(supProd._id),
      productName: supProd.name,
      quantity: 1,
      unitPrice: 1800,
      amount: 1800,
      currency: 'USD',
      status: 'DELIVERED',
      deliveredAt: new Date(),
      history: [{ status: 'DELIVERED', at: new Date(), note: 'Legacy delivered' }],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await Migration.deleteOne({ name: '004_upgrade_orders_manual_fulfillment_and_refunds' });
    const migRes = await runPendingMigrations();
    assert.ok(migRes.applied.includes('004_upgrade_orders_manual_fulfillment_and_refunds'));
    const migratedOrd = await Order.findOne({ orderCode: legacyOrdCode }).lean();
    assert.equal(migratedOrd?.fulfillmentStatus, 'COMPLETED');
    assert.equal(migratedOrd?.refundStatus, 'NONE');
    assert.equal(migratedOrd?.fulfillmentMethod, 'MANUAL_INVENTORY');
  } finally {
    setSmtpSenderForTest(undefined);
    sifaloClient.setFetchOverride(undefined);
    ggSoma.setFetchOverride(undefined);
    ggSoma.setApiKeyForTest(undefined);
  }
});
