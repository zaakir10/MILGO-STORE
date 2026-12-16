import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.BOT_BACKEND_SHARED_SECRET =
  'test_bot_shared_secret_64_chars_0123456789abcdef0123456789abcdef';
process.env.CUSTOMER_BOT_TOKEN = '999999:TEST_STUDIO_CUSTOMER_BOT_TOKEN';
process.env.DELIVERY_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.INITIAL_SUPER_ADMIN_CLERK_ID = 'user_superadmin_studio';

const { createApp } = await import('../app.js');
const { setTestSessionVerifier } = await import('../middleware/auth.js');
const { setTelegramApiFetchImpl } = await import('../services/telegramApiService.js');
const { computeBotSignature } = await import('../utils/security.js');
const {
  BotConfig,
  BotSubscriber,
  BroadcastJob,
  Category,
  getBotConfig,
  Order,
  Payment,
  Product,
  TelegramAccount,
  TelegramAnnouncementLog,
  UpdateCycle,
  User,
} = await import('../models/index.js');
const {
  announceNewProductToChannel,
  announceStockChangeToChannel,
  publishPurchaseNotificationForOrder,
} = await import('../services/telegramEcosystemService.js');

const MONGOD_WIN_PATH = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';

let mongodProc: ChildProcess | null = null;
let mongoTmpDir = '';
let httpServer: Server;
let baseUrl = '';

interface TelegramCallRecord {
  method: string;
  payload: Record<string, unknown>;
}

const capturedTgCalls: TelegramCallRecord[] = [];
let mockChannelMemberStatus: 'administrator' | 'member' = 'administrator';
let mockCustomerMembership: 'member' | 'left' = 'left';
let mockCustomerStatusByChat: Record<string, { status: string; is_member?: boolean; fail?: boolean }> | null = null;
let mockFailCustomerCheck = false;
let mockBroadcast429Once = false;
let mockBroadcastBlockedUser = '';

async function startLocalMongod() {
  if (process.env.TEST_MONGODB_URI) {
    return process.env.TEST_MONGODB_URI;
  }
  if (!existsSync(MONGOD_WIN_PATH)) {
    throw new Error(`mongod binary not found at ${MONGOD_WIN_PATH}`);
  }
  const baseTmp = join(process.cwd(), '.tmp-mongo-studio');
  mkdirSync(baseTmp, { recursive: true });
  mongoTmpDir = mkdtempSync(join(baseTmp, 'run-'));
  const port = 29000 + Math.floor(Math.random() * 1500);

  mongodProc = spawn(
    MONGOD_WIN_PATH,
    ['--dbpath', mongoTmpDir, '--port', String(port), '--bind_ip', '127.0.0.1'],
    { stdio: 'ignore' },
  );

  const uri = `mongodb://127.0.0.1:${port}/ssoma_studio_test`;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000, directConnection: true });
  return uri;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function apiData(res: Response): Promise<any> {
  const json = (await res.json()) as { data?: unknown };
  return json.data;
}

function signedBotHeaders(method: string, pathWithQuery: string, rawBody = '', tgUserId?: string) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = computeBotSignature(
    process.env.BOT_BACKEND_SHARED_SECRET!,
    ts,
    method,
    pathWithQuery,
    rawBody,
  );
  return {
    'X-SSoma-Bot-Timestamp': ts,
    'X-SSoma-Bot-Signature': sig,
    ...(tgUserId ? { 'X-SSoma-Telegram-User-Id': tgUserId } : {}),
    'Content-Type': 'application/json',
  };
}

function tgOk(result: unknown) {
  return new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function tgErr(status: number, desc: string, retryAfter?: number) {
  return new Response(
    JSON.stringify({
      ok: false,
      error_code: status,
      description: desc,
      ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}),
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

before(async () => {
  await startLocalMongod();

  setTestSessionVerifier(async (token: string) => {
    if (token === 'token_admin_1') {
      return {
        sub: 'user_superadmin_studio',
        email: 'admin@ssoma.store',
        fullName: 'SSoma Studio Admin',
      };
    }
    if (token === 'token_customer_1') {
      return {
        sub: 'user_customer_studio',
        email: 'customer@ssoma.store',
        fullName: 'Customer One',
      };
    }
    throw new Error('Invalid test token');
  });

  setTelegramApiFetchImpl((async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = String(input);
    const method = urlStr.split('/').pop() ?? '';
    const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    capturedTgCalls.push({ method, payload });

    if (method === 'getMe') {
      return tgOk({ id: 999999, is_bot: true, first_name: 'SSoma Store', username: 'ssoma_test_bot' });
    }
    if (method === 'setMyCommands' || method === 'setMyDescription') {
      return tgOk(true);
    }
    if (method === 'getChat') {
      const chatId = String(payload.chat_id ?? '');
      if (chatId === '@ssoma_official' || chatId === '-100200300') {
        return tgOk({
          id: -100200300,
          type: 'channel',
          title: 'SSoma Official Channel',
          username: 'ssoma_official',
        });
      }
      if (chatId === '@ssoma_updates' || chatId === '-100300400') {
        return tgOk({
          id: -100300400,
          type: 'channel',
          title: 'SSoma Updates Channel',
          username: 'ssoma_updates',
        });
      }
      if (chatId === '-100100200') {
        return tgOk({
          id: -100100200,
          type: 'supergroup',
          title: 'SSoma Community Group',
          username: 'ssoma_group',
        });
      }
      return tgErr(400, 'Bad Request: chat not found');
    }
    if (method === 'getChatMember') {
      const uid = Number(payload.user_id);
      const chatId = String(payload.chat_id ?? '');
      if (uid === 999999) {
        return tgOk({ status: mockChannelMemberStatus, can_post_messages: true });
      }
      if (mockCustomerStatusByChat && mockCustomerStatusByChat[chatId]) {
        const override = mockCustomerStatusByChat[chatId]!;
        if (override.fail) {
          return tgErr(500, `Telegram verification error for ${chatId}`);
        }
        return tgOk({
          status: override.status,
          ...(override.is_member !== undefined ? { is_member: override.is_member } : {}),
        });
      }
      if (mockFailCustomerCheck) {
        return tgErr(500, 'Telegram verification endpoint error');
      }
      return tgOk({ status: mockCustomerMembership });
    }
    if (method === 'sendMessage' || method === 'sendPhoto') {
      const chatId = String(payload.chat_id ?? '');
      if (mockBroadcastBlockedUser && chatId === mockBroadcastBlockedUser) {
        return tgErr(403, 'Forbidden: bot was blocked by the user');
      }
      if (mockBroadcast429Once) {
        mockBroadcast429Once = false;
        return tgErr(429, 'Too Many Requests: retry later', 0.05);
      }
      return tgOk({ message_id: capturedTgCalls.length });
    }
    return tgErr(404, 'Unsupported method');
  }) as typeof fetch);

  await User.create([
    {
      clerkUserId: 'user_superadmin_studio',
      email: 'admin@ssoma.store',
      role: 'SUPER_ADMIN',
      isActive: true,
    },
    {
      clerkUserId: 'user_customer_studio',
      email: 'customer@ssoma.store',
      role: 'CUSTOMER',
      isActive: true,
    },
  ]);

  await TelegramAccount.create({
    tgUserId: '999000111',
    clerkUserId: 'user_superadmin_studio',
    isAdminAllowed: true,
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    httpServer = app.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
      }
      resolve();
    });
  });
});

after(async () => {
  setTelegramApiFetchImpl();
  setTestSessionVerifier(null);
  if (httpServer) await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await mongoose.disconnect().catch(() => undefined);
  if (mongodProc) {
    mongodProc.kill('SIGKILL');
    mongodProc.unref();
    await new Promise((r) => setTimeout(r, 400));
  }
  if (mongoTmpDir) {
    try {
      rmSync(mongoTmpDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp file lock cleanup
    }
  }
});

test('1. Bot Studio protects RBAC, enforces optimistic version conflicts, and syncs Telegram setMyCommands', async () => {
  // Non-admin blocked cleanly
  const unauthRes = await fetch(`${baseUrl}/admin/bot/studio`, {
    headers: { Authorization: 'Bearer token_customer_1' },
  });
  assert.equal(unauthRes.status, 403);

  // Admin loads studio state cleanly
  const getRes = await fetch(`${baseUrl}/admin/bot/studio`, {
    headers: { Authorization: 'Bearer token_admin_1' },
  });
  assert.equal(getRes.status, 200);
  const studio = await apiData(getRes);
  assert.equal(studio.config.configVersion, 1);

  // Update design: switch to REPLY keyboard, try disabling /start (must remain locked!)
  const commands = studio.config.botCommands.map((c: { command: string; enabled: boolean }) =>
    c.command === 'start' || c.command === 'policy' ? { ...c, enabled: false } : c,
  );
  const patchRes = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: 1,
      menuLayout: {
        keyboardType: 'REPLY',
        buttons: studio.config.menuLayout.buttons,
      },
      botCommands: commands,
    }),
  });
  assert.equal(patchRes.status, 200);
  const patched = await apiData(patchRes);
  assert.equal(patched.config.configVersion, 2);
  assert.equal(patched.config.menuLayout.keyboardType, 'REPLY');

  const startCmd = patched.config.botCommands.find((c: { command: string }) => c.command === 'start');
  const policyCmd = patched.config.botCommands.find(
    (c: { command: string }) => c.command === 'policy',
  );
  assert.equal(startCmd.enabled, true, '/start must never be disabled');
  assert.equal(startCmd.locked, true);
  assert.equal(policyCmd.enabled, false, 'optional /policy command can be disabled');
  assert.ok(capturedTgCalls.some((c) => c.method === 'setMyCommands'));

  // Stale expectedVersion: 1 must trigger 409 Conflict to protect concurrent admins
  const conflictRes = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: 1,
      welcomeMessage: { parseMode: 'HTML' },
    }),
  });
  assert.equal(conflictRes.status, 409);
});

test('2. Mandatory Join verifies real Telegram Bot Admin status and fails closed on incomplete or errored checks', async () => {
  // Invite-link only destination cannot verify bot admin
  const currentConfig = await getBotConfig();
  const patchInviteOnly = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: currentConfig!.configVersion,
      groupsAndChannels: {
        publicChannel: { inviteLink: 'https://t.me/+secretInviteOnly', chatId: '', username: '' },
      },
    }),
  });
  assert.equal(patchInviteOnly.status, 200);

  const verifyInviteRes = await fetch(`${baseUrl}/admin/bot/access/verify-admin`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
  });
  assert.equal(verifyInviteRes.status, 200);
  const inviteVerify = await apiData(verifyInviteRes);
  assert.equal(inviteVerify.status, 'FAILED');
  assert.equal(inviteVerify.channel.botIsAdmin, false);

  // Trying to enable requirePublicChannel with invite-link only is rejected
  const afterCfg = await BotConfig.findById('_ssoma_bot');
  const failEnable = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: afterCfg!.configVersion,
      customerAccess: { requireMandatoryJoin: true, requirePublicChannel: true },
    }),
  });
  assert.equal(failEnable.status, 400);

  // Configure valid channel username & enable mandatory join
  const patchChannelRes = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: afterCfg!.configVersion,
      groupsAndChannels: {
        publicChannel: {
          username: '@ssoma_official',
          title: 'SSoma Official Channel',
          inviteLink: 'https://t.me/ssoma_official',
        },
      },
      customerAccess: { requireMandatoryJoin: true, requirePublicChannel: true },
    }),
  });
  assert.equal(patchChannelRes.status, 200);

  // Non-admin bot -> verify FAIL
  mockChannelMemberStatus = 'member';
  const nonAdminRes = await fetch(`${baseUrl}/admin/bot/access/verify-admin`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
  });
  assert.equal((await apiData(nonAdminRes)).status, 'FAILED');

  // Actual admin bot -> verify VERIFIED
  mockChannelMemberStatus = 'administrator';
  const adminOkRes = await fetch(`${baseUrl}/admin/bot/access/verify-admin`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
  });
  const okVerify = await apiData(adminOkRes);
  assert.equal(okVerify.status, 'VERIFIED');
  assert.equal(okVerify.channel.botIsAdmin, true);

  // Customer not joined ('left') -> blocked by access-check
  mockCustomerMembership = 'left';
  const checkBody1 = JSON.stringify({ tgUserId: '500111', command: 'products', isStart: false });
  const checkLeft = await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', checkBody1, '500111'),
    body: checkBody1,
  });
  const checkLeftData = await apiData(checkLeft);
  assert.equal(checkLeftData.allowed, false);
  assert.equal(checkLeftData.reason, 'MANDATORY_JOIN_REQUIRED');

  // Telegram API verification error MUST fail closed (never bypass mandatory join)
  mockFailCustomerCheck = true;
  const checkErr = await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', checkBody1, '500111'),
    body: checkBody1,
  });
  assert.equal((await apiData(checkErr)).allowed, false);

  // Customer joins ('member') -> allowed cleanly
  mockFailCustomerCheck = false;
  mockCustomerMembership = 'member';
  const checkMember = await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', checkBody1, '500111'),
    body: checkBody1,
  });
  assert.equal((await apiData(checkMember)).allowed, true);
});

test('3. Update Cycle prompts existing users for /start without broadcasting, tracks unique completion, and auto-completes', async () => {
  // Disable mandatory join for clean cycle testing
  const cfg = await getBotConfig();
  await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: cfg!.configVersion,
      customerAccess: { requireMandatoryJoin: false, requirePublicChannel: false },
    }),
  });

  // Backdate 2 existing subscribers so both are eligible
  const yesterday = new Date(Date.now() - 86_400_000);
  await BotSubscriber.updateOne(
    { tgUserId: '500111' },
    { $set: { startedAt: yesterday, completedCycleRef: 0 } },
    { upsert: true },
  );
  await BotSubscriber.create({
    tgUserId: '500222',
    chatId: '500222',
    startedAt: yesterday,
    completedCycleRef: 0,
  });

  const beforeMsgCount = capturedTgCalls.filter((c) => c.method === 'sendMessage').length;

  const startRes = await fetch(`${baseUrl}/admin/bot/update-cycle/start`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ promptMessage: 'Please send /start to get the new menu.' }),
  });
  assert.equal(startRes.status, 201);
  const cycle = await apiData(startRes);
  assert.equal(cycle.status, 'ACTIVE');
  assert.equal(cycle.eligibleCount, 2);

  // CRITICAL: Starting an Update Cycle must NOT auto-broadcast sendMessage!
  const afterMsgCount = capturedTgCalls.filter((c) => c.method === 'sendMessage').length;
  assert.equal(afterMsgCount, beforeMsgCount);

  // Subscriber 500111 runs /orders -> blocked cleanly with UPDATE_CYCLE_RESTART_REQUIRED
  const ordBody = JSON.stringify({ tgUserId: '500111', command: 'orders', isStart: false });
  const ordCheck = await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', ordBody, '500111'),
    body: ordBody,
  });
  assert.equal((await apiData(ordCheck)).reason, 'UPDATE_CYCLE_RESTART_REQUIRED');

  // Subscriber 500111 runs /start TWICE -> increments restartedCount only ONCE
  const startBody500111 = JSON.stringify({ tgUserId: '500111', command: 'start', isStart: true });
  await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', startBody500111, '500111'),
    body: startBody500111,
  });
  await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', startBody500111, '500111'),
    body: startBody500111,
  });
  const midCycle = await UpdateCycle.findOne({ refNumber: cycle.refNumber });
  assert.equal(midCycle!.restartedCount, 1);

  // Subscriber 500111 now runs /orders -> allowed! Not prompted again!
  const ordOk = await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', ordBody, '500111'),
    body: ordBody,
  });
  assert.equal((await apiData(ordOk)).allowed, true);

  // Subscriber 500222 runs /start -> cycle automatically transitions to COMPLETED!
  const startBody500222 = JSON.stringify({ tgUserId: '500222', command: 'start', isStart: true });
  await fetch(`${baseUrl}/bot/customer/access-check`, {
    method: 'POST',
    headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', startBody500222, '500222'),
    body: startBody500222,
  });
  const finishedCycle = await UpdateCycle.findOne({ refNumber: cycle.refNumber });
  assert.equal(finishedCycle!.restartedCount, 2);
  assert.equal(finishedCycle!.status, 'COMPLETED');
});

test('4. Broadcast supports test send, 429 backoff retry, 403 block suppression, and truthful counters', async () => {
  // Send test broadcast to linked Super Admin TG ID 999000111
  const testRes = await fetch(`${baseUrl}/admin/bot/broadcasts/test`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'HTML',
      message: '<b>Test Broadcast</b> Hello Admin!',
      mediaType: 'NONE',
    }),
  });
  assert.equal(testRes.status, 200);
  const testJson = await apiData(testRes);
  assert.equal(testJson.recipientTgUserId, '999000111');

  // Create real broadcast targeting ALL_SUBSCRIBERS (500111, 500222, 999000111)
  // Trigger a temporary 429 backoff AND mark 500222 as blocked (403)
  mockBroadcast429Once = true;
  mockBroadcastBlockedUser = '500222';

  const bcRes = await fetch(`${baseUrl}/admin/bot/broadcasts`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'HTML',
      message: '<b>Weekend Promo!</b> Save 20% across catalog.',
      mediaType: 'NONE',
      audience: 'ALL_SUBSCRIBERS',
    }),
  });
  assert.equal(bcRes.status, 202);
  const bcData = await apiData(bcRes);
  assert.equal(bcData.totalRecipients, 3);

  // Wait cleanly for the background broadcast dispatcher to complete all 3 deliveries
  let doneJob = await BroadcastJob.findOne({ jobCode: bcData.jobCode });
  for (let i = 0; i < 60 && doneJob && doneJob.status !== 'COMPLETED' && doneJob.status !== 'FAILED'; i++) {
    await new Promise((r) => setTimeout(r, 75));
    doneJob = await BroadcastJob.findOne({ jobCode: bcData.jobCode });
  }
  assert.ok(doneJob);
  assert.equal(doneJob.status, 'COMPLETED');
  assert.equal(doneJob.acceptedByTelegramCount, 2); // 999000111 + 500111 succeeded (with 429 retry!)
  assert.equal(doneJob.failedCount, 1); // 500222 failed with 403
  assert.equal(doneJob.pendingCount, 0);

  // 500222 must now be marked isBlockedByUser=true so future broadcasts exclude them
  const blockedSub = await BotSubscriber.findOne({ tgUserId: '500222' });
  assert.equal(blockedSub?.isBlockedByUser, true);

  const bcDocCount = await BroadcastJob.countDocuments({ jobCode: bcData.jobCode });
  assert.equal(bcDocCount, 1);
});

test('5. Mandatory Group and Updates Channel stay strictly separated with independent connection tests', async () => {
  const current = await getBotConfig();
  const patchRes = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: current.configVersion,
      groupsAndChannels: {
        publicGroup: {
          chatId: '-100100200',
          username: '@ssoma_group',
          title: 'SSoma Community Group',
          inviteLink: 'https://t.me/ssoma_group',
        },
      },
      updatesChannel: {
        enabled: true,
        chatId: '-100300400',
        username: '@ssoma_updates',
        title: 'SSoma Updates Channel',
        inviteLink: 'https://t.me/ssoma_updates',
        autoAnnounceNewProducts: true,
        autoAnnounceRestock: true,
        autoAnnounceSoldOut: true,
        autoAnnouncePromotions: true,
        autoPublishCatalogAfterSync: true,
        catalogHeaderTitle: '📦 Available Products',
      },
      purchaseNotifications: {
        enabled: true,
        usePublicGroup: true,
        targetChatId: '',
      },
    }),
  });
  assert.equal(patchRes.status, 200);
  const patched = await apiData(patchRes);
  assert.equal(patched.config.groupsAndChannels.publicGroup.chatId, '-100100200');
  assert.equal(patched.config.updatesChannel.chatId, '-100300400');
  assert.equal(patched.config.updatesChannel.enabled, true);
  assert.equal(patched.config.purchaseNotifications.enabled, true);

  // Independent Mandatory Group connection test checks -100100200
  mockChannelMemberStatus = 'administrator';
  const groupTestRes = await fetch(`${baseUrl}/admin/bot/group/test`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1' },
  });
  assert.equal(groupTestRes.status, 200);
  const groupTest = await apiData(groupTestRes);
  assert.equal(groupTest.ok, true);
  assert.equal(groupTest.detail.chatId, '-100100200');

  // Independent Updates Channel connection test checks -100300400 (NOT the group!)
  const channelTestRes = await fetch(`${baseUrl}/admin/bot/channel/test`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1' },
  });
  assert.equal(channelTestRes.status, 200);
  const channelTest = await apiData(channelTestRes);
  assert.equal(channelTest.ok, true);
  assert.equal(channelTest.detail.chatId, '-100300400');

  // Runtime bot config exposes Updates Channel join URL for the customer bot "Latest Updates" button
  const runtimeRes = await fetch(`${baseUrl}/bot/studio/config`, {
    headers: signedBotHeaders('GET', '/api/v1/bot/studio/config'),
  });
  assert.equal(runtimeRes.status, 200);
  const runtimeCfg = await apiData(runtimeRes);
  assert.equal(runtimeCfg.updatesChannel.enabled, true);
  assert.equal(runtimeCfg.updatesChannel.joinUrl, 'https://t.me/ssoma_updates');
});

test('6. Updates Channel announces new products, deduplicates stock alerts, formats Available Products catalog, and publishes custom posts', async () => {
  await Category.create([
    { name: 'AI Subscriptions', slug: 'ai-subs', sortOrder: 1, isPublished: true, isActive: true, telegramVisible: true },
    { name: 'Design & Video', slug: 'design-video', sortOrder: 2, isPublished: true, isActive: true, telegramVisible: true },
  ]);

  const capcut = await Product.create({
    name: 'CapCut Pro 30 Day',
    slug: 'capcut-pro-30-day',
    shortDescription: 'Full CapCut Pro cloud editing & templates',
    description: 'Full CapCut Pro access with instant activation.',
    image: 'https://cdn.ssoma.store/images/capcut.jpg',
    imageUrl: 'https://cdn.ssoma.store/images/capcut.jpg',
    categorySlug: 'design-video',
    providerName: 'GG Soma',
    price: 380,
    currency: 'USD',
    stockCount: 15,
    isAvailable: true,
    stockStatus: 'IN_STOCK',
    availability: 'IN_STOCK',
    deliveryType: 'READY_ACCOUNT',
    source: 'SUPPLIER',
    isActive: true,
    isPublished: true,
    telegramVisible: true,
    visibleOnTelegram: true,
  });

  await Product.create({
    name: 'Grok Plus 12M',
    slug: 'grok-plus-12m',
    shortDescription: 'Annual Grok Plus subscription',
    description: 'Annual Grok Plus subscription.',
    categorySlug: 'ai-subs',
    providerName: 'GG Soma',
    price: 5831,
    currency: 'USDT',
    stockCount: 4,
    isAvailable: true,
    stockStatus: 'IN_STOCK',
    availability: 'IN_STOCK',
    deliveryType: 'LINK',
    source: 'SUPPLIER',
    isActive: true,
    isPublished: true,
    telegramVisible: true,
    visibleOnTelegram: true,
  });

  // Out-of-stock product must NEVER appear in the Available Products channel catalog
  await Product.create({
    name: 'Sold Out Secret Product',
    slug: 'sold-out-secret',
    shortDescription: 'Currently zero stock',
    description: 'Currently zero stock.',
    categorySlug: 'ai-subs',
    providerName: 'GG Soma',
    price: 999,
    currency: 'USD',
    stockCount: 0,
    isAvailable: false,
    stockStatus: 'OUT_OF_STOCK',
    availability: 'OUT_OF_STOCK',
    deliveryType: 'COUPON',
    source: 'SUPPLIER',
    isActive: true,
    isPublished: true,
    telegramVisible: true,
    visibleOnTelegram: true,
  });

  // 1. New product channel announcement sends sendPhoto with deep-link Buy Now button to -100300400
  const callsBeforeNew = capturedTgCalls.length;
  const ann1 = await announceNewProductToChannel(String(capcut._id));
  assert.equal(ann1.sent, true);
  const newPostCall = capturedTgCalls.slice(callsBeforeNew).find((c) => c.method === 'sendPhoto');
  assert.ok(newPostCall, 'Expected sendPhoto for new product with HTTPS image');
  assert.equal(String(newPostCall.payload.chat_id), '-100300400');
  assert.ok(String(newPostCall.payload.caption).includes('CapCut Pro 30 Day'));
  assert.ok(String(newPostCall.payload.caption).includes('$3.80'));
  assert.ok(
    JSON.stringify(newPostCall.payload.reply_markup).includes(`https://t.me/ssoma_test_bot?start=prd_${String(capcut._id)}`),
  );

  // Duplicate new-product announcement is strictly suppressed
  const annDup = await announceNewProductToChannel(String(capcut._id));
  assert.equal(annDup.sent, false);
  assert.equal(annDup.reason, 'already_announced');

  // 2. Stock transition announcements (SOLD_OUT -> duplicate suppressed -> RESTOCK)
  const sold1 = await announceStockChangeToChannel(String(capcut._id), 'SOLD_OUT');
  assert.equal(sold1.sent, true);
  const soldDup = await announceStockChangeToChannel(String(capcut._id), 'SOLD_OUT');
  assert.equal(soldDup.sent, false);
  assert.equal(soldDup.reason, 'duplicate_stock_state_suppressed');
  const restock1 = await announceStockChangeToChannel(String(capcut._id), 'RESTOCK');
  assert.equal(restock1.sent, true);

  // 3. Available Products catalog preview includes ONLY real in-stock items & formats USD + USDT
  const previewRes = await fetch(`${baseUrl}/admin/bot/channel/catalog-preview`, {
    headers: { Authorization: 'Bearer token_admin_1' },
  });
  assert.equal(previewRes.status, 200);
  const preview = await apiData(previewRes);
  assert.equal(preview.totalProducts, 2);
  assert.equal(preview.categoryCount, 2);
  const fullPreviewText = preview.messages.join('\n');
  assert.ok(fullPreviewText.includes('CapCut Pro 30 Day'));
  assert.ok(fullPreviewText.includes('$3.80'));
  assert.ok(fullPreviewText.includes('Grok Plus 12M'));
  assert.ok(fullPreviewText.includes('58.31 USDT'));
  assert.equal(fullPreviewText.includes('Sold Out Secret Product'), false);
  for (const msg of preview.messages as string[]) {
    assert.ok(msg.length <= 4096, 'Each catalog chunk must respect Telegram 4096-char limit');
  }

  // 4. Publish Available Products catalog to Updates Channel (-100300400)
  const callsBeforeCat = capturedTgCalls.length;
  const pubRes = await fetch(`${baseUrl}/admin/bot/channel/catalog/publish`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(pubRes.status, 200);
  const pubData = await apiData(pubRes);
  assert.equal(pubData.totalProducts, 2);
  const catSent = capturedTgCalls
    .slice(callsBeforeCat)
    .filter((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === '-100300400');
  assert.ok(catSent.length >= 1);
  assert.ok(String(catSent[0]!.payload.text).includes('Available Products'));

  // 5. Custom admin channel announcement with image & inline button
  const callsBeforeCustom = capturedTgCalls.length;
  const customRes = await fetch(`${baseUrl}/admin/bot/channel/announce`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'HTML',
      message: '<b>Flash Offer!</b> New AI subscriptions restocked today.',
      mediaType: 'PHOTO',
      mediaUrl: 'https://cdn.ssoma.store/images/promo.jpg',
      buttons: [{ text: 'Open Store', url: 'https://t.me/ssoma_test_bot' }],
    }),
  });
  assert.equal(customRes.status, 201);
  const customCall = capturedTgCalls
    .slice(callsBeforeCustom)
    .find((c) => c.method === 'sendPhoto' && String(c.payload.chat_id) === '-100300400');
  assert.ok(customCall);
  assert.ok(String(customCall.payload.caption).includes('Flash Offer!'));
});

test('7. Group Purchase Notifications fire ONLY after verified payment, mask customer identity, hide secrets, and prevent duplicates', async () => {
  const readyProd = await Product.create({
    name: 'Coursera Premium 1Y',
    slug: 'coursera-premium-1y',
    shortDescription: 'Verified Coursera account',
    description: 'Verified Coursera account.',
    categorySlug: 'ai-subs',
    providerName: 'Coursera Direct',
    price: 160,
    currency: 'USD',
    stockCount: 2,
    manualStock: ['coursera.user@example.com | SECRET_PASS_DO_NOT_LEAK_999'],
    isAvailable: true,
    stockStatus: 'IN_STOCK',
    availability: 'IN_STOCK',
    deliveryType: 'READY_ACCOUNT',
    source: 'MANUAL',
    isActive: true,
    isPublished: true,
    telegramVisible: true,
    visibleOnTelegram: true,
  });

  // 1. Login-free Telegram customer creates order via bot endpoint (never visits website!)
  const tgBuyerHeaders = (method: string, path: string, body: string) => ({
    ...signedBotHeaders(method, path, body, '88990077'),
    'X-SSoma-Telegram-Username': 'abdi_buyer',
    'X-SSoma-Telegram-First-Name': 'Abdi',
    'X-SSoma-Telegram-Chat-Type': 'private',
  });

  const orderBody = JSON.stringify({
    productIdOrSlug: String(readyProd._id),
    quantity: 1,
    paymentMethod: 'EVC_PLUS',
    idempotencyKey: 'tg_eco_order_001',
  });
  const orderRes = await fetch(`${baseUrl}/bot/customer/orders`, {
    method: 'POST',
    headers: tgBuyerHeaders('POST', '/api/v1/bot/customer/orders', orderBody),
    body: orderBody,
  });
  assert.equal(orderRes.status, 201);
  const order = await apiData(orderRes);

  // Pending order MUST NOT trigger a group purchase notification
  const pendingAttempt = await publishPurchaseNotificationForOrder(order.orderCode);
  assert.equal(pendingAttempt.sent, false);
  assert.ok(pendingAttempt.reason?.startsWith('order_not_confirmed'));

  // 2. Initiate EVC payment + submit customer claim
  const initBody = JSON.stringify({ orderCode: order.orderCode, method: 'EVC_PLUS' });
  const initRes = await fetch(`${baseUrl}/bot/customer/payments/initiate`, {
    method: 'POST',
    headers: tgBuyerHeaders('POST', '/api/v1/bot/customer/payments/initiate', initBody),
    body: initBody,
  });
  assert.equal(initRes.status, 200);
  const initData = await apiData(initRes);
  const paymentCode = initData.payment.paymentCode as string;

  const claimBody = JSON.stringify({
    orderCode: order.orderCode,
    reference: 'EVC99881122',
    payerPhone: '0615001122',
  });
  const claimRes = await fetch(`${baseUrl}/bot/customer/payments/claim`, {
    method: 'POST',
    headers: tgBuyerHeaders('POST', '/api/v1/bot/customer/payments/claim', claimBody),
    body: claimBody,
  });
  assert.equal(claimRes.status, 200);

  // 3. Admin verifies payment -> triggers private fulfillment AND automatic Group Purchase Notification
  const callsBeforeApprove = capturedTgCalls.length;
  const reviewRes = await fetch(`${baseUrl}/admin/payments/${encodeURIComponent(paymentCode)}/review`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision: 'APPROVE', reviewNote: 'Verified EVC receipt' }),
  });
  assert.equal(reviewRes.status, 200);

  // Allow fire-and-forget async notification hook to complete cleanly
  let notifLog = await TelegramAnnouncementLog.findOne({
    type: 'PURCHASE_NOTIFICATION',
    orderCode: order.orderCode,
    status: 'COMPLETED',
  });
  for (let i = 0; i < 30 && !notifLog; i++) {
    await new Promise((r) => setTimeout(r, 40));
    notifLog = await TelegramAnnouncementLog.findOne({
      type: 'PURCHASE_NOTIFICATION',
      orderCode: order.orderCode,
      status: 'COMPLETED',
    });
  }
  assert.ok(notifLog, 'Expected COMPLETED PURCHASE_NOTIFICATION log after payment verification');
  assert.equal(notifLog.targetChatId, '-100100200');

  const groupAlertCall = capturedTgCalls
    .slice(callsBeforeApprove)
    .find((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === '-100100200');
  assert.ok(groupAlertCall, 'Expected group purchase notification sent to Mandatory Group -100100200');
  const alertText = String(groupAlertCall.payload.text);
  assert.ok(alertText.includes('New Purchase!'));
  assert.ok(alertText.includes('Coursera Direct'));
  assert.ok(alertText.includes('Coursera Premium 1Y'));
  assert.ok(alertText.includes(order.orderCode));
  assert.ok(alertText.includes('$1.60'));
  // Privacy & security invariants: raw username and private password must NEVER appear in the group!
  assert.equal(alertText.includes('@abdi_buyer'), false, 'Customer handle must be masked');
  assert.ok(alertText.includes('@ab'), 'Masked customer identifier should retain safe prefix');
  assert.equal(
    alertText.includes('SECRET_PASS_DO_NOT_LEAK_999'),
    false,
    'Private delivery credentials must NEVER leak into group purchase notifications',
  );

  // Confirm idempotent deduplication prevents duplicate notifications for the same order
  const dupNotif = await publishPurchaseNotificationForOrder(order.orderCode);
  assert.equal(dupNotif.sent, false);
  assert.equal(dupNotif.reason, 'already_notified');

  // Confirm customer still receives private credential via private delivery endpoint
  const delivPath = `/api/v1/bot/customer/orders/${encodeURIComponent(order.orderCode)}/delivery`;
  const delivRes = await fetch(`${baseUrl}/bot/customer/orders/${encodeURIComponent(order.orderCode)}/delivery`, {
    headers: tgBuyerHeaders('GET', delivPath, ''),
  });
  assert.equal(delivRes.status, 200);
  const delivData = await apiData(delivRes);
  assert.ok(JSON.stringify(delivData.delivery).includes('SECRET_PASS_DO_NOT_LEAK_999'));

  // Confirm admin test purchase notification endpoint works cleanly
  const testNotifRes = await fetch(`${baseUrl}/admin/bot/purchase-notifications/test`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(testNotifRes.status, 200);
  const testNotif = await apiData(testNotifRes);
  assert.equal(testNotif.targetChatId, '-100100200');

  const finalOrder = await Order.findOne({ orderCode: order.orderCode });
  assert.equal(finalOrder?.status, 'DELIVERED');
  const finalPayment = await Payment.findOne({ paymentCode });
  assert.equal(finalPayment?.status, 'COMPLETED');
});

test('8. Dual Mandatory Group AND Updates Channel membership enforces BOTH destinations independently (group-only fails, channel-only fails, restricted is_member respected, both succeeds)', async () => {
  const cfg = await getBotConfig();
  // Enable BOTH mandatory group (-100100200) and mandatory channel (resolved from updatesChannel -100300400)
  const enableRes = await fetch(`${baseUrl}/admin/bot/config`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token_admin_1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: cfg.configVersion,
      customerAccess: {
        requirePublicGroup: true,
        requirePublicChannel: true,
      },
    }),
  });
  assert.equal(enableRes.status, 200);
  const enabledData = await apiData(enableRes);
  // Master gate auto-activates when Group/Channel membership toggles are enabled
  assert.equal(enabledData.config.customerAccess.requireMandatoryJoin, true);
  assert.equal(enabledData.config.customerAccess.requirePublicGroup, true);
  assert.equal(enabledData.config.customerAccess.requirePublicChannel, true);

  const checkAccess = async (tgId: string, command = 'products') => {
    const body = JSON.stringify({
      tgUserId: tgId,
      username: 'dual_tester',
      firstName: 'Dual',
      command,
      isStart: command === 'start',
    });
    const res = await fetch(`${baseUrl}/bot/customer/access-check`, {
      method: 'POST',
      headers: signedBotHeaders('POST', '/api/v1/bot/customer/access-check', body, tgId),
      body,
    });
    assert.equal(res.status, 200);
    return apiData(res);
  };

  try {
    // 1. Neither joined (left + left) -> DENIED, both listed in missing
    mockCustomerStatusByChat = {
      '-100100200': { status: 'left' },
      '-100300400': { status: 'left' },
    };
    const neither = await checkAccess('7007001', 'start');
    assert.equal(neither.allowed, false);
    assert.equal(neither.mandatoryJoin.requireGroup, true);
    assert.equal(neither.mandatoryJoin.requireChannel, true);
    assert.equal(neither.mandatoryJoin.missing.length, 2);

    // 2. Group ONLY (member in group, left in channel) -> DENIED, channel missing
    mockCustomerStatusByChat = {
      '-100100200': { status: 'member' },
      '-100300400': { status: 'left' },
    };
    const groupOnly = await checkAccess('7007001', 'products');
    assert.equal(groupOnly.allowed, false);
    assert.equal(groupOnly.mandatoryJoin.missing.length, 1);
    assert.equal(groupOnly.mandatoryJoin.missing[0].kind, 'channel');
    assert.equal(
      groupOnly.mandatoryJoin.requirements.find((r: { kind: string }) => r.kind === 'group')?.joined,
      true,
    );
    assert.equal(
      groupOnly.mandatoryJoin.requirements.find((r: { kind: string }) => r.kind === 'channel')?.joined,
      false,
    );

    // 3. Channel ONLY (kicked in group, administrator in channel) -> DENIED, group missing
    mockCustomerStatusByChat = {
      '-100100200': { status: 'kicked' },
      '-100300400': { status: 'administrator' },
    };
    const channelOnly = await checkAccess('7007001', 'orders');
    assert.equal(channelOnly.allowed, false);
    assert.equal(channelOnly.mandatoryJoin.missing.length, 1);
    assert.equal(channelOnly.mandatoryJoin.missing[0].kind, 'group');

    // 4. Restricted with is_member: false in group + creator in channel -> DENIED
    mockCustomerStatusByChat = {
      '-100100200': { status: 'restricted', is_member: false },
      '-100300400': { status: 'creator' },
    };
    const restrictedOut = await checkAccess('7007001', 'products');
    assert.equal(restrictedOut.allowed, false);
    assert.equal(restrictedOut.mandatoryJoin.missing[0].kind, 'group');

    // 5. Restricted with is_member: true in group + creator in channel -> ALLOWED
    mockCustomerStatusByChat = {
      '-100100200': { status: 'restricted', is_member: true },
      '-100300400': { status: 'creator' },
    };
    const restrictedIn = await checkAccess('7007001', 'products');
    assert.equal(restrictedIn.allowed, true);
    assert.equal(restrictedIn.mandatoryJoin.allVerified, true);

    // 6. Both joined (member + member) -> ALLOWED
    mockCustomerStatusByChat = {
      '-100100200': { status: 'member' },
      '-100300400': { status: 'member' },
    };
    const bothJoined = await checkAccess('7007001', 'orders');
    assert.equal(bothJoined.allowed, true);

    // 7. Telegram API failure on channel fails closed even if group is valid
    mockCustomerStatusByChat = {
      '-100100200': { status: 'member' },
      '-100300400': { status: 'member', fail: true },
    };
    const apiErr = await checkAccess('7007001', 'products');
    assert.equal(apiErr.allowed, false);
    assert.equal(apiErr.mandatoryJoin.missing[0].status, 'verification_error');

    // 8. User leaves group later -> access revoked immediately on next protected check
    mockCustomerStatusByChat = {
      '-100100200': { status: 'left' },
      '-100300400': { status: 'member' },
    };
    const leftLater = await checkAccess('7007001', 'orders');
    assert.equal(leftLater.allowed, false);
    assert.equal(leftLater.mandatoryJoin.missing[0].kind, 'group');

    // Verify zero duplicate subscriber or customer accounts were created across all 8 checks
    const subCount = await BotSubscriber.countDocuments({ tgUserId: '7007001' });
    const userCount = await User.countDocuments({ telegramUserId: '7007001' });
    assert.equal(subCount, 1);
    assert.equal(userCount, 1);
  } finally {
    mockCustomerStatusByChat = null;
  }
});
