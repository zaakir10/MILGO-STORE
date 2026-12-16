import { randomBytes } from 'node:crypto';
import { Telegraf, Markup, type Context } from 'telegraf';
import { BackendApiError, type SsomaBackendClient, backendApi } from './apiClient.js';
import { escapeHtml, formatOrderStatus, formatUsd } from './formatters.js';

interface PendingAdminConfirmation {
  nonce: string;
  adminTgId: number;
  paymentCode: string;
  decision: 'APPROVE' | 'REJECT';
  expiresAt: number;
}

/**
 * SSoma Administrative Telegram Bot.
 *
 * Security Invariants:
 *  - Restricted strictly to private 1-on-1 chats.
 *  - Never trusts Telegram usernames (`ctx.from.username`) for authorization.
 *  - Every command is authenticated via HMAC-SHA256 to the SSoma Backend, which
 *    verifies `ctx.from.id` -> `TelegramAccount.isAdminAllowed === true` ->
 *    active `User.role in ['ADMIN', 'SUPER_ADMIN']`.
 *  - Sensitive financial mutations (Payment Approve/Reject) require an explicit
 *    two-step nonce-bound confirmation prompt and are recorded in `AuditLog`.
 */
export function createAdminBot(
  token: string,
  api: SsomaBackendClient = backendApi,
): Telegraf<Context> {
  const bot = new Telegraf<Context>(token);
  const pendingConfirmations = new Map<string, PendingAdminConfirmation>();

  // Enforce private chat across all updates
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') {
      await ctx.reply('Security Policy: SSoma Admin Bot only operates in private 1-on-1 chats.');
      return;
    }
    await next();
  });

  function adminMenuKeyboard() {
    return Markup.inlineKeyboard([
      [
        Markup.button.callback('Dashboard Overview', 'adm:overview'),
        Markup.button.callback('Pending Payments', 'adm:payments'),
      ],
      [
        Markup.button.callback('Recent Orders', 'adm:orders:ALL'),
        Markup.button.callback('Failed Orders', 'adm:orders:FAILED'),
      ],
      [
        Markup.button.callback('Supplier Balance', 'adm:balance'),
        Markup.button.callback('Transactions', 'adm:txs'),
      ],
      [
        Markup.button.callback('Products Status', 'adm:products'),
        Markup.button.callback('Security Alerts', 'adm:alerts'),
      ],
    ]);
  }

  async function renderOverview(ctx: Context) {
    if (!ctx.from) return;
    try {
      const data = await api.request<{
        metrics: {
          grossRevenueMinor: number;
          netRevenueMinor: number;
          totalOrders: number;
          pendingPayments: number;
          completedOrders: number;
          failedOrders: number;
          customerCount: number;
          availableProducts: number;
        };
      }>({
        path: '/api/v1/bot/admin/overview',
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const m = data.metrics;
      const lines = [
        '<b>SSoma Admin Operations Console</b>',
        '',
        `• Gross Revenue: <b>${formatUsd(m.grossRevenueMinor)}</b>`,
        `• Net Revenue: <b>${formatUsd(m.netRevenueMinor)}</b>`,
        `• Total Orders: <b>${m.totalOrders}</b>`,
        `• Pending Payment Reviews: <b>${m.pendingPayments}</b>`,
        `• Completed Orders: <b>${m.completedOrders}</b>`,
        `• Failed Orders: <b>${m.failedOrders}</b>`,
        `• Active Customers: <b>${m.customerCount}</b>`,
        `• Available Products: <b>${m.availableProducts}</b>`,
        '',
        '<i>Lookup Commands:</i>',
        '<code>/order SSM-...</code> | <code>/customer email</code> | <code>/products query</code>',
      ];

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...adminMenuKeyboard(),
      });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderSupplierBalance(ctx: Context) {
    if (!ctx.from) return;
    try {
      const data = await api.request<{
        configured: boolean;
        supplier: {
          cachedBalance: number;
          cachedCurrency: string;
          lastHealthStatus: string;
          cachedBalanceAt?: string;
        };
        balance?: { amountMinor: number; currency: string } | null;
      }>({
        path: '/api/v1/bot/admin/supplier-balance',
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const balMinor = data.balance?.amountMinor ?? data.supplier.cachedBalance ?? 0;
      const cur = data.balance?.currency ?? data.supplier.cachedCurrency ?? 'USD';

      const lines = [
        '<b>GG Soma Partner API Status</b>',
        '',
        `• Configured: <b>${data.configured ? 'Yes' : 'No (Set GG_SOMA_API_KEY)'}</b>`,
        `• Health Status: <b>${escapeHtml(data.supplier.lastHealthStatus)}</b>`,
        `• Wallet Balance: <b>${formatUsd(balMinor, cur)}</b>`,
      ];

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...adminMenuKeyboard(),
      });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderPendingPayments(ctx: Context) {
    if (!ctx.from) return;
    try {
      const data = await api.request<{
        items: Array<{
          paymentCode: string;
          orderCode: string;
          method: string;
          status: string;
          amount: number;
          currency: string;
          reference?: string;
          payerPhone?: string;
          network?: string;
          customerClaim?: { reference?: string; txHash?: string; payerPhone?: string };
        }>;
      }>({
        path: '/api/v1/bot/admin/payments?status=REVIEW&limit=8',
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      if (data.items.length === 0) {
        await ctx.reply('<b>No pending manual payment reviews.</b>', {
          parse_mode: 'HTML',
          ...adminMenuKeyboard(),
        });
        return;
      }

      for (const p of data.items) {
        const ref =
          p.reference ||
          p.customerClaim?.txHash ||
          p.customerClaim?.reference ||
          'None submitted';
        const phone = p.payerPhone || p.customerClaim?.payerPhone;

        const text = [
          `<b>Payment Review — ${escapeHtml(p.paymentCode)}</b>`,
          `Order: <code>${escapeHtml(p.orderCode)}</code>`,
          `Method: <b>${escapeHtml(p.method)}</b>${p.network ? ` (${escapeHtml(p.network)})` : ''}`,
          `Amount: <b>${formatUsd(p.amount, p.currency)}</b>`,
          `Submitted Ref / TxHash: <code>${escapeHtml(ref)}</code>`,
          phone ? `Payer Phone: <code>${escapeHtml(phone)}</code>` : '',
        ]
          .filter(Boolean)
          .join('\n');

        await ctx.reply(text, {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('Approve Payment', `adm:pay_ask:APPROVE:${p.paymentCode}`),
              Markup.button.callback('Reject Payment', `adm:pay_ask:REJECT:${p.paymentCode}`),
            ],
          ]),
        });
      }
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderOrders(ctx: Context, filterStatus?: string, search?: string) {
    if (!ctx.from) return;
    try {
      const qs = new URLSearchParams({ limit: '10' });
      if (filterStatus && filterStatus !== 'ALL') qs.set('status', filterStatus);
      if (search) qs.set('search', search);

      const data = await api.request<{
        items: Array<{
          orderCode: string;
          productName: string;
          amount: number;
          currency: string;
          status: string;
          customerEmail?: string | null;
          failureReason?: string | null;
        }>;
      }>({
        path: `/api/v1/bot/admin/orders?${qs.toString()}`,
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      if (data.items.length === 0) {
        await ctx.reply('No matching orders found.', adminMenuKeyboard());
        return;
      }

      const lines = [`<b>Orders (${escapeHtml(filterStatus ?? 'Recent')})</b>`, ''];
      for (const o of data.items) {
        lines.push(
          `• <code>${escapeHtml(o.orderCode)}</code> — ${escapeHtml(o.productName)} (<b>${formatUsd(o.amount, o.currency)}</b>)\n  Status: <b>${formatOrderStatus(o.status)}</b> | Customer: ${escapeHtml(o.customerEmail ?? 'Linked User')}${o.failureReason ? `\n  <i>Issue: ${escapeHtml(o.failureReason)}</i>` : ''}`,
        );
      }

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...adminMenuKeyboard(),
      });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderOrderLookup(ctx: Context, orderCode: string) {
    if (!ctx.from) return;
    try {
      const o = await api.request<{
        orderCode: string;
        productName: string;
        quantity: number;
        amount: number;
        currency: string;
        status: string;
        paymentMethod?: string | null;
        paymentCode?: string | null;
        userClerkId: string;
        customerEmail?: string | null;
        failureReason?: string | null;
      }>({
        path: `/api/v1/bot/admin/orders/${encodeURIComponent(orderCode)}`,
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const lines = [
        `<b>Admin Order Detail — ${escapeHtml(o.orderCode)}</b>`,
        `Product: <b>${escapeHtml(o.productName)}</b> (x${o.quantity})`,
        `Total: <b>${formatUsd(o.amount, o.currency)}</b>`,
        `Status: <b>${formatOrderStatus(o.status)}</b>`,
        `Payment: ${escapeHtml(o.paymentMethod ?? 'N/A')} (${escapeHtml(o.paymentCode ?? 'None')})`,
        `Customer: ${escapeHtml(o.customerEmail ?? o.userClerkId)}`,
        o.failureReason ? `Failure Reason: <i>${escapeHtml(o.failureReason)}</i>` : '',
      ].filter(Boolean);

      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', ...adminMenuKeyboard() });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderTransactions(ctx: Context) {
    if (!ctx.from) return;
    try {
      const data = await api.request<{
        items: Array<{
          orderCode: string;
          type: string;
          method?: string;
          amount: number;
          currency: string;
          reference?: string;
        }>;
      }>({
        path: '/api/v1/bot/admin/transactions?limit=10',
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const lines = ['<b>Recent Ledger Transactions</b>', ''];
      if (data.items.length === 0) {
        lines.push('No financial transactions recorded yet.');
      } else {
        for (const t of data.items) {
          lines.push(
            `• <b>${escapeHtml(t.type)}</b> — ${formatUsd(t.amount, t.currency)} | Order <code>${escapeHtml(t.orderCode)}</code>${t.reference ? ` (${escapeHtml(t.reference.slice(0, 18))})` : ''}`,
          );
        }
      }

      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', ...adminMenuKeyboard() });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderCustomers(ctx: Context, query?: string) {
    if (!ctx.from) return;
    try {
      const qs = query ? `?q=${encodeURIComponent(query)}` : '';
      const data = await api.request<{
        items: Array<{
          clerkUserId: string;
          email?: string;
          fullName?: string;
          role: string;
          isActive: boolean;
        }>;
      }>({
        path: `/api/v1/bot/admin/customers${qs}`,
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const lines = ['<b>Customer Directory Lookup</b>', ''];
      if (data.items.length === 0) {
        lines.push('No matching customers found.');
      } else {
        for (const u of data.items) {
          lines.push(
            `• <b>${escapeHtml(u.fullName ?? 'Unnamed')}</b> (${escapeHtml(u.email ?? u.clerkUserId)}) — Role: <b>${escapeHtml(u.role)}</b> | ${u.isActive ? 'Active' : 'Suspended'}`,
          );
        }
      }
      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', ...adminMenuKeyboard() });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderProducts(ctx: Context, query?: string) {
    if (!ctx.from) return;
    try {
      const qs = query ? `?q=${encodeURIComponent(query)}` : '';
      const data = await api.request<{
        items: Array<{
          name: string;
          price: number;
          supplierCost: number;
          availability: string;
          isPublished: boolean;
        }>;
      }>({
        path: `/api/v1/bot/admin/products${qs}`,
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const lines = ['<b>Product Availability &amp; Pricing</b>', ''];
      if (data.items.length === 0) {
        lines.push('No products found.');
      } else {
        for (const p of data.items) {
          lines.push(
            `• <b>${escapeHtml(p.name)}</b> — Sell: ${formatUsd(p.price)} | Cost: ${formatUsd(p.supplierCost)} | ${escapeHtml(p.availability)} | ${p.isPublished ? 'Published' : 'Draft'}`,
          );
        }
      }
      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', ...adminMenuKeyboard() });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderAlerts(ctx: Context) {
    if (!ctx.from) return;
    try {
      const data = await api.request<{
        items: Array<{ type: string; title: string; body?: string; createdAt?: string }>;
      }>({
        path: '/api/v1/bot/admin/alerts',
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      const lines = ['<b>Admin Notifications &amp; Security Alerts</b>', ''];
      if (data.items.length === 0) {
        lines.push('No active security or operational alerts.');
      } else {
        for (const a of data.items.slice(0, 8)) {
          lines.push(`• <b>[${escapeHtml(a.type)}] ${escapeHtml(a.title)}</b>\n  ${escapeHtml(a.body ?? '')}`);
        }
      }
      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', ...adminMenuKeyboard() });
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function handleAdminError(ctx: Context, err: unknown, contextLabel = 'admin_bot') {
    const requestId =
      (err instanceof BackendApiError && err.requestId) ||
      `tgadm_${randomBytes(5).toString('hex')}`;

    console.error(
      JSON.stringify({
        level: 'error',
        component: 'admin-bot',
        context: contextLabel,
        requestId,
        tgUserId: ctx.from?.id,
        status: err instanceof BackendApiError ? err.status : undefined,
        code: err instanceof BackendApiError ? err.code : 'UNEXPECTED_ERROR',
        message: err instanceof Error ? err.message : String(err),
        causeDetail: err instanceof BackendApiError ? err.causeDetail : undefined,
      }),
    );

    if (err instanceof BackendApiError && (err.status === 403 || err.status === 401)) {
      const tgId = ctx.from?.id ? String(ctx.from.id) : 'unknown';
      const detail =
        err.code === 'ADMIN_BOT_FORBIDDEN'
          ? `Your Telegram ID (<code>${tgId}</code>) is not authorized for SSoma administrative operations. This attempt has been logged.\n\nIf you are an SSoma administrator, sign in to the SSoma Web Console with your <b>ADMIN</b> or <b>SUPER_ADMIN</b> Clerk account, issue a single-use enrollment token, and run <code>/link YOUR_TOKEN</code> here in private chat.`
          : escapeHtml(err.message);
      await ctx.reply(`<b>Access Denied:</b> ${detail}`, { parse_mode: 'HTML' });
      return;
    }
    const msg =
      err instanceof BackendApiError
        ? `${err.message} [${err.code}]`
        : 'Unexpected error communicating with the SSoma administrative API.';
    await ctx
      .reply(
        `<b>Error:</b> ${escapeHtml(msg)}\n<i>Ref: <code>${escapeHtml(requestId)}</code></i>`,
        { parse_mode: 'HTML' },
      )
      .catch(() => undefined);
  }

  async function performAdminEnroll(ctx: Context, rawToken: string) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== 'private') {
      await ctx.reply('Security Policy: Admin enrollment must be performed in a private 1-on-1 chat.');
      return;
    }

    try {
      const result = await api.request<{
        linked: boolean;
        tgUserId: string;
        email?: string | null;
        role: string;
        isAdminAllowed: boolean;
      }>({
        method: 'POST',
        path: '/api/v1/bot/admin/enroll',
        body: {
          token: rawToken,
          tgUserId: String(ctx.from.id),
          tgUsername: ctx.from.username,
          tgFirstName: ctx.from.first_name,
        },
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      await ctx.reply(
        `<b>Admin Bot Enrollment Verified</b>\n\n• SSoma Role: <b>${escapeHtml(result.role)}</b>\n• Account: <code>${escapeHtml(result.email ?? 'Verified')}</code>\n• Telegram ID: <code>${escapeHtml(result.tgUserId)}</code>\n\nUse <code>/dashboard</code> to access administrative controls.`,
        { parse_mode: 'HTML', ...adminMenuKeyboard() },
      );
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  async function renderWhoAmI(ctx: Context) {
    if (!ctx.from) return;
    try {
      const me = await api.request<{
        clerkUserId: string;
        role: string;
        tgUserId: string | null;
      }>({
        path: '/api/v1/bot/admin/me',
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      await ctx.reply(
        `<b>Verified SSoma Admin Identity</b>\n\n• Role: <b>${escapeHtml(me.role)}</b>\n• Clerk User ID: <code>${escapeHtml(me.clerkUserId)}</code>\n• Telegram ID: <code>${escapeHtml(me.tgUserId ?? String(ctx.from.id))}</code>`,
        { parse_mode: 'HTML', ...adminMenuKeyboard() },
      );
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  }

  // --- Commands -------------------------------------------------------------

  bot.start(async (ctx) => {
    const payload =
      'startPayload' in ctx && typeof ctx.startPayload === 'string'
        ? ctx.startPayload.trim()
        : '';
    if (payload.startsWith('link_')) {
      await performAdminEnroll(ctx, payload.slice(5));
      return;
    }
    await renderOverview(ctx);
  });

  bot.command('link', async (ctx) => {
    const parts = ctx.message.text.trim().split(/\s+/);
    const rawToken = parts[1];
    if (!rawToken) {
      await ctx.reply(
        `<b>SSoma Admin Bot Enrollment</b>\n\nYour Telegram User ID: <code>${ctx.from?.id ?? 'unknown'}</code>\n\n1. Sign in to the SSoma Web Console with your <b>ADMIN</b> or <b>SUPER_ADMIN</b> Clerk account.\n2. Issue a single-use Admin Enrollment Token in <b>Settings</b>.\n3. Send <code>/link YOUR_TOKEN</code> here in private chat.`,
        { parse_mode: 'HTML' },
      );
      return;
    }
    await performAdminEnroll(ctx, rawToken);
  });

  bot.command('whoami', renderWhoAmI);
  bot.command('dashboard', renderOverview);
  bot.command('balance', renderSupplierBalance);
  bot.command('payments', renderPendingPayments);
  bot.command('orders', (ctx) => renderOrders(ctx, 'ALL'));
  bot.command('failed', (ctx) => renderOrders(ctx, 'FAILED'));
  bot.command('transactions', renderTransactions);
  bot.command('alerts', renderAlerts);

  bot.command('maintenance', async (ctx) => {
    if (!ctx.from) return;
    const arg = ctx.message.text.replace(/^\/maintenance\s*/i, '').trim().toLowerCase();
    if (arg !== 'on' && arg !== 'off') {
      await ctx.reply('Usage (SUPER_ADMIN only): <code>/maintenance on</code> or <code>/maintenance off</code>', {
        parse_mode: 'HTML',
      });
      return;
    }
    try {
      const updated = await api.request<{ maintenanceMode: boolean }>({
        method: 'POST',
        path: '/api/v1/bot/admin/settings/maintenance',
        body: { maintenanceMode: arg === 'on' },
        tgUserId: ctx.from.id,
        chatType: 'private',
      });
      await ctx.reply(
        `<b>Maintenance Mode Updated:</b> <b>${updated.maintenanceMode ? 'ENABLED' : 'DISABLED'}</b>`,
        { parse_mode: 'HTML', ...adminMenuKeyboard() },
      );
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  });

  bot.command('order', async (ctx) => {
    const code = ctx.message.text.replace(/^\/order\s*/i, '').trim();
    if (!code) {
      await ctx.reply('Usage: <code>/order SSM-YYYYMMDD-XXXXXXXX</code>', { parse_mode: 'HTML' });
      return;
    }
    await renderOrderLookup(ctx, code);
  });

  bot.command('customer', async (ctx) => {
    const q = ctx.message.text.replace(/^\/customer\s*/i, '').trim();
    await renderCustomers(ctx, q || undefined);
  });

  bot.command('products', async (ctx) => {
    const q = ctx.message.text.replace(/^\/products\s*/i, '').trim();
    await renderProducts(ctx, q || undefined);
  });

  // --- Callback Actions & Two-Step Financial Confirmation -------------------

  bot.action('adm:overview', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderOverview(ctx);
  });

  bot.action('adm:balance', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderSupplierBalance(ctx);
  });

  bot.action('adm:payments', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderPendingPayments(ctx);
  });

  bot.action(/^adm:orders:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderOrders(ctx, ctx.match[1]);
  });

  bot.action('adm:txs', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderTransactions(ctx);
  });

  bot.action('adm:products', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderProducts(ctx);
  });

  bot.action('adm:alerts', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    await renderAlerts(ctx);
  });

  // Step 1: Request explicit confirmation before approving/rejecting payment
  bot.action(/^adm:pay_ask:(APPROVE|REJECT):(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    if (!ctx.from) return;

    const decision = ctx.match[1] as 'APPROVE' | 'REJECT';
    const paymentCode = ctx.match[2]!;
    const nonce = randomBytes(6).toString('hex');

    pendingConfirmations.set(nonce, {
      nonce,
      adminTgId: ctx.from.id,
      paymentCode,
      decision,
      expiresAt: Date.now() + 2 * 60_000,
    });

    await ctx.reply(
      `<b>Confirm Sensitive Action</b>\n\nAre you sure you want to <b>${decision}</b> payment <code>${escapeHtml(paymentCode)}</code>?\n${decision === 'APPROVE' ? 'Approving will record a verified financial capture and trigger automated supplier fulfillment.' : 'Rejecting will mark the payment failed and cancel the order.'}`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(`Confirm ${decision}`, `adm:pay_confirm:${nonce}`),
            Markup.button.callback('Cancel', `adm:pay_cancel:${nonce}`),
          ],
        ]),
      },
    );
  });

  // Step 2: Execute confirmed payment decision
  bot.action(/^adm:pay_confirm:([0-9a-f]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    if (!ctx.from) return;

    const nonce = ctx.match[1]!;
    const pending = pendingConfirmations.get(nonce);
    pendingConfirmations.delete(nonce);

    if (!pending || pending.adminTgId !== ctx.from.id || Date.now() > pending.expiresAt) {
      await ctx.reply('Confirmation expired or invalid. Re-open Pending Payments to try again.');
      return;
    }

    try {
      const updated = await api.request<{
        paymentCode: string;
        orderCode: string;
        status: string;
      }>({
        method: 'POST',
        path: `/api/v1/bot/admin/payments/${encodeURIComponent(pending.paymentCode)}/review`,
        body: {
          decision: pending.decision,
          reviewNote: `${pending.decision} confirmed via Admin Telegram Bot`,
        },
        tgUserId: ctx.from.id,
        chatType: 'private',
      });

      await ctx.reply(
        `<b>Payment ${escapeHtml(updated.paymentCode)} Updated</b>\nOrder: <code>${escapeHtml(updated.orderCode)}</code>\nNew Payment Status: <b>${escapeHtml(updated.status)}</b>\n<i>Action recorded in AuditLog.</i>`,
        { parse_mode: 'HTML', ...adminMenuKeyboard() },
      );
    } catch (err) {
      await handleAdminError(ctx, err);
    }
  });

  bot.action(/^adm:pay_cancel:([0-9a-f]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    pendingConfirmations.delete(ctx.match[1]!);
    await ctx.reply('Action cancelled.');
  });

  bot.catch(async (err, ctx) => {
    await handleAdminError(ctx, err, 'uncaught_admin_update');
  });

  return bot;
}
