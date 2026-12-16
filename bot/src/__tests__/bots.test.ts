import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { Telegram } from 'telegraf';
import type { Update } from 'telegraf/types';
import { BackendApiError, SsomaBackendClient } from '../apiClient.js';
import { createCustomerBot } from '../customerBot.js';
import { createAdminBot } from '../adminBot.js';
import { botEnv, isValidBotSharedSecret } from '../config.js';
import { buildTelegramProductViewCallback, isTelegramSafeButtonUrl } from '../formatters.js';

const SHARED_SECRET = 'bot_test_hmac_secret_64_chars_0123456789abcdef0123456789abcdef';
const approvedPayments: string[] = [];

interface CapturedTelegramCall {
  method: string;
  payload: Record<string, unknown>;
}

let activeBucket: CapturedTelegramCall[] = [];
Telegram.prototype.callApi = (async (
  method: string,
  payload: Record<string, unknown>,
) => {
  activeBucket.push({ method, payload: payload ?? {} });
  if (method === 'answerCallbackQuery') return true;
  return {
    message_id: activeBucket.length,
    date: Math.floor(Date.now() / 1000),
    chat: { id: Number(payload?.chat_id ?? 1), type: 'private' },
    text: String(payload?.text ?? ''),
  };
}) as typeof Telegram.prototype.callApi;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const mockBackendFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const fullUrl = new URL(String(input));
  const urlPath = `${fullUrl.pathname}${fullUrl.search}`;
  const method = (init?.method ?? 'GET').toUpperCase();
  const rawBody = init?.body ? String(init.body) : '';
  const headers = new Headers(init?.headers);

  const ts = headers.get('x-ssoma-bot-timestamp') ?? '';
  const sig = headers.get('x-ssoma-bot-signature') ?? '';
  const tgUserId = headers.get('x-ssoma-telegram-user-id') ?? '';
  const chatType = headers.get('x-ssoma-telegram-chat-type') ?? 'private';

  // Verify cryptographic HMAC-SHA256 signature on every bot request
  const bodyHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');
  const expectedSig = createHmac('sha256', SHARED_SECRET)
    .update(`${ts}.${method}.${urlPath}.${bodyHash}`, 'utf8')
    .digest('hex');

  if (sig !== expectedSig) {
    return jsonResponse(401, {
      success: false,
      error: { code: 'INVALID_BOT_SIGNATURE', message: 'Invalid signature' },
    });
  }

  if (urlPath.startsWith('/api/v1/catalog/products?')) {
    return jsonResponse(200, {
      success: true,
      data: {
        items: [
          {
            id: 'prod_1',
            name: 'Spotify Premium 3M',
            slug: 'spotify-3m',
            shortDescription: '3 Months Voucher',
            description: 'Ad-free music',
            benefits: ['Instant voucher'],
            price: 1450,
            currency: 'USD',
            availability: 'IN_STOCK',
            deliveryType: 'COUPON',
            minQuantity: 1,
            maxQuantity: 5,
          },
        ],
        total: 1,
        page: 1,
        limit: 6,
        hasMore: false,
      },
    });
  }

  if (urlPath === '/api/v1/bot/customer/link' && method === 'POST') {
    const parsed = JSON.parse(rawBody) as { token: string };
    if (parsed.token !== 'valid_one_time_link_token_123') {
      return jsonResponse(401, {
        success: false,
        error: { code: 'LINK_TOKEN_INVALID_OR_EXPIRED', message: 'Expired or used token' },
      });
    }
    return jsonResponse(200, {
      success: true,
      data: { linked: true, email: 'customer@ssoma.store', role: 'CUSTOMER' },
    });
  }

  if (urlPath === '/api/v1/bot/customer/orders/SSM-20261208-ABCD/delivery') {
    if (chatType !== 'private') {
      return jsonResponse(403, {
        success: false,
        error: { code: 'UNSAFE_TELEGRAM_CHAT', message: 'Private chat required' },
      });
    }
    return jsonResponse(200, {
      success: true,
      data: {
        orderCode: 'SSM-20261208-ABCD',
        productName: 'ChatGPT Plus',
        deliveryType: 'READY_ACCOUNT',
        delivery: {
          payload: { email: 'user@seat.example', password: 'ProtectedPassword!1' },
          instructions: 'Sign in privately.',
        },
      },
    });
  }

  // Admin Bot RBAC check (only tgUserId === '777000' or '999000111' is authorized)
  if (urlPath === '/api/v1/bot/admin/enroll' && method === 'POST') {
    const parsed = JSON.parse(rawBody) as { token: string; tgUserId: string };
    if (parsed.token !== 'superadmin_enroll_token_999000111' || parsed.tgUserId !== '999000111') {
      return jsonResponse(403, {
        success: false,
        error: { code: 'ADMIN_ENROLLMENT_FORBIDDEN', message: 'Enrollment denied' },
      });
    }
    return jsonResponse(200, {
      success: true,
      data: {
        linked: true,
        tgUserId: '999000111',
        email: 'owner@ssoma.store',
        role: 'SUPER_ADMIN',
        isAdminAllowed: true,
      },
    });
  }

  if (urlPath.startsWith('/api/v1/bot/admin/')) {
    if (tgUserId !== '777000' && tgUserId !== '999000111') {
      return jsonResponse(403, {
        success: false,
        error: { code: 'ADMIN_BOT_FORBIDDEN', message: 'Unauthorized Telegram user' },
      });
    }

    if (urlPath === '/api/v1/bot/admin/me') {
      return jsonResponse(200, {
        success: true,
        data: {
          clerkUserId: 'user_superadmin_1',
          role: 'SUPER_ADMIN',
          tgUserId,
        },
      });
    }

    if (urlPath === '/api/v1/bot/admin/overview') {
      return jsonResponse(200, {
        success: true,
        data: {
          metrics: {
            grossRevenueMinor: 12500,
            netRevenueMinor: 12500,
            totalOrders: 6,
            pendingPayments: 1,
            completedOrders: 5,
            failedOrders: 0,
            customerCount: 4,
            availableProducts: 8,
          },
        },
      });
    }

    if (urlPath === '/api/v1/bot/admin/payments/EVC-990011/review' && method === 'POST') {
      approvedPayments.push('EVC-990011');
      return jsonResponse(200, {
        success: true,
        data: {
          paymentCode: 'EVC-990011',
          orderCode: 'SSM-20261208-9900',
          status: 'COMPLETED',
        },
      });
    }
  }

  return jsonResponse(404, {
    success: false,
    error: { code: 'NOT_FOUND', message: 'Not found' },
  });
}) as typeof fetch;

test('1. Customer Bot handles /start, /products, /link, and blocks group-chat credential leaks', async () => {
  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: mockBackendFetch,
  });
  const bot = createCustomerBot('123456:TEST_CUSTOMER_TOKEN', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  // /start
  await bot.handleUpdate({
    update_id: 1,
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 5001, type: 'private', first_name: 'Ali' },
      from: { id: 5001, is_bot: false, first_name: 'Ali', username: 'ali_user' },
      text: '/start',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('SSoma — Digital Products'));

  // /products
  await bot.handleUpdate({
    update_id: 2,
    message: {
      message_id: 2,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 5001, type: 'private', first_name: 'Ali' },
      from: { id: 5001, is_bot: false, first_name: 'Ali' },
      text: '/products',
      entities: [{ offset: 0, length: 9, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('Spotify Premium 3M'));

  // /link with valid single-use token
  await bot.handleUpdate({
    update_id: 3,
    message: {
      message_id: 3,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 5001, type: 'private', first_name: 'Ali' },
      from: { id: 5001, is_bot: false, first_name: 'Ali' },
      text: '/link valid_one_time_link_token_123',
      entities: [{ offset: 0, length: 5, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('Account Linked'));

  // Group-chat /delivery MUST be blocked without exposing credentials
  await bot.handleUpdate({
    update_id: 4,
    message: {
      message_id: 4,
      date: Math.floor(Date.now() / 1000),
      chat: { id: -100999, type: 'supergroup', title: 'Public Group' },
      from: { id: 5001, is_bot: false, first_name: 'Ali' },
      text: '/delivery SSM-20261208-ABCD',
      entities: [{ offset: 0, length: 9, type: 'bot_command' }],
    },
  } as Update);
  const groupReply = String(calls.at(-1)?.payload.text);
  assert.ok(groupReply.includes('Security Restriction'));
  assert.equal(groupReply.includes('ProtectedPassword!1'), false);

  // Private 1-on-1 /delivery succeeds with protect_content: true
  await bot.handleUpdate({
    update_id: 5,
    message: {
      message_id: 5,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 5001, type: 'private', first_name: 'Ali' },
      from: { id: 5001, is_bot: false, first_name: 'Ali' },
      text: '/delivery SSM-20261208-ABCD',
      entities: [{ offset: 0, length: 9, type: 'bot_command' }],
    },
  } as Update);
  const privCall = calls.at(-1)!;
  assert.ok(String(privCall.payload.text).includes('ProtectedPassword!1'));
  assert.equal(privCall.payload.protect_content, true);
});

test('2. Admin Bot blocks unauthorized users and enforces two-step confirmation for payment approval', async () => {
  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: mockBackendFetch,
  });
  const adminBot = createAdminBot('654321:TEST_ADMIN_TOKEN', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  // Unauthorized Telegram user (even with username "admin") is denied!
  await adminBot.handleUpdate({
    update_id: 10,
    message: {
      message_id: 10,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 6666, type: 'private', first_name: 'Intruder' },
      from: { id: 6666, is_bot: false, first_name: 'Intruder', username: 'admin' },
      text: '/dashboard',
      entities: [{ offset: 0, length: 10, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('Access Denied'));

  // Authorized Admin ID 777000 views live dashboard metrics
  await adminBot.handleUpdate({
    update_id: 11,
    message: {
      message_id: 11,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 777000, type: 'private', first_name: 'Owner' },
      from: { id: 777000, is_bot: false, first_name: 'Owner' },
      text: '/dashboard',
      entities: [{ offset: 0, length: 10, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('$125.00'));

  // Step 1: Admin clicks "Approve Payment" -> asks confirmation with nonce!
  await adminBot.handleUpdate({
    update_id: 12,
    callback_query: {
      id: 'cb_1',
      from: { id: 777000, is_bot: false, first_name: 'Owner' },
      chat_instance: 'ci_1',
      message: {
        message_id: 12,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 777000, type: 'private', first_name: 'Owner' },
        text: 'Payment Review',
      },
      data: 'adm:pay_ask:APPROVE:EVC-990011',
    },
  } as Update);

  assert.equal(approvedPayments.length, 0, 'Must not approve before explicit Step 2 confirmation');
  const confirmPrompt = calls.at(-1)!;
  assert.ok(String(confirmPrompt.payload.text).includes('Confirm Sensitive Action'));

  const markup = confirmPrompt.payload.reply_markup as {
    inline_keyboard: Array<Array<{ callback_data: string }>>;
  };
  const confirmCallbackData = markup.inline_keyboard[0]![0]!.callback_data;
  assert.match(confirmCallbackData, /^adm:pay_confirm:[0-9a-f]+$/);

  // Step 2: Admin confirms -> executes backend approval
  await adminBot.handleUpdate({
    update_id: 13,
    callback_query: {
      id: 'cb_2',
      from: { id: 777000, is_bot: false, first_name: 'Owner' },
      chat_instance: 'ci_1',
      message: {
        message_id: 13,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 777000, type: 'private', first_name: 'Owner' },
        text: 'Confirm prompt',
      },
      data: confirmCallbackData,
    },
  } as Update);

  assert.deepEqual(approvedPayments, ['EVC-990011']);
  assert.ok(String(calls.at(-1)?.payload.text).includes('COMPLETED'));
});

test('3. SsomaBackendClient rejects missing/placeholder BOT_BACKEND_SHARED_SECRET and validates /api/v1/bot/health handshake', async () => {
  assert.equal(isValidBotSharedSecret(''), false);
  assert.equal(isValidBotSharedSecret('replace_with_64_char_random_hex_shared_secret'), false);

  const unconfiguredClient = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: '',
    fetch: mockBackendFetch,
  });

  await assert.rejects(
    () => unconfiguredClient.verifyBackendAuth(),
    (err: unknown) =>
      err instanceof Error &&
      err.message.includes('BOT_BACKEND_SHARED_SECRET'),
  );

  const validClient = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal/api/v1/',
    sharedSecret: SHARED_SECRET,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, '/api/v1/bot/health');
      const headers = new Headers(init?.headers);
      const ts = headers.get('x-ssoma-bot-timestamp') ?? '';
      const sig = headers.get('x-ssoma-bot-signature') ?? '';
      const bodyHash = createHash('sha256').update('', 'utf8').digest('hex');
      const expected = createHmac('sha256', SHARED_SECRET)
        .update(`${ts}.GET./api/v1/bot/health.${bodyHash}`, 'utf8')
        .digest('hex');
      assert.equal(sig, expected);
      return jsonResponse(200, {
        success: true,
        data: { authenticated: true, database: 'connected' },
      });
    }) as typeof fetch,
  });

  const authStatus = await validClient.verifyBackendAuth();
  assert.equal(authStatus.reachable, true);
  assert.equal(authStatus.authenticated, true);
  assert.equal(authStatus.database, 'connected');
});

test('4. Admin Bot supports verified /link enrollment and blocks unauthorized /link attempts', async () => {
  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: mockBackendFetch,
  });
  const adminBot = createAdminBot('654321:TEST_ADMIN_TOKEN', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  // Unauthorized user tries /link with customer/invalid token
  await adminBot.handleUpdate({
    update_id: 20,
    message: {
      message_id: 20,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 9999, type: 'private', first_name: 'Random' },
      from: { id: 9999, is_bot: false, first_name: 'Random', username: 'admin' },
      text: '/link customer_token_attempt',
      entities: [{ offset: 0, length: 5, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('Access Denied'));

  // Authorized owner Telegram ID 999000111 enrolls via /link with bound SUPER_ADMIN token
  await adminBot.handleUpdate({
    update_id: 21,
    message: {
      message_id: 21,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 999000111, type: 'private', first_name: 'Owner' },
      from: { id: 999000111, is_bot: false, first_name: 'Owner' },
      text: '/link superadmin_enroll_token_999000111',
      entities: [{ offset: 0, length: 5, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('Admin Bot Enrollment Verified'));
  assert.ok(String(calls.at(-1)?.payload.text).includes('SUPER_ADMIN'));

  // /whoami shows verified SUPER_ADMIN role
  await adminBot.handleUpdate({
    update_id: 22,
    message: {
      message_id: 22,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 999000111, type: 'private', first_name: 'Owner' },
      from: { id: 999000111, is_bot: false, first_name: 'Owner' },
      text: '/whoami',
      entities: [{ offset: 0, length: 7, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('SUPER_ADMIN'));
});

test('5. Customer Bot syncs live products and answers EN/SO questions, typos, comparisons, stock, and delivery updates', async () => {
  type SimProd = {
    id: string;
    name: string;
    slug: string;
    shortDescription: string;
    description: string;
    benefits: string[];
    features: string[];
    categorySlug: string;
    providerName: string;
    price: number;
    compareAtPrice?: number;
    currency: string;
    availability: 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK';
    deliveryType: 'LINK' | 'COUPON' | 'READY_ACCOUNT';
    deliveryInstructions: string;
    minQuantity: number;
    maxQuantity: number;
  };

  let dynamicVersion = 'v1';
  let dynamicProducts: SimProd[] = [
    {
      id: 'p_gpt',
      name: 'ChatGPT Plus — 1 Month Digital Access',
      slug: 'chatgpt-plus-1-month',
      shortDescription: 'Flagship AI reasoning and file analysis',
      description: '30-day access to flagship AI models and coding workflows.',
      benefits: ['Priority access', 'Advanced coding & writing'],
      features: ['30-Day Validity'],
      categorySlug: 'ai-productivity',
      providerName: 'OpenAI',
      price: 2200,
      compareAtPrice: 2500,
      currency: 'USD',
      availability: 'IN_STOCK',
      deliveryType: 'READY_ACCOUNT',
      deliveryInstructions: 'Sign in using encrypted credentials delivered in your vault.',
      minQuantity: 1,
      maxQuantity: 5,
    },
    {
      id: 'p_canva',
      name: 'Canva Pro Team Activation — 1 Year',
      slug: 'canva-pro-1-year-link',
      shortDescription: 'Design templates and Brand Kit',
      description: 'Design social posts, posters, and brand kits via invite link.',
      benefits: ['Background remover', '100M+ templates'],
      features: ['12-Month Access'],
      categorySlug: 'creative-design',
      providerName: 'Canva',
      price: 1900,
      currency: 'USD',
      availability: 'IN_STOCK',
      deliveryType: 'LINK',
      deliveryInstructions: 'Open the invite link while logged into Canva.',
      minQuantity: 1,
      maxQuantity: 5,
    },
    {
      id: 'p_psn',
      name: 'PlayStation Store $25 Gift Card',
      slug: 'psn-25-usd-gift-card',
      shortDescription: 'PSN Wallet Top-Up Code',
      description: 'Redeemable US PSN voucher.',
      benefits: ['12-digit PSN code'],
      features: ['US Region'],
      categorySlug: 'gaming-gift-cards',
      providerName: 'PlayStation',
      price: 2650,
      currency: 'USD',
      availability: 'OUT_OF_STOCK',
      deliveryType: 'COUPON',
      deliveryInstructions: 'Redeem code in PlayStation Store.',
      minQuantity: 1,
      maxQuantity: 3,
    },
  ];

  const liveSyncFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const fullUrl = new URL(String(input));
    const urlPath = `${fullUrl.pathname}${fullUrl.search}`;
    const method = (init?.method ?? 'GET').toUpperCase();
    const rawBody = init?.body ? String(init.body) : '';
    const headers = new Headers(init?.headers);
    const ts = headers.get('x-ssoma-bot-timestamp') ?? '';
    const sig = headers.get('x-ssoma-bot-signature') ?? '';
    const bodyHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');
    const expectedSig = createHmac('sha256', SHARED_SECRET)
      .update(`${ts}.${method}.${urlPath}.${bodyHash}`, 'utf8')
      .digest('hex');
    if (sig !== expectedSig) {
      return jsonResponse(401, { success: false, error: { code: 'INVALID_SIG', message: 'Bad sig' } });
    }

    if (fullUrl.pathname === '/api/v1/bot/catalog/products') {
      const known = fullUrl.searchParams.get('knownVersion');
      if (known && known === dynamicVersion) {
        return jsonResponse(200, {
          success: true,
          data: { unchanged: true, version: dynamicVersion, syncedAt: new Date().toISOString(), products: [], categories: [], support: {} },
        });
      }
      return jsonResponse(200, {
        success: true,
        data: {
          unchanged: false,
          version: dynamicVersion,
          syncedAt: new Date().toISOString(),
          products: dynamicProducts,
          categories: [{ name: 'AI & Productivity', slug: 'ai-productivity', description: '', productCount: 1 }],
          support: { supportEmail: 'support@ssoma.store', supportTelegram: '@SSomaSupport', enabledPaymentMethods: ['EVC_PLUS', 'BINANCE'] },
        },
      });
    }
    return mockBackendFetch(input, init);
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: liveSyncFetch,
  });
  const customerBot = createCustomerBot('123456:TEST_TOKEN', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  const ask = async (id: number, text: string) => {
    await customerBot.handleUpdate({
      update_id: id,
      message: {
        message_id: id,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9001, type: 'private', first_name: 'Amina' },
        from: { id: 9001, is_bot: false, first_name: 'Amina' },
        text,
      },
    } as Update);
    return String(calls.at(-1)?.payload.text ?? '');
  };

  // 1. All available products
  const allReply = await ask(101, 'What available products do you sell?');
  assert.ok(allReply.includes('ChatGPT Plus'));
  assert.ok(allReply.includes('$22.00'));
  assert.ok(allReply.includes('Canva Pro'));

  // 2. Specific product price with typo tolerance
  const typoReply = await ask(102, 'how much is chtagpt?');
  assert.ok(typoReply.includes('ChatGPT Plus'));
  assert.ok(typoReply.includes('$22.00'));
  assert.ok(typoReply.includes('/products/chatgpt-plus-1-month'));

  // 3. Compare two products
  const cmpReply = await ask(103, 'Compare ChatGPT Plus and Canva Pro');
  assert.ok(cmpReply.includes('Live Product Comparison'));
  assert.ok(cmpReply.includes('ChatGPT Plus'));
  assert.ok(cmpReply.includes('Canva Pro'));
  assert.ok(cmpReply.includes('$22.00'));
  assert.ok(cmpReply.includes('$19.00'));

  // 4. Stock availability check (Out of Stock item clearly flagged)
  const stockReply = await ask(104, 'Is PlayStation gift card in stock?');
  assert.ok(stockReply.includes('PlayStation Store $25 Gift Card'));
  assert.ok(stockReply.includes('Out of Stock'));

  // 5. Delivery & redemption instructions
  const delivReply = await ask(105, 'How is Canva Pro delivered and redeemed?');
  assert.ok(delivReply.includes('Direct Activation Link'));
  assert.ok(delivReply.includes('Open the invite link while logged into Canva.'));

  // 6. Somali natural question & recommendation
  const somaliReply = await ask(106, 'Isbarbar dhig ChatGPT Plus iyo Canva Pro');
  assert.ok(somaliReply.includes('Isbarbardhigga Alaabta'));
  assert.ok(somaliReply.includes('Qiimaha'));

  // 7. Unknown item must NOT fabricate fake products
  const unknownReply = await ask(107, 'Do you sell Xbox Ultimate 99?');
  assert.ok(unknownReply.includes('could not find'));

  // 8. Admin updates product price & removes another -> bot reflects live immediately!
  dynamicVersion = 'v2';
  dynamicProducts = [
    { ...dynamicProducts[0]!, price: 2400 },
    ...dynamicProducts.slice(2),
  ];

  const afterUpdate = await ask(108, 'ChatGPT imisa weeye?');
  assert.ok(afterUpdate.includes('$24.00'), 'Updated backend price must reflect automatically');
  const removedAfterUpdate = await ask(109, 'Canva Pro price?');
  assert.ok(
    removedAfterUpdate.includes('could not find'),
    'Unpublished/deleted product must no longer be recommended',
  );
});

test('6. Customer Bot enforces dynamic Studio menu (Reply keyboard), Mandatory Join, Update Cycle /start, and command toggles', async () => {
  let joinVerified = false;
  let updateCyclePending = true;
  let keyboardType: 'INLINE' | 'REPLY' = 'REPLY';

  const studioFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const fullUrl = new URL(String(input));
    const urlPath = `${fullUrl.pathname}${fullUrl.search}`;
    const rawBody = init?.body ? String(init.body) : '';
    const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

    if (urlPath === '/api/v1/bot/studio/config') {
      return jsonResponse(200, {
        success: true,
        data: {
          configVersion: 3,
          identity: { botFirstName: 'SSoma VIP Store', botUsername: '@ssoma_vip_bot' },
          menuLayout: {
            keyboardType,
            buttons: [
              {
                id: 'btn_products',
                label: 'Browse Catalog',
                labelSo: 'Daawo Alaabta',
                emoji: '🛍️',
                actionType: 'PRODUCTS',
                row: 0,
                order: 0,
                visible: true,
                section: 'main_menu',
              },
              {
                id: 'btn_help',
                label: 'Support',
                emoji: '🛟',
                actionType: 'HELP',
                row: 0,
                order: 1,
                visible: true,
                section: 'main_menu',
              },
            ],
          },
          productBrowsing: {
            browseMethod: 'CATEGORIES_FIRST',
            categoriesPerRow: 2,
            productsPerPage: 4,
            categoryOrder: ['design', 'ai'],
            showDescription: true,
            showStockStatus: true,
            showDeliveryType: true,
            purchaseButtonLabel: 'Order Now',
          },
          welcomeMessage: {
            parseMode: 'HTML',
            defaultLanguage: 'en',
            enabledLanguages: ['en', 'so', 'ar'],
            messages: {
              en: '<b>Hello {first_name}</b> — Welcome to <b>{store_name}</b>!',
              so: '<b>Haye {first_name}</b> — Ku soo dhowow {store_name}!',
              ar: '<b>مرحبا {first_name}</b>',
            },
          },
          botCommands: [
            { command: 'start', description: 'Start', enabled: true, visibleInMenu: true, locked: true },
            { command: 'link', description: 'Link', enabled: true, visibleInMenu: true, locked: true },
            { command: 'policy', description: 'Policy', enabled: false, visibleInMenu: false, locked: false },
          ],
          helpAndPolicy: {
            helpText: { en: 'Contact VIP desk', so: 'La xidhiidh', ar: 'الدعم' },
            policyText: { en: 'Private only', so: 'Gaar ah', ar: 'خاص' },
          },
          customerAccess: {
            requireMandatoryJoin: true,
            requirePublicGroup: false,
            requirePublicChannel: true,
          },
        },
      });
    }

    if (urlPath === '/api/v1/bot/customer/access-check') {
      if (!joinVerified) {
        return jsonResponse(200, {
          success: true,
          data: {
            allowed: false,
            reason: 'MANDATORY_JOIN_REQUIRED',
            language: 'en',
            mandatoryJoin: {
              required: true,
              missing: [
                {
                  kind: 'channel',
                  title: 'SSoma Official Channel',
                  joinUrl: 'https://t.me/ssoma_official',
                  status: 'left',
                },
              ],
            },
            updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
          },
        });
      }

      if (updateCyclePending && parsed.isStart !== true) {
        return jsonResponse(200, {
          success: true,
          data: {
            allowed: false,
            reason: 'UPDATE_CYCLE_RESTART_REQUIRED',
            language: 'en',
            mandatoryJoin: { required: false, missing: [] },
            updateCycle: {
              active: true,
              refNumber: 2,
              needsRestart: true,
              promptMessage: 'Tap /start now to load the latest v3 menu.',
            },
          },
        });
      }

      if (parsed.isStart === true) {
        updateCyclePending = false;
      }

      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 2, needsRestart: false, promptMessage: '' },
        },
      });
    }

    if (urlPath === '/api/v1/catalog/categories') {
      return jsonResponse(200, {
        success: true,
        data: [
          { name: 'AI Subscriptions', slug: 'ai', description: 'AI tools', productCount: 3 },
          { name: 'Design Suites', slug: 'design', description: 'Design apps', productCount: 2 },
        ],
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: studioFetch,
  });
  const studioBot = createCustomerBot('999999:TEST_STUDIO_TOKEN', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  // 1. User not joined -> /start shows Mandatory Join prompt with Channel link + Verify button
  await studioBot.handleUpdate({
    update_id: 201,
    message: {
      message_id: 201,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 8801, type: 'private', first_name: 'Zara' },
      from: { id: 8801, is_bot: false, first_name: 'Zara' },
      text: '/start',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  } as Update);
  const joinMsg = calls.at(-1)!;
  assert.ok(String(joinMsg.payload.text).includes('SSoma Official Channel'));
  assert.equal(
    JSON.stringify(joinMsg.payload.reply_markup).includes('access:verify'),
    true,
  );

  // 2. User joins channel and presses Verify Membership -> enters welcome with dynamic Reply Keyboard + {store_name}
  joinVerified = true;
  await studioBot.handleUpdate({
    update_id: 202,
    callback_query: {
      id: 'cb_verify_1',
      from: { id: 8801, is_bot: false, first_name: 'Zara' },
      message: {
        message_id: 201,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 8801, type: 'private' },
      },
      chat_instance: 'ci_1',
      data: 'access:verify',
    },
  } as Update);
  // Wait: verify alone didn't clear updateCyclePending because /start wasn't sent yet — let's verify Update Cycle prompt!
  await studioBot.handleUpdate({
    update_id: 203,
    message: {
      message_id: 203,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 8801, type: 'private', first_name: 'Zara' },
      from: { id: 8801, is_bot: false, first_name: 'Zara' },
      text: '/products',
      entities: [{ offset: 0, length: 9, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('Tap /start now'));

  // 3. Disabled command /policy is blocked cleanly even after /start
  await studioBot.handleUpdate({
    update_id: 204,
    message: {
      message_id: 204,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 8801, type: 'private', first_name: 'Zara' },
      from: { id: 8801, is_bot: false, first_name: 'Zara' },
      text: '/start',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  } as Update);
  const welcomeCall = calls.at(-1)!;
  assert.ok(String(welcomeCall.payload.text).includes('Hello Zara'));
  assert.ok(String(welcomeCall.payload.text).includes('SSoma VIP Store'));
  assert.ok('keyboard' in (welcomeCall.payload.reply_markup as Record<string, unknown>));

  await studioBot.handleUpdate({
    update_id: 205,
    message: {
      message_id: 205,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 8801, type: 'private', first_name: 'Zara' },
      from: { id: 8801, is_bot: false, first_name: 'Zara' },
      text: '/policy',
      entities: [{ offset: 0, length: 7, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.at(-1)?.payload.text).includes('currently disabled'));

  // 4. Tapping Reply button "🛍️ Browse Catalog" respects CATEGORIES_FIRST + custom categoryOrder ('design' before 'ai')
  await studioBot.handleUpdate({
    update_id: 206,
    message: {
      message_id: 206,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 8801, type: 'private', first_name: 'Zara' },
      from: { id: 8801, is_bot: false, first_name: 'Zara' },
      text: '🛍️ Browse Catalog',
    },
  } as Update);
  const catKeyboardJson = JSON.stringify(calls.at(-1)?.payload.reply_markup);
  const designIdx = catKeyboardJson.indexOf('Design Suites');
  const aiIdx = catKeyboardJson.indexOf('AI Subscriptions');
  assert.ok(designIdx > 0 && aiIdx > 0 && designIdx < aiIdx, 'Categories must follow custom order');
  void keyboardType;
});

test('Customer Bot GG Soma catalog sync sends photos, unwraps HTML chunked descriptions, and paginates providers', async () => {
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const longHtmlBody =
    '<blockquote><tg-emoji emoji-id="9001">⚡</tg-emoji> <b>Claude Pro</b></blockquote>' +
    `<p>${'Reliable unlimited priority access. '.repeat(35)}</p>` +
    '<script>alert(1)</script>';

  const syncFetch: typeof fetch = (async (input: string | URL | Request) => {
    const fullUrl = new URL(String(input));
    const urlPath = `${fullUrl.pathname}${fullUrl.search}`;

    if (urlPath.startsWith('/api/v1/bot/catalog/list')) {
      return jsonResponse(200, {
        success: true,
        data: {
          items: [
            {
              id: 'prod_long_img',
              name: 'Claude Pro Plan',
              slug: 'claude-pro-plan',
              shortDescription: 'Priority workspace',
              description: longHtmlBody,
              descriptionFormat: 'HTML',
              instructions: 'Redeem in web settings.',
              benefits: ['Fast', 'Priority'],
              image: 'https://cdn.example.com/claude.png',
              providerName: 'AI Suites',
              price: 2000,
              currency: 'USD',
              availability: 'IN_STOCK',
              stockCount: 7,
              durationDays: 30,
              warrantyEnabled: true,
              warrantyDays: 30,
              deliveryType: 'COUPON',
              minQuantity: 1,
              maxQuantity: 5,
            },
          ],
          providers: [
            { key: 'ai-suites', name: 'AI Suites', count: 5 },
            { key: 'design-tools', name: 'Design Tools', count: 3 },
          ],
          total: 1,
          page: 1,
          limit: 8,
          hasMore: false,
        },
      });
    }

    if (urlPath === '/api/v1/bot/catalog/products/prod_long_img') {
      return jsonResponse(200, {
        success: true,
        data: {
          id: 'prod_long_img',
          name: 'Claude Pro Plan',
          slug: 'claude-pro-plan',
          shortDescription: 'Priority workspace',
          description: longHtmlBody,
          descriptionFormat: 'HTML',
          instructions: 'Redeem in web settings.',
          benefits: ['Fast', 'Priority'],
          image: 'https://cdn.example.com/claude.png',
          providerName: 'AI Suites',
          price: 2000,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 7,
          durationDays: 30,
          warrantyEnabled: true,
          warrantyDays: 30,
          deliveryType: 'COUPON',
          minQuantity: 1,
          maxQuantity: 5,
        },
      });
    }

    if (urlPath === '/api/v1/bot/catalog/products/prod_local_img') {
      return jsonResponse(200, {
        success: true,
        data: {
          id: 'prod_local_img',
          name: 'Uploaded Media Product',
          slug: 'uploaded-media-product',
          shortDescription: 'Uses local server upload',
          description: 'Clean local image test',
          descriptionFormat: 'TEXT',
          image: '/uploads/products/test_1x1.png',
          price: 999,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 4,
          deliveryType: 'LINK',
          minQuantity: 1,
          maxQuantity: 2,
        },
      });
    }

    if (urlPath === '/api/v1/bot/media/products/test_1x1.png') {
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }

    if (urlPath === '/api/v1/bot/studio/config') {
      return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
    if (urlPath === '/api/v1/bot/catalog/products' || urlPath === '/api/v1/catalog/categories') {
      const cats = [
        { name: 'AI Suites', slug: 'ai-suites', description: 'AI tools', productCount: 5 },
        { name: 'Design Tools', slug: 'design-tools', description: 'Design apps', productCount: 3 },
      ];
      if (urlPath === '/api/v1/catalog/categories') {
        return jsonResponse(200, { success: true, data: cats });
      }
      return jsonResponse(200, {
        success: true,
        data: {
          fingerprint: 'test_fp_sync_1',
          updatedAt: new Date().toISOString(),
          count: 1,
          categories: cats,
          providers: [
            { key: 'ai-suites', name: 'AI Suites', count: 5 },
            { key: 'design-tools', name: 'Design Tools', count: 3 },
          ],
          products: [
            {
              id: 'prod_long_img',
              name: 'Claude Pro Plan',
              slug: 'claude-pro-plan',
              shortDescription: 'Priority workspace',
              description: longHtmlBody,
              descriptionFormat: 'HTML',
              instructions: 'Redeem in web settings.',
              benefits: ['Fast', 'Priority'],
              image: 'https://cdn.example.com/claude.png',
              providerName: 'AI Suites',
              price: 2000,
              currency: 'USD',
              availability: 'IN_STOCK',
              stockCount: 7,
              durationDays: 30,
              warrantyEnabled: true,
              warrantyDays: 30,
              deliveryType: 'COUPON',
              minQuantity: 1,
              maxQuantity: 5,
            },
          ],
        },
      });
    }
    if (urlPath === '/api/v1/bot/customer/access-check') {
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: syncFetch,
  });
  const bot = createCustomerBot('999999:TEST_SYNC_BOT', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  // 1. Remote image URL + long HTML > 1024 caption triggers sendPhoto + follow-up formatted messages with Purchase keyboard
  await bot.handleUpdate({
    update_id: 301,
    callback_query: {
      id: 'cb_sync_1',
      from: { id: 9101, is_bot: false, first_name: 'Nadia' },
      message: {
        message_id: 301,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9101, type: 'private' },
      },
      chat_instance: 'ci_sync_1',
      data: 'prd:view:prod_long_img',
    },
  } as Update);

  const photoCall = calls.find((c) => c.method === 'sendPhoto');
  assert.ok(photoCall, 'Expected Telegram sendPhoto for product with remote HTTPS image');
  assert.equal(photoCall.payload.photo, 'https://cdn.example.com/claude.png');
  assert.ok(String(photoCall.payload.caption).includes('Claude Pro Plan'));
  assert.ok(String(photoCall.payload.caption).toLowerCase().includes('30 days warranty'));

  const msgCalls = calls.filter((c) => c.method === 'sendMessage');
  assert.ok(msgCalls.length >= 1, 'Expected follow-up description message beyond Telegram caption limit');
  const combinedHtml = msgCalls.map((m) => String(m.payload.text)).join('\n');
  assert.ok(combinedHtml.includes('<b>Claude Pro</b>'));
  assert.ok(!combinedHtml.includes('<tg-emoji'), 'Custom <tg-emoji> tags must be unwrapped');
  assert.ok(!combinedHtml.includes('<script'), 'Unsafe script tags must be stripped');
  assert.ok(
    JSON.stringify(msgCalls.at(-1)?.payload.reply_markup).includes('buy:select:prod_long_img'),
    'Simplified Buy Now button must appear on final detail message',
  );
  assert.ok(
    JSON.stringify(msgCalls.at(-1)?.payload.reply_markup).includes('Back to Products'),
    'Back to Products navigation button must appear on detail message',
  );

  // 2. Uploaded /uploads/products/... image fetches authenticated backend media & calls sendPhoto with binary source
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 302,
    callback_query: {
      id: 'cb_sync_2',
      from: { id: 9101, is_bot: false, first_name: 'Nadia' },
      message: {
        message_id: 302,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9101, type: 'private' },
      },
      chat_instance: 'ci_sync_2',
      data: 'prd:view:prod_local_img',
    },
  } as Update);

  const localPhotoCall = calls.find((c) => c.method === 'sendPhoto');
  assert.ok(localPhotoCall, 'Expected Telegram sendPhoto for locally uploaded product image');
  assert.equal(typeof localPhotoCall.payload.photo, 'object');

  // 3. Category & Provider navigation displays providers/categories inline keyboard
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 303,
    callback_query: {
      id: 'cb_sync_3',
      from: { id: 9101, is_bot: false, first_name: 'Nadia' },
      message: {
        message_id: 303,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9101, type: 'private' },
      },
      chat_instance: 'ci_sync_3',
      data: 'cat:categories:1',
    },
  } as Update);
  const provKeyboard = JSON.stringify(calls.at(-1)?.payload.reply_markup);
  assert.ok(provKeyboard.includes('AI Suites'));
  assert.ok(provKeyboard.includes('Design Tools'));
});

test('Customer Bot uses Telegram-filtered categories with icons and Back-to-Category detail navigation', async () => {
  const tgCatFetch: typeof fetch = (async (input: string | URL | Request) => {
    const fullUrl = new URL(String(input));
    const urlPath = `${fullUrl.pathname}${fullUrl.search}`;

    if (urlPath === '/api/v1/bot/catalog/categories') {
      return jsonResponse(200, {
        success: true,
        data: [
          {
            id: 'cat_1',
            name: 'AI Subscriptions',
            slug: 'ai-subscriptions',
            description: 'AI tools',
            icon: 'Sparkles',
            productCount: 4,
          },
          {
            id: 'cat_2',
            name: 'Design & Editing',
            slug: 'design-editing',
            description: 'Creative apps',
            icon: 'Palette',
            productCount: 2,
          },
        ],
      });
    }

    if (urlPath === '/api/v1/bot/catalog/products/prod_cat_detail') {
      return jsonResponse(200, {
        success: true,
        data: {
          id: 'prod_cat_detail',
          name: 'ChatGPT Plus',
          slug: 'chatgpt-plus',
          categorySlug: 'ai-subscriptions',
          shortDescription: 'AI assistant subscription',
          description: 'Full GPT-4o access',
          descriptionFormat: 'TEXT',
          image: 'https://cdn.example.com/gpt.png',
          price: 1999,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 9,
          deliveryType: 'READY_ACCOUNT',
          minQuantity: 1,
          maxQuantity: 3,
        },
      });
    }

    if (urlPath === '/api/v1/bot/customer/access-check') {
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: tgCatFetch,
  });
  const bot = createCustomerBot('999999:TEST_TG_CATS_BOT', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  await bot.handleUpdate({
    update_id: 401,
    callback_query: {
      id: 'cb_cat_menu',
      from: { id: 9201, is_bot: false, first_name: 'Omar' },
      message: {
        message_id: 401,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9201, type: 'private' },
      },
      chat_instance: 'ci_cat_1',
      data: 'cat:categories:1',
    },
  } as Update);
  const catMarkup = JSON.stringify(calls.at(-1)?.payload.reply_markup);
  assert.ok(catMarkup.includes('✨ AI Subscriptions (4)'));
  assert.ok(catMarkup.includes('🎨 Design & Editing (2)'));

  calls.length = 0;
  await bot.handleUpdate({
    update_id: 402,
    callback_query: {
      id: 'cb_prod_cat',
      from: { id: 9201, is_bot: false, first_name: 'Omar' },
      message: {
        message_id: 402,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9201, type: 'private' },
      },
      chat_instance: 'ci_cat_2',
      data: 'prd:view:prod_cat_detail',
    },
  } as Update);
  const detailCall = calls.find((c) => c.method === 'sendPhoto');
  assert.ok(detailCall, 'Expected sendPhoto for product with image');
  const detailMarkup = JSON.stringify(detailCall.payload.reply_markup);
  assert.ok(detailMarkup.includes('cat:filter:ai-subscriptions:1'), 'Back to Category link must preserve categorySlug');
  assert.ok(detailMarkup.includes('Buy Now'), 'Buy Now label must appear on detail inline keyboard');
});

test('9. Customer Bot prevents Telegram BUTTON_URL_INVALID on localhost WEBSITE_URL and avoids long-slug callback truncation', async () => {
  assert.equal(isTelegramSafeButtonUrl('http://localhost:3000/products/test'), false);
  assert.equal(isTelegramSafeButtonUrl('http://127.0.0.1:3000/dashboard'), false);
  assert.equal(isTelegramSafeButtonUrl('http://192.168.1.10/test'), false);
  assert.equal(isTelegramSafeButtonUrl('javascript:alert(1)'), false);
  assert.equal(isTelegramSafeButtonUrl('https://ssoma.store/products/test'), true);

  const longSlug = 'very-long-digital-subscription-product-slug-exceeding-forty-eight-characters-12345';
  const safeCb = buildTelegramProductViewCallback({ id: '69c99077a78e677a913e8878', slug: longSlug });
  assert.equal(safeCb, 'prd:view:69c99077a78e677a913e8878');
  assert.ok(Buffer.byteLength(safeCb, 'utf8') <= 64);

  // Enforce Telegram's real inline keyboard URL validation inside callApi during this test
  const prevCallApi = Telegram.prototype.callApi;
  const prevWebsiteUrl = botEnv.WEBSITE_URL;
  Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
    const markup = payload?.reply_markup as
      | { inline_keyboard?: Array<Array<{ url?: string }>> }
      | undefined;
    for (const row of markup?.inline_keyboard ?? []) {
      for (const btn of row) {
        if (btn.url && !isTelegramSafeButtonUrl(btn.url)) {
          const tgErr = new Error('400: Bad Request: BUTTON_URL_INVALID') as Error & {
            response?: { error_code: number; description: string };
          };
          tgErr.response = { error_code: 400, description: 'Bad Request: BUTTON_URL_INVALID' };
          throw tgErr;
        }
      }
    }
    return prevCallApi.call(Telegram.prototype, method as never, payload as never);
  }) as typeof Telegram.prototype.callApi;

  const detailFetch: typeof fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.pathname === '/api/v1/bot/catalog/products/69c99077a78e677a913e8878') {
      return jsonResponse(200, {
        success: true,
        data: {
          id: '69c99077a78e677a913e8878',
          name: 'Canva Pro 1 Month',
          slug: longSlug,
          shortDescription: 'Design pro access',
          description: 'Full Canva Pro subscription.',
          descriptionFormat: 'TEXT',
          price: 999,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 5,
          deliveryType: 'LINK',
          minQuantity: 1,
          maxQuantity: 5,
        },
      });
    }
    if (u.pathname === '/api/v1/bot/customer/access-check') {
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }
    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  try {
    // Case A: Localhost WEBSITE_URL must omit unsafe inline URL button & succeed cleanly
    botEnv.WEBSITE_URL = 'http://localhost:3000';
    const client = new SsomaBackendClient({
      baseUrl: 'http://ssoma-backend.internal',
      sharedSecret: SHARED_SECRET,
      fetch: detailFetch,
    });
    const bot = createCustomerBot('999999:TEST_LOCALHOST_URL', client);
    const calls: CapturedTelegramCall[] = [];
    activeBucket = calls;

    await bot.handleUpdate({
      update_id: 501,
      callback_query: {
        id: 'cb_loc_1',
        from: { id: 9301, is_bot: false, first_name: 'Sami' },
        message: {
          message_id: 501,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 9301, type: 'private' },
        },
        chat_instance: 'ci_loc_1',
        data: 'prd:view:69c99077a78e677a913e8878',
      },
    } as Update);

    const lastMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
    assert.ok(lastMsg, 'Product detail message must succeed without BUTTON_URL_INVALID');
    assert.ok(String(lastMsg.payload.text).includes('Canva Pro 1 Month'));
    assert.equal(String(lastMsg.payload.text).includes('Service is temporarily unavailable'), false);
    assert.equal(JSON.stringify(lastMsg.payload.reply_markup).includes('http://localhost:3000'), false);

    // Deposit/Checkout screen also succeeds cleanly under localhost WEBSITE_URL
    calls.length = 0;
    await bot.handleUpdate({
      update_id: 502,
      callback_query: {
        id: 'cb_loc_2',
        from: { id: 9301, is_bot: false, first_name: 'Sami' },
        message: {
          message_id: 502,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 9301, type: 'private' },
        },
        chat_instance: 'ci_loc_2',
        data: 'dep:info',
      },
    } as Update);
    const depMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
    assert.ok(depMsg && String(depMsg.payload.text).includes('Checkout'));
    assert.equal(JSON.stringify(depMsg.payload.reply_markup).includes('http://localhost:3000'), false);

    // Case B: Public HTTPS WEBSITE_URL enables optional Web Store inline URL button without BUTTON_URL_INVALID
    botEnv.WEBSITE_URL = 'https://ssoma.store';
    calls.length = 0;
    await bot.handleUpdate({
      update_id: 503,
      callback_query: {
        id: 'cb_pub_1',
        from: { id: 9301, is_bot: false, first_name: 'Sami' },
        message: {
          message_id: 503,
          date: Math.floor(Date.now() / 1000),
          chat: { id: 9301, type: 'private' },
        },
        chat_instance: 'ci_pub_1',
        data: 'dep:info',
      },
    } as Update);
    const pubMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
    assert.ok(
      JSON.stringify(pubMsg?.payload.reply_markup).includes('https://ssoma.store/dashboard'),
      'Public HTTPS WEBSITE_URL must render optional Open Web Store inline URL button',
    );
  } finally {
    Telegram.prototype.callApi = prevCallApi;
    botEnv.WEBSITE_URL = prevWebsiteUrl;
  }
});

test('10. SsomaBackendClient retries safe GET and idempotent POST with X-Request-Id, blocks blind POST retries, and reports traceable errors', async () => {
  let getAttempts = 0;
  let postNoIdempAttempts = 0;
  let orderIdempAttempts = 0;
  const seenOrderReqIds = new Set<string>();
  const seenOrderIdempKeys = new Set<string>();

  const flakyFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const headers = new Headers(init?.headers);
    const reqId = headers.get('x-request-id') ?? '';
    assert.ok(reqId.startsWith('tg_'), 'Every bot API request must send X-Request-Id');

    if (u.pathname === '/api/v1/bot/catalog/list') {
      getAttempts += 1;
      if (getAttempts === 1) {
        throw new TypeError('fetch failed');
      }
      return jsonResponse(200, {
        success: true,
        data: { items: [], total: 0, page: 1, limit: 6, hasMore: false },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/payments/claim') {
      postNoIdempAttempts += 1;
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    if (u.pathname === '/api/v1/bot/customer/orders') {
      orderIdempAttempts += 1;
      seenOrderReqIds.add(reqId);
      const idemp = headers.get('x-idempotency-key') ?? '';
      assert.ok(idemp.length > 5, 'Bot order creation must send X-Idempotency-Key header');
      seenOrderIdempKeys.add(idemp);
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    if (u.pathname === '/api/v1/bot/customer/access-check') {
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: flakyFetch,
    retryDelayMs: 1,
    maxRetries: 2,
  });

  // 1. Transient network failure on GET retries and succeeds
  const listRes = await client.request<{ items: unknown[] }>({
    method: 'GET',
    path: '/api/v1/bot/catalog/list?page=1',
  });
  assert.equal(getAttempts, 2);
  assert.deepEqual(listRes.items, []);

  // 2. Non-idempotent POST MUST NOT retry blindly on timeout
  await assert.rejects(
    () =>
      client.request({
        method: 'POST',
        path: '/api/v1/bot/customer/payments/claim',
        body: { orderCode: 'SSM-1' },
      }),
    (err: unknown) =>
      err instanceof BackendApiError &&
      err.code === 'NETWORK_TIMEOUT' &&
      Boolean(err.requestId?.startsWith('tg_')),
  );
  assert.equal(postNoIdempAttempts, 1, 'Non-idempotent POST must never retry automatically');

  // 3. Idempotent order creation retries with identical X-Idempotency-Key and surfaces helpful message + Ref ID
  const bot = createCustomerBot('999999:TEST_RETRY_BOT', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  await bot.handleUpdate({
    update_id: 601,
    callback_query: {
      id: 'cb_retry_1',
      from: { id: 9401, is_bot: false, first_name: 'Hana' },
      message: {
        message_id: 601,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 9401, type: 'private' },
      },
      chat_instance: 'ci_retry_1',
      data: 'buy:EVC_PLUS:prod_retry_1',
    },
  } as Update);

  assert.equal(orderIdempAttempts, 3, 'Idempotent order POST should attempt 1 initial + 2 retries');
  assert.equal(seenOrderIdempKeys.size, 1, 'All retries must reuse the exact same X-Idempotency-Key');
  assert.equal(seenOrderReqIds.size, 1, 'All retries must correlate under one X-Request-Id');

  const errReply = String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text ?? '');
  assert.ok(errReply.includes('timed out'), 'Customer must see specific timeout explanation');
  assert.ok(errReply.includes('/orders'), 'Customer must be advised to check /orders before retrying');
  assert.ok(errReply.includes('Ref: <code>tg_'), 'Customer error must include traceable Ref request ID');
  assert.equal(errReply.includes('Service is temporarily unavailable'), false);
});

test('11. Brand-new Telegram customer browses, purchases via Sifalo Pay, verifies, and receives private delivery without website login', async () => {
  const seenHeaders: Record<string, string>[] = [];

  const independentFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const headers = new Headers(init?.headers);

    if (u.pathname === '/api/v1/bot/customer/access-check') {
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/me') {
      seenHeaders.push({
        tgUserId: headers.get('x-ssoma-telegram-user-id') ?? '',
        tgChatId: headers.get('x-ssoma-telegram-chat-id') ?? '',
        tgUsername: headers.get('x-ssoma-telegram-username') ?? '',
        tgFirstName: headers.get('x-ssoma-telegram-first-name') ?? '',
      });
      return jsonResponse(200, {
        success: true,
        data: {
          clerkUserId: 'tg:9555',
          tgUserId: '9555',
          tgUsername: 'layla_tg',
          fullName: 'Layla',
          email: null,
          authSource: 'TELEGRAM',
          websiteLinked: false,
          registeredAt: '2026-12-11T10:00:00.000Z',
          orderCount: 0,
        },
      });
    }

    if (u.pathname === '/api/v1/bot/catalog/products/prod_direct_1') {
      return jsonResponse(200, {
        success: true,
        data: {
          id: 'prod_direct_1',
          name: 'ChatGPT Plus 1M',
          slug: 'chatgpt-plus-1m',
          shortDescription: 'Direct Telegram purchase item',
          description: 'Verified ChatGPT Plus subscription.',
          descriptionFormat: 'TEXT',
          price: 1500,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 10,
          deliveryType: 'READY_ACCOUNT',
          minQuantity: 1,
          maxQuantity: 3,
        },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/orders' && (init?.method ?? 'GET') === 'POST') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { paymentMethod?: string };
      assert.equal(parsed.paymentMethod, 'SIFALO_PAY');
      return jsonResponse(201, {
        success: true,
        data: {
          orderCode: 'SSM-20261211-TG01',
          productName: 'ChatGPT Plus 1M',
          amount: 1500,
          currency: 'USD',
        },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/payments/initiate') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { method?: string; sifaloGateway?: string };
      assert.equal(parsed.method, 'SIFALO_PAY');
      assert.equal(parsed.sifaloGateway, 'checkout');
      return jsonResponse(200, {
        success: true,
        data: {
          payment: { paymentCode: 'SIF-TG01', amount: 1500, currency: 'USD' },
          instructions: {
            mode: 'SIFALO_HOSTED_CHECKOUT',
            checkoutUrl: 'https://pay.sifalo.net/checkout/?key=TGKEY&token=TGTOK',
            steps: ['Complete payment on Sifalo Pay checkout.', 'Tap Verify Sifalo Payment here.'],
          },
        },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/payments/claim') {
      return jsonResponse(200, {
        success: true,
        data: { autoVerified: true, status: 'COMPLETED' },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/orders/SSM-20261211-TG01/delivery') {
      return jsonResponse(200, {
        success: true,
        data: {
          orderCode: 'SSM-20261211-TG01',
          productName: 'ChatGPT Plus 1M',
          deliveryType: 'READY_ACCOUNT',
          delivery: {
            items: { email: 'layla.seat@example.com', password: 'PrivateTelegramPassword!7' },
            instructions: 'Sign in privately.',
          },
        },
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: independentFetch,
  });
  const bot = createCustomerBot('999999:TEST_INDEP_TG', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  const user = { id: 9555, is_bot: false, first_name: 'Layla', username: 'layla_tg' };
  const chat = { id: 9555, type: 'private' as const, first_name: 'Layla' };

  // 1. /account shows active Telegram customer profile (never "Telegram Account Not Linked Yet")
  await bot.handleUpdate({
    update_id: 701,
    message: {
      message_id: 701,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: user,
      text: '/account',
      entities: [{ offset: 0, length: 8, type: 'bot_command' }],
    },
  } as Update);
  const accText = String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text ?? '');
  assert.ok(accText.includes('SSoma Telegram Customer Account'));
  assert.ok(accText.includes('9555'));
  assert.ok(accText.includes('@layla_tg'));
  assert.equal(accText.includes('Telegram Account Not Linked Yet'), false);
  assert.equal(seenHeaders[0]?.tgUserId, '9555');
  assert.equal(seenHeaders[0]?.tgUsername, 'layla_tg');

  // 2. Product detail displays clean Buy Now + Back to Products -> Payment Method Picker -> Order Confirmation
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 702,
    callback_query: {
      id: 'cb_ind_1',
      from: user,
      message: { message_id: 702, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ind',
      data: 'prd:view:prod_direct_1',
    },
  } as Update);
  const detailKb = JSON.stringify(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.reply_markup);
  assert.ok(detailKb.includes('buy:select:prod_direct_1'));
  assert.ok(detailKb.includes('Back to Products'));

  // 2b. Tapping Buy Now shows payment methods -> choosing Sifalo Pay opens Confirm Order summary
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 7021,
    callback_query: {
      id: 'cb_ind_pay_pick',
      from: user,
      message: { message_id: 7021, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ind',
      data: 'buy:select:prod_direct_1',
    },
  } as Update);
  const pickKb = JSON.stringify(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.reply_markup);
  assert.ok(pickKb.includes('buy:confirm:SIFALO_PAY:prod_direct_1'));

  calls.length = 0;
  await bot.handleUpdate({
    update_id: 7022,
    callback_query: {
      id: 'cb_ind_confirm',
      from: user,
      message: { message_id: 7022, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ind',
      data: 'buy:confirm:SIFALO_PAY:prod_direct_1',
    },
  } as Update);
  const confirmMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(confirmMsg.payload.text).includes('Confirm Your Order'));
  assert.ok(JSON.stringify(confirmMsg.payload.reply_markup).includes('buy:SIFALO_PAY:prod_direct_1'));

  // 3. Confirming Order creates order + hosted checkout link button + Verify button
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 703,
    callback_query: {
      id: 'cb_ind_2',
      from: user,
      message: { message_id: 703, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ind',
      data: 'buy:SIFALO_PAY:prod_direct_1',
    },
  } as Update);
  const buyCall = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(buyCall.payload.text).includes('SSM-20261211-TG01'));
  const buyKb = JSON.stringify(buyCall.payload.reply_markup);
  assert.ok(buyKb.includes('https://pay.sifalo.net/checkout/?key=TGKEY&token=TGTOK'));
  assert.ok(buyKb.includes('pay:claim:SIFALO_PAY:SSM-20261211-TG01'));

  // 4. Clicking Verify confirms payment and shows 1-tap Access Digital Delivery button
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 704,
    callback_query: {
      id: 'cb_ind_3',
      from: user,
      message: { message_id: 704, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ind',
      data: 'pay:claim:SIFALO_PAY:SSM-20261211-TG01',
    },
  } as Update);
  const verifyCall = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(verifyCall.payload.text).includes('Payment Verified!'));
  assert.ok(JSON.stringify(verifyCall.payload.reply_markup).includes('ord:delivery:SSM-20261211-TG01'));

  // 5. Clicking Access Digital Delivery returns READY_ACCOUNT privately with protect_content: true
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 705,
    callback_query: {
      id: 'cb_ind_4',
      from: user,
      message: { message_id: 705, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ind',
      data: 'ord:delivery:SSM-20261211-TG01',
    },
  } as Update);
  const delivCall = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(delivCall.payload.text).includes('PrivateTelegramPassword!7'));
  assert.equal(delivCall.payload.protect_content, true);
});

test('12. Channel deep-link (/start prd_<id>) enforces Mandatory Group join, resumes product view on Verify, and Latest Updates shows updates channel', async () => {
  let isGroupMember = false;

  const ecosystemFetch: typeof fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.pathname === '/api/v1/bot/studio/config') {
      return jsonResponse(200, {
        success: true,
        data: {
          configVersion: 9,
          identity: { botFirstName: 'SSoma Store Bot', botUsername: '@ssoma_store_bot' },
          menuLayout: {
            keyboardType: 'INLINE',
            buttons: [
              { id: 'b1', label: 'Browse Products', emoji: '🛍️', actionType: 'PRODUCTS', row: 0, order: 0, visible: true, section: 'main_menu' },
              { id: 'b2', label: 'Latest Updates', emoji: '📢', actionType: 'UPDATES', row: 1, order: 0, visible: true, section: 'main_menu' },
            ],
          },
          productBrowsing: {
            browseMethod: 'ALL_PRODUCTS',
            categoriesPerRow: 2,
            productsPerPage: 6,
            categoryOrder: [],
            showDescription: true,
            showStockStatus: true,
            showDeliveryType: true,
            purchaseButtonLabel: 'Buy Now',
          },
          welcomeMessage: {
            parseMode: 'HTML',
            defaultLanguage: 'en',
            enabledLanguages: ['en', 'so', 'ar'],
            messages: { en: '<b>Welcome {first_name}!</b>', so: '<b>Ku soo dhowow!</b>', ar: '<b>مرحبا</b>' },
          },
          botCommands: [
            { command: 'start', description: 'Start', enabled: true, visibleInMenu: true, locked: true },
            { command: 'updates', description: 'Updates', enabled: true, visibleInMenu: true, locked: false },
          ],
          helpAndPolicy: {
            helpText: { en: 'Support desk', so: 'Caawimo', ar: 'دعم' },
            policyText: { en: 'Policy', so: 'Shuruuc', ar: 'سياسة' },
          },
          customerAccess: {
            requireMandatoryJoin: true,
            requirePublicGroup: true,
            requirePublicChannel: false,
          },
          updatesChannel: {
            enabled: true,
            title: 'SSoma Updates & Restocks',
            username: '@ssoma_updates',
            joinUrl: 'https://t.me/ssoma_updates',
          },
        },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/access-check') {
      if (!isGroupMember) {
        return jsonResponse(200, {
          success: true,
          data: {
            allowed: false,
            reason: 'MANDATORY_JOIN_REQUIRED',
            language: 'en',
            mandatoryJoin: {
              required: true,
              missing: [
                {
                  kind: 'group',
                  title: 'SSoma Community Group',
                  joinUrl: 'https://t.me/ssoma_community',
                  status: 'left',
                },
              ],
            },
            updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
          },
        });
      }
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }

    if (u.pathname === '/api/v1/bot/catalog/products/prod_capcut_1') {
      return jsonResponse(200, {
        success: true,
        data: {
          id: 'prod_capcut_1',
          name: 'CapCut Pro 30 Day',
          slug: 'capcut-pro-30-day',
          shortDescription: 'Instant CapCut Pro seat',
          description: 'Full editing access.',
          price: 380,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 12,
          deliveryType: 'READY_ACCOUNT',
          categorySlug: 'design-video',
          image: 'https://cdn.ssoma.store/capcut.jpg',
        },
      });
    }

    if (u.pathname === '/api/v1/bot/catalog/products') {
      return jsonResponse(200, {
        success: true,
        data: {
          unchanged: false,
          version: 'v-eco-1',
          syncedAt: new Date().toISOString(),
          products: [
            {
              id: 'prod_capcut_1',
              name: 'CapCut Pro 30 Day',
              slug: 'capcut-pro-30-day',
              shortDescription: 'Instant CapCut Pro seat',
              description: 'Full editing access.',
              price: 380,
              currency: 'USD',
              availability: 'IN_STOCK',
              stockCount: 12,
              deliveryType: 'READY_ACCOUNT',
              categorySlug: 'design-video',
            },
          ],
          categories: [{ name: 'Design', slug: 'design-video', description: '', productCount: 1 }],
          support: { supportEmail: 'support@ssoma.store', supportTelegram: '@SSomaSupport', enabledPaymentMethods: ['EVC_PLUS', 'SIFALO_PAY'] },
        },
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: ecosystemFetch,
  });
  const bot = createCustomerBot('999999:TEST_ECO_TG', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  const user = { id: 778899, is_bot: false, first_name: 'Hassan', username: 'hassan_shop' };
  const chat = { id: 778899, type: 'private' as const, first_name: 'Hassan' };

  // 1. Customer opens channel deep-link (/start prd_prod_capcut_1) -> Mandatory Group Join prompt shown
  await bot.handleUpdate({
    update_id: 801,
    message: {
      message_id: 801,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: user,
      text: '/start prd_prod_capcut_1',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  } as Update);
  const gateMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(gateMsg.payload.text).includes('Join Required'));
  const gateKb = JSON.stringify(gateMsg.payload.reply_markup);
  assert.ok(gateKb.includes('https://t.me/ssoma_community'));
  assert.ok(gateKb.includes('access:verify'));

  // 2. Customer joins Mandatory Group and clicks Verify Membership -> auto-opens deep-linked product with sendPhoto!
  isGroupMember = true;
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 802,
    callback_query: {
      id: 'cb_eco_verify',
      from: user,
      message: { message_id: 802, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_eco',
      data: 'access:verify',
    },
  } as Update);
  const photoCall = calls.find((c) => c.method === 'sendPhoto');
  assert.ok(photoCall, 'Expected sendPhoto automatically opening deep-linked product after Verify Membership');
  assert.ok(String(photoCall.payload.caption).includes('CapCut Pro 30 Day'));
  assert.ok(String(photoCall.payload.caption).includes('$3.80'));
  assert.ok(JSON.stringify(photoCall.payload.reply_markup).includes('buy:select:prod_capcut_1'));
  assert.ok(JSON.stringify(photoCall.payload.reply_markup).includes('Back to Products'));

  // 2b. Tapping Buy Now offers enabled payment methods (EVC Plus & Sifalo Pay)
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 8021,
    callback_query: {
      id: 'cb_eco_buy_select',
      from: user,
      message: { message_id: 8021, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_eco',
      data: 'buy:select:prod_capcut_1',
    },
  } as Update);
  const ecoPickKb = JSON.stringify(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.reply_markup);
  assert.ok(ecoPickKb.includes('buy:confirm:SIFALO_PAY:prod_capcut_1'));
  assert.ok(ecoPickKb.includes('buy:confirm:EVC_PLUS:prod_capcut_1'));

  // 3. Customer taps Latest Updates -> shows live in-stock products + Updates Channel Join button
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 803,
    callback_query: {
      id: 'cb_eco_updates',
      from: user,
      message: { message_id: 803, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_eco',
      data: 'upd:info',
    },
  } as Update);
  const updMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(updMsg.payload.text).includes('Latest SSoma Store Updates'));
  assert.ok(String(updMsg.payload.text).includes('CapCut Pro 30 Day'));
  assert.ok(JSON.stringify(updMsg.payload.reply_markup).includes('https://t.me/ssoma_updates'));
});

test('13. Mandatory Group AND Updates Channel gate blocks group-only and channel-only users across all commands/purchases and unlocks when BOTH joined', async () => {
  let joinedGroup = false;
  let joinedChannel = false;

  const dualFetch: typeof fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.pathname === '/api/v1/bot/studio/config') {
      return jsonResponse(200, {
        success: true,
        data: {
          configVersion: 12,
          identity: { botFirstName: 'SSOMA Store Bot', botUsername: '@Dezaakir_bot' },
          menuLayout: {
            keyboardType: 'INLINE',
            buttons: [
              { id: 'b1', label: 'Browse Products', emoji: '🛍️', actionType: 'PRODUCTS', row: 0, order: 0, visible: true, section: 'main_menu' },
              { id: 'b2', label: 'My Orders', emoji: '📦', actionType: 'ORDERS', row: 0, order: 1, visible: true, section: 'main_menu' },
            ],
          },
          productBrowsing: {
            browseMethod: 'ALL_PRODUCTS',
            categoriesPerRow: 2,
            productsPerPage: 6,
            categoryOrder: [],
            showDescription: true,
            showStockStatus: true,
            showDeliveryType: true,
            purchaseButtonLabel: 'Buy Now',
          },
          welcomeMessage: {
            parseMode: 'HTML',
            defaultLanguage: 'en',
            enabledLanguages: ['en', 'so', 'ar'],
            messages: { en: '<b>Welcome to SSOMA, {first_name}!</b>', so: '<b>Ku soo dhowow!</b>', ar: '<b>مرحبا</b>' },
          },
          botCommands: [
            { command: 'start', description: 'Start', enabled: true, visibleInMenu: true, locked: true },
            { command: 'products', description: 'Products', enabled: true, visibleInMenu: true, locked: false },
            { command: 'orders', description: 'Orders', enabled: true, visibleInMenu: true, locked: false },
          ],
          helpAndPolicy: {
            helpText: { en: 'Support', so: 'Caawimo', ar: 'دعم' },
            policyText: { en: 'Policy', so: 'Shuruuc', ar: 'سياسة' },
          },
          customerAccess: {
            requireMandatoryJoin: true,
            requirePublicGroup: true,
            requirePublicChannel: true,
          },
        },
      });
    }

    if (u.pathname === '/api/v1/bot/customer/access-check') {
      const requirements = [
        {
          kind: 'group' as const,
          title: 'SSOMA Community',
          joinUrl: 'https://t.me/ssoma_community',
          joined: joinedGroup,
          status: joinedGroup ? 'member' : 'left',
        },
        {
          kind: 'channel' as const,
          title: 'SSOMA Updates',
          joinUrl: 'https://t.me/SSomaSupport',
          joined: joinedChannel,
          status: joinedChannel ? 'member' : 'left',
        },
      ];
      const missing = requirements.filter((r) => !r.joined).map(({ joined: _j, ...rest }) => rest);
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: missing.length === 0,
          reason: missing.length > 0 ? 'MANDATORY_JOIN_REQUIRED' : null,
          language: 'en',
          mandatoryJoin: {
            required: true,
            requireGroup: true,
            requireChannel: true,
            allVerified: missing.length === 0,
            requirements,
            missing,
          },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }

    if (u.pathname === '/api/v1/bot/catalog/list') {
      return jsonResponse(200, {
        success: true,
        data: {
          items: [
            {
              id: 'p_dual_1',
              name: 'Gemini Pro 1M',
              slug: 'gemini-pro-1m',
              price: 499,
              currency: 'USD',
              availability: 'IN_STOCK',
              stockCount: 8,
              deliveryType: 'READY_ACCOUNT',
            },
          ],
          total: 1,
          page: 1,
          limit: 6,
          hasMore: false,
        },
      });
    }

    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: dualFetch,
  });
  const bot = createCustomerBot('999999:TEST_DUAL_GATE', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;

  const user = { id: 665544, is_bot: false, first_name: 'Omar', username: 'omar_buyer' };
  const chat = { id: 665544, type: 'private' as const, first_name: 'Omar' };

  // 1. Initial /start with neither joined -> shows 🔒 Join Required with BOTH Join buttons + Verify Membership
  await bot.handleUpdate({
    update_id: 901,
    message: {
      message_id: 901,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: user,
      text: '/start',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  } as Update);
  const startMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  const startText = String(startMsg.payload.text);
  const startKb = JSON.stringify(startMsg.payload.reply_markup);
  assert.ok(startText.includes('🔒 <b>Join Required</b>'));
  assert.ok(startText.includes('join BOTH our Telegram community and updates channel'));
  assert.ok(startKb.includes('Join Community Group'));
  assert.ok(startKb.includes('https://t.me/ssoma_community'));
  assert.ok(startKb.includes('Join Updates Channel'));
  assert.ok(startKb.includes('https://t.me/SSomaSupport'));
  assert.ok(startKb.includes('Verify Membership'));

  // 2. Customer joins ONLY the Group and clicks Verify Membership -> STILL BLOCKED, indicates Updates Channel missing!
  joinedGroup = true;
  joinedChannel = false;
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 902,
    callback_query: {
      id: 'cb_dual_1',
      from: user,
      message: { message_id: 901, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_dual',
      data: 'access:verify',
    },
  } as Update);
  const groupOnlyMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  const groupOnlyText = String(groupOnlyMsg.payload.text);
  assert.ok(groupOnlyText.includes('✅ <b>Community Group</b>'));
  assert.ok(groupOnlyText.includes('❌ <b>Updates Channel</b>'));
  assert.ok(groupOnlyText.includes('Still needed:</b> Updates Channel'));
  assert.equal(groupOnlyText.includes('Welcome to SSOMA'), false);

  // 3. Attempting protected /products or buy action while channel is missing -> BLOCKED
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 903,
    callback_query: {
      id: 'cb_dual_buy',
      from: user,
      message: { message_id: 901, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_dual',
      data: 'buy:SIFALO_PAY:p_dual_1',
    },
  } as Update);
  assert.ok(String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text).includes('Join Required'));

  // 4. Customer joins ONLY the Channel (left group) and clicks Verify Membership -> STILL BLOCKED, indicates Community Group missing!
  joinedGroup = false;
  joinedChannel = true;
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 904,
    callback_query: {
      id: 'cb_dual_2',
      from: user,
      message: { message_id: 901, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_dual',
      data: 'access:verify',
    },
  } as Update);
  const chOnlyText = String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text);
  assert.ok(chOnlyText.includes('❌ <b>Community Group</b>'));
  assert.ok(chOnlyText.includes('✅ <b>Updates Channel</b>'));
  assert.ok(chOnlyText.includes('Still needed:</b> Community Group'));
  assert.equal(chOnlyText.includes('Welcome to SSOMA'), false);

  // 5. Customer joins BOTH Group and Channel and clicks Verify Membership -> UNLOCKED!
  joinedGroup = true;
  joinedChannel = true;
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 905,
    callback_query: {
      id: 'cb_dual_3',
      from: user,
      message: { message_id: 901, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_dual',
      data: 'access:verify',
    },
  } as Update);
  const okText = String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text);
  assert.ok(okText.includes('Membership Verified!'));
  assert.ok(okText.includes('Welcome to SSOMA, Omar!'));

  // 6. Can now browse /products directly without website login
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 906,
    message: {
      message_id: 906,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: user,
      text: '/products',
      entities: [{ offset: 0, length: 9, type: 'bot_command' }],
    },
  } as Update);
  assert.ok(String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text).includes('Gemini Pro 1M'));

  // 7. Customer leaves Channel afterwards and tries to access /orders -> IMMEDIATELY BLOCKED again!
  joinedChannel = false;
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 907,
    message: {
      message_id: 907,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: user,
      text: '/orders',
      entities: [{ offset: 0, length: 7, type: 'bot_command' }],
    },
  } as Update);
  const revokedText = String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text);
  assert.ok(revokedText.includes('Join Required'));
  assert.ok(revokedText.includes('❌ <b>Updates Channel</b>'));
});

test('14. Simplified Telegram Storefront renders strictly 4-button main menu and completes Browse -> Detail -> Payment -> Confirm flow cleanly', async () => {
  const uxFetch: typeof fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.pathname === '/api/v1/bot/studio/config') {
      return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Fallback default studio menu' } });
    }
    if (u.pathname === '/api/v1/bot/customer/access-check') {
      return jsonResponse(200, {
        success: true,
        data: {
          allowed: true,
          reason: null,
          language: 'en',
          mandatoryJoin: { required: false, allVerified: true, missing: [] },
          updateCycle: { active: false, refNumber: 0, needsRestart: false, promptMessage: '' },
        },
      });
    }
    if (u.pathname === '/api/v1/bot/catalog/list') {
      return jsonResponse(200, {
        success: true,
        data: {
          items: [
            {
              id: 'p_ux_1',
              name: 'Gemini Pro 1M',
              slug: 'gemini-pro-1m',
              shortDescription: 'Official Gemini Advanced workspace seat.',
              description: 'Full 30-day access with instant activation.',
              price: 500,
              currency: 'USD',
              availability: 'IN_STOCK',
              stockCount: 8,
              durationDays: 30,
              warrantyEnabled: true,
              warrantyDays: 30,
              deliveryType: 'READY_ACCOUNT',
              categorySlug: 'ai-tools',
            },
          ],
          total: 2,
          page: 1,
          limit: 1,
          hasMore: true,
        },
      });
    }
    if (u.pathname === '/api/v1/bot/catalog/products') {
      return jsonResponse(200, {
        success: true,
        data: {
          unchanged: false,
          version: 'v-ux-1',
          syncedAt: new Date().toISOString(),
          products: [
            {
              id: 'p_ux_1',
              name: 'Gemini Pro 1M',
              slug: 'gemini-pro-1m',
              shortDescription: 'Official Gemini Advanced workspace seat.',
              description: 'Full 30-day access with instant activation.',
              price: 500,
              currency: 'USD',
              availability: 'IN_STOCK',
              stockCount: 8,
              durationDays: 30,
              warrantyEnabled: true,
              warrantyDays: 30,
              deliveryType: 'READY_ACCOUNT',
              categorySlug: 'ai-tools',
            },
          ],
          categories: [{ name: 'AI Tools', slug: 'ai-tools', description: '', productCount: 2 }],
          support: { supportEmail: 'support@ssoma.store', supportTelegram: '@SSomaSupport', enabledPaymentMethods: ['EVC_PLUS', 'SIFALO_PAY'] },
        },
      });
    }
    if (
      u.pathname === '/api/v1/bot/catalog/products/p_ux_1' ||
      u.pathname === '/api/v1/bot/catalog/products/gemini-pro-1m'
    ) {
      return jsonResponse(200, {
        success: true,
        data: {
          id: 'p_ux_1',
          name: 'Gemini Pro 1M',
          slug: 'gemini-pro-1m',
          shortDescription: 'Official Gemini Advanced workspace seat.',
          description: 'Full 30-day access with instant activation.',
          descriptionFormat: 'TEXT',
          price: 500,
          currency: 'USD',
          availability: 'IN_STOCK',
          stockCount: 8,
          durationDays: 30,
          warrantyEnabled: true,
          warrantyDays: 30,
          deliveryType: 'READY_ACCOUNT',
          categorySlug: 'ai-tools',
        },
      });
    }
    if (u.pathname === '/api/v1/bot/customer/orders') {
      return jsonResponse(201, {
        success: true,
        data: { orderCode: 'SSM-UX-100', productName: 'Gemini Pro 1M', amount: 500, currency: 'USD' },
      });
    }
    if (u.pathname === '/api/v1/bot/customer/payments/initiate') {
      return jsonResponse(200, {
        success: true,
        data: {
          payment: { paymentCode: 'PAY-UX-100', amount: 500, currency: 'USD' },
          instructions: { mode: 'EVC_USSD', ussdDial: '*712*610000000*5#', steps: ['Dial USSD and submit reference.'] },
        },
      });
    }
    return jsonResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  }) as typeof fetch;

  const client = new SsomaBackendClient({
    baseUrl: 'http://ssoma-backend.internal',
    sharedSecret: SHARED_SECRET,
    fetch: uxFetch,
  });
  const bot = createCustomerBot('999999:TEST_UX_TG', client);
  const calls: CapturedTelegramCall[] = [];
  activeBucket = calls;
  const user = { id: 881122, is_bot: false, first_name: 'Amina', username: 'amina_ux' };
  const chat = { id: 881122, type: 'private' as const, first_name: 'Amina' };

  // 1. /start displays clean welcome + strictly 4 default menu buttons
  await bot.handleUpdate({
    update_id: 950,
    message: {
      message_id: 950,
      date: Math.floor(Date.now() / 1000),
      chat,
      from: user,
      text: '/start',
      entities: [{ offset: 0, length: 6, type: 'bot_command' }],
    },
  } as Update);
  const startMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  const startMarkup = startMsg.payload.reply_markup as { inline_keyboard: Array<Array<{ text: string }>> };
  const flatLabels = startMarkup.inline_keyboard.flat().map((b) => b.text);
  assert.deepEqual(flatLabels, ['🛍 Products', '📦 My Orders', '👤 My Account', '💬 Support']);

  // 2. Open Products -> Product List shows clean pagination & utility row
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 951,
    callback_query: {
      id: 'cb_ux_list',
      from: user,
      message: { message_id: 951, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ux',
      data: 'cat:products:1',
    },
  } as Update);
  const listMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  const listText = String(listMsg.payload.text);
  assert.ok(listText.includes('Gemini Pro 1M'));
  assert.ok(listText.includes('$5.00'));
  assert.ok(JSON.stringify(listMsg.payload.reply_markup).includes('prd:view:gemini-pro-1m'));
  assert.ok(JSON.stringify(listMsg.payload.reply_markup).includes('Next ➡️'));

  // 3. View Product Detail -> clean Buy Now + Back to Products + Main Menu only
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 952,
    callback_query: {
      id: 'cb_ux_detail',
      from: user,
      message: { message_id: 952, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ux',
      data: 'prd:view:p_ux_1',
    },
  } as Update);
  const detailMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  const detailKb = detailMsg.payload.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data?: string }>> };
  assert.deepEqual(
    detailKb.inline_keyboard.flat().map((b) => b.text),
    ['🛒 Buy Now · $5.00', '⬅️ Back to Products', '🏠 Main Menu'],
  );

  // 4. Tap Buy Now -> Payment Picker shows enabled gateways only
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 953,
    callback_query: {
      id: 'cb_ux_buy',
      from: user,
      message: { message_id: 953, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ux',
      data: 'buy:select:p_ux_1',
    },
  } as Update);
  const pickMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  const pickKbStr = JSON.stringify(pickMsg.payload.reply_markup);
  assert.ok(pickKbStr.includes('buy:confirm:EVC_PLUS:p_ux_1'));
  assert.ok(pickKbStr.includes('buy:confirm:SIFALO_PAY:p_ux_1'));
  assert.equal(pickKbStr.includes('buy:confirm:BINANCE:p_ux_1'), false);

  // 5. Select EVC Plus -> Confirm Order -> Create Order & Show Payment Instructions + Main Menu
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 954,
    callback_query: {
      id: 'cb_ux_conf',
      from: user,
      message: { message_id: 954, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ux',
      data: 'buy:confirm:EVC_PLUS:p_ux_1',
    },
  } as Update);
  assert.ok(String(calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload.text).includes('Confirm Your Order'));

  calls.length = 0;
  await bot.handleUpdate({
    update_id: 955,
    callback_query: {
      id: 'cb_ux_go',
      from: user,
      message: { message_id: 955, date: Math.floor(Date.now() / 1000), chat },
      chat_instance: 'ci_ux',
      data: 'buy:EVC_PLUS:p_ux_1',
    },
  } as Update);
  const finalMsg = calls.filter((c) => c.method === 'sendMessage').at(-1)!;
  assert.ok(String(finalMsg.payload.text).includes('Order Created — SSM-UX-100'));
  assert.ok(JSON.stringify(finalMsg.payload.reply_markup).includes('nav:home'));
});
