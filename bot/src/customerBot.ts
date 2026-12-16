import { randomBytes } from 'node:crypto';
import { Telegraf, Markup, type Context } from 'telegraf';
import { BackendApiError, type SsomaBackendClient, backendApi } from './apiClient.js';
import { CatalogSyncService, type SyncedProduct } from './catalogSyncService.js';
import { answerCustomerQuestion, matchProducts } from './customerQa.js';
import { botEnv } from './config.js';
import {
  buildTelegramProductViewCallback,
  escapeHtml,
  formatDeliveredPayloadHtml,
  formatDeliveryLabel,
  formatDurationLabel,
  formatOrderStatus,
  formatTelegramProductHtml,
  formatUsd,
  isTelegramSafeButtonUrl,
  splitTelegramHtml,
  stripHtmlToPlainText,
} from './formatters.js';
import {
  StudioConfigService,
  type AccessEvaluationResult,
  type BotLocale,
  type RuntimeBotConfig,
  type RuntimeMenuButton,
} from './studioConfigService.js';

type PublicProduct = SyncedProduct;

interface PagedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

interface CustomerSessionState {
  mode: 'AWAITING_SEARCH' | 'AWAITING_PAYMENT_CLAIM';
  orderCode?: string;
  paymentMethod?: 'EVC_PLUS' | 'BINANCE';
  expiresAt: number;
}

const ACTION_CALLBACK_MAP: Record<string, string> = {
  PRODUCTS: 'nav:catalog',
  CATEGORIES: 'cat:categories',
  SEARCH: 'cat:search_prompt',
  ORDERS: 'ord:list:1',
  ACCOUNT: 'acc:status',
  DEPOSIT_CHECKOUT: 'dep:info',
  HELP: 'sup:info',
  UPDATES: 'upd:info',
  BOT_POLICY: 'pol:info',
  LANGUAGE: 'lang:menu',
};

export function createCustomerBot(
  token: string,
  api: SsomaBackendClient = backendApi,
): Telegraf<Context> {
  const bot = new Telegraf<Context>(token);
  const catalogSync = new CatalogSyncService(api);
  const studioConfig = new StudioConfigService(api);
  const sessions = new Map<number, CustomerSessionState>();
  const userLanguages = new Map<number, BotLocale>();
  const pendingDeepLinkProducts = new Map<number, { productRef: string; expiresAt: number }>();

  function setPendingDeepLink(userId: number, productRef: string) {
    pendingDeepLinkProducts.set(userId, { productRef, expiresAt: Date.now() + 10 * 60_000 });
  }

  function consumePendingDeepLink(userId?: number): string | null {
    if (!userId) return null;
    const entry = pendingDeepLinkProducts.get(userId);
    pendingDeepLinkProducts.delete(userId);
    if (!entry || Date.now() > entry.expiresAt) return null;
    return entry.productRef;
  }

  function setSession(userId: number, state: Omit<CustomerSessionState, 'expiresAt'>) {
    sessions.set(userId, { ...state, expiresAt: Date.now() + 10 * 60_000 });
  }

  function getSession(userId: number): CustomerSessionState | null {
    const s = sessions.get(userId);
    if (!s) return null;
    if (Date.now() > s.expiresAt) {
      sessions.delete(userId);
      return null;
    }
    return s;
  }

  function tgIdentityHeaders(ctx: Context) {
    return {
      tgUserId: ctx.from?.id,
      tgChatId: ctx.chat?.id ?? ctx.from?.id,
      tgUsername: ctx.from?.username,
      tgFirstName: ctx.from?.first_name,
      chatType: ctx.chat?.type,
    };
  }

  function getButtonLocalizedLabel(btn: RuntimeMenuButton, lang: BotLocale): string {
    const text =
      (lang === 'so' && btn.labelSo?.trim()) ||
      (lang === 'ar' && btn.labelAr?.trim()) ||
      btn.label.trim();
    const emoji = btn.emoji?.trim();
    return emoji ? `${emoji} ${text}` : text;
  }

  function groupVisibleButtonsByRow(buttons: RuntimeMenuButton[]): RuntimeMenuButton[][] {
    const visible = buttons.filter((b) => b.visible);
    const byRow = new Map<number, RuntimeMenuButton[]>();
    for (const btn of visible) {
      const list = byRow.get(btn.row) ?? [];
      list.push(btn);
      byRow.set(btn.row, list);
    }
    return Array.from(byRow.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, list]) => list.sort((a, b) => a.order - b.order));
  }

  function buildMainMenuMarkup(config: RuntimeBotConfig, lang: BotLocale) {
    const rows = groupVisibleButtonsByRow(config.menuLayout.buttons);
    if (config.menuLayout.keyboardType === 'REPLY') {
      const replyRows = rows.map((row) =>
        row.map((btn) => getButtonLocalizedLabel(btn, lang)),
      );
      if (replyRows.length === 0) {
        return Markup.keyboard([['🛍️ Browse Catalog', '📦 My Orders']]).resize().persistent();
      }
      return Markup.keyboard(replyRows).resize().persistent();
    }

    const inlineRows = rows
      .map((row) =>
        row
          .map((btn) => {
            const title = getButtonLocalizedLabel(btn, lang);
            if (btn.actionType === 'CUSTOM_URL') {
              if (btn.actionValue && isTelegramSafeButtonUrl(btn.actionValue)) {
                return Markup.button.url(title, btn.actionValue);
              }
              return null;
            }
            return Markup.button.callback(title, ACTION_CALLBACK_MAP[btn.actionType] ?? 'nav:home');
          })
          .filter((b): b is NonNullable<typeof b> => b !== null),
      )
      .filter((r) => r.length > 0);

    if (inlineRows.length === 0) {
      return Markup.inlineKeyboard([
        [
          Markup.button.callback('🛍️ Browse Catalog', 'cat:products:1'),
          Markup.button.callback('📦 My Orders', 'ord:list:1'),
        ],
      ]);
    }
    return Markup.inlineKeyboard(inlineRows);
  }

  function formatWelcomeTemplate(
    ctx: Context,
    config: RuntimeBotConfig,
    lang: BotLocale,
  ): { text: string; parseMode: 'HTML' | 'Markdown' } {
    const rawTemplate =
      config.welcomeMessage.messages[lang]?.trim() ||
      config.welcomeMessage.messages.en?.trim() ||
      '<b>Welcome to {store_name}!</b>';

    const parseMode = config.welcomeMessage.parseMode === 'Markdown' ? 'Markdown' : 'HTML';
    const firstNameRaw = ctx.from?.first_name?.trim() || 'Customer';
    const usernameRaw = ctx.from?.username?.trim() ? `@${ctx.from.username.trim()}` : firstNameRaw;
    const storeNameRaw = config.identity.botFirstName || 'SSoma Store';
    const tgIdRaw = ctx.from ? String(ctx.from.id) : '';

    const sanitizeVal = (v: string) => (parseMode === 'HTML' ? escapeHtml(v) : v);

    const rendered = rawTemplate
      .replace(/\{first_name\}/g, sanitizeVal(firstNameRaw))
      .replace(/\{username\}/g, sanitizeVal(usernameRaw))
      .replace(/\{store_name\}/g, sanitizeVal(storeNameRaw))
      .replace(/\{telegram_id\}/g, sanitizeVal(tgIdRaw));

    return { text: rendered, parseMode };
  }

  async function renderMandatoryJoinPrompt(
    ctx: Context,
    access: AccessEvaluationResult,
    lang: BotLocale,
    opts?: { isVerifyRetry?: boolean },
  ) {
    const requirements =
      access.mandatoryJoin.requirements && access.mandatoryJoin.requirements.length > 0
        ? access.mandatoryJoin.requirements
        : access.mandatoryJoin.missing.map((m) => ({ ...m, joined: false }));

    const missing = requirements.filter((r) => !r.joined);
    const hasGroupReq =
      Boolean(access.mandatoryJoin.requireGroup) || requirements.some((r) => r.kind === 'group');
    const hasChannelReq =
      Boolean(access.mandatoryJoin.requireChannel) || requirements.some((r) => r.kind === 'channel');
    const bothRequired = hasGroupReq && hasChannelReq;

    const header =
      lang === 'so'
        ? '🔒 <b>Ku Biiris Waa Waajib</b>'
        : lang === 'ar'
          ? '🔒 <b>الانضمام مطلوب</b>'
          : '🔒 <b>Join Required</b>';

    const intro = bothRequired
      ? lang === 'so'
        ? 'Si aad u hesho adeegyada SSOMA, fadlan ku biir LABADA: kooxda bulshada iyo kanaalka wararka Telegram.'
        : lang === 'ar'
          ? 'للوصول إلى خدمات SSOMA، يرجى الانضمام إلى كل من مجموعة المجتمع وقناة التحديثات على تيليجرام.'
          : 'To access SSOMA services, please join BOTH our Telegram community and updates channel.'
      : hasGroupReq
        ? lang === 'so'
          ? 'Si aad u hesho adeegyada SSOMA, fadlan ku biir kooxda bulshada SSOMA ee Telegram kadibna riix <b>Verify Membership</b>.'
          : lang === 'ar'
            ? 'للوصول إلى خدمات SSOMA، يرجى الانضمام إلى مجموعة مجتمع SSOMA ثم الضغط على <b>Verify Membership</b>.'
            : 'To access SSOMA services, please join our Telegram community group, then tap <b>Verify Membership</b>.'
        : lang === 'so'
          ? 'Si aad u hesho adeegyada SSOMA, fadlan ku biir kanaalka wararka SSOMA ee Telegram kadibna riix <b>Verify Membership</b>.'
          : lang === 'ar'
            ? 'للوصول إلى خدمات SSOMA، يرجى الانضمام إلى قناة تحديثات SSOMA ثم الضغط على <b>Verify Membership</b>.'
            : 'To access SSOMA services, please join our Telegram updates channel, then tap <b>Verify Membership</b>.';

    const lines: string[] = [header, '', intro, ''];

    const buttons: Array<
      Array<ReturnType<typeof Markup.button.url> | ReturnType<typeof Markup.button.callback>>
    > = [];

    const missingLabels: string[] = [];
    let hasConfigError = false;
    let hasTempError = false;

    for (const req of requirements) {
      const destLabel = req.kind === 'channel' ? 'Updates Channel' : 'Community Group';
      const titleSuffix =
        req.title && req.title.toLowerCase() !== destLabel.toLowerCase()
          ? ` (${escapeHtml(req.title)})`
          : '';

      if (req.joined) {
        lines.push(`✅ <b>${destLabel}</b>${titleSuffix} — Joined`);
        continue;
      }

      missingLabels.push(destLabel);

      if (req.status === 'unconfigured' || req.status === 'bot_token_missing') {
        hasConfigError = true;
        lines.push(`⚠️ <b>${destLabel}</b>${titleSuffix} — Configuration incomplete`);
      } else if (req.status === 'verification_error' || req.status === 'rate_limited') {
        hasTempError = true;
        lines.push(`⚠️ <b>${destLabel}</b>${titleSuffix} — Verification temporarily unavailable`);
      } else {
        const statusHint = opts?.isVerifyRetry ? 'Still required — please join first' : 'Not joined yet';
        lines.push(`❌ <b>${destLabel}</b>${titleSuffix} — ${statusHint}`);
      }

      const buttonText =
        req.kind === 'channel' ? '📢 Join Updates Channel' : '👥 Join Community Group';
      if (req.joinUrl && isTelegramSafeButtonUrl(req.joinUrl)) {
        buttons.push([Markup.button.url(buttonText, req.joinUrl)]);
      }
    }

    if (opts?.isVerifyRetry && missingLabels.length > 0 && !hasConfigError && !hasTempError) {
      lines.push(
        '',
        `⚠️ <b>Still needed:</b> ${escapeHtml(missingLabels.join(' & '))}. Join using the button${
          missingLabels.length > 1 ? 's' : ''
        } below, then tap <b>Verify Membership</b> again.`,
      );
    }

    if (hasConfigError) {
      const cfgReason = missing.find(
        (m) => m.status === 'unconfigured' || m.status === 'bot_token_missing',
      )?.error;
      lines.push(
        '',
        `⚠️ <i>Membership verification is missing admin destination configuration${
          cfgReason ? ` (${escapeHtml(cfgReason)})` : ''
        }. Please contact store support.</i>`,
      );
    } else if (hasTempError) {
      lines.push(
        '',
        '⚠️ <i>Telegram could not verify membership right now due to a temporary connection/rate-limit error. Please wait a moment and tap <b>Verify Membership</b> again.</i>',
      );
    }

    buttons.push([Markup.button.callback('✅ Verify Membership', 'access:verify')]);

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  }

  async function enforceCustomerAccess(
    ctx: Context,
    opts?: {
      command?: string;
      isStart?: boolean;
      forceFreshConfig?: boolean;
      isVerifyRetry?: boolean;
    },
  ): Promise<{ allowed: boolean; config: RuntimeBotConfig; lang: BotLocale }> {
    const config = await studioConfig.getConfig(opts?.forceFreshConfig);
    const fallbackLang = (ctx.from ? userLanguages.get(ctx.from.id) : undefined) ?? config.welcomeMessage.defaultLanguage ?? 'en';

    if (!ctx.from) {
      return { allowed: true, config, lang: fallbackLang };
    }

    // Check command toggle respect cleanly (core system commands are locked & always enabled)
    if (opts?.command) {
      const cmdCfg = config.botCommands.find((c) => c.command === opts.command);
      if (cmdCfg && !cmdCfg.enabled && !cmdCfg.locked) {
        await ctx.reply(
          '<i>This command is currently disabled by the store administrator. Use the main menu to continue.</i>',
          { parse_mode: 'HTML', ...buildMainMenuMarkup(config, fallbackLang) },
        );
        return { allowed: false, config, lang: fallbackLang };
      }
    }

    try {
      const access = await api.request<AccessEvaluationResult>({
        method: 'POST',
        path: '/api/v1/bot/customer/access-check',
        body: {
          tgUserId: String(ctx.from.id),
          chatId: ctx.chat ? String(ctx.chat.id) : String(ctx.from.id),
          username: ctx.from.username,
          firstName: ctx.from.first_name,
          lastName: ctx.from.last_name,
          command: opts?.command,
          isStart: opts?.isStart ?? false,
        },
        tgUserId: ctx.from.id,
        chatType: ctx.chat?.type,
      });

      const resolvedLang = access.language || fallbackLang;
      userLanguages.set(ctx.from.id, resolvedLang);

      if (!access.allowed) {
        if (
          access.reason === 'MANDATORY_JOIN_REQUIRED' ||
          access.reason === 'MANDATORY_JOIN_UNVERIFIABLE'
        ) {
          await renderMandatoryJoinPrompt(ctx, access, resolvedLang, {
            isVerifyRetry: opts?.isVerifyRetry,
          });
          return { allowed: false, config, lang: resolvedLang };
        }

        if (access.reason === 'UPDATE_CYCLE_RESTART_REQUIRED') {
          const prompt =
            access.updateCycle.promptMessage ||
            'A new SSoma store bot update is available. Please send /start to load the latest menu.';
          await ctx.reply(
            `<b>Store Update Required</b>\n\n${escapeHtml(prompt)}\n\nTap /start now to refresh your bot experience.`,
            { parse_mode: 'HTML' },
          );
          return { allowed: false, config, lang: resolvedLang };
        }
      }

      return { allowed: true, config, lang: resolvedLang };
    } catch (err) {
      const reqId =
        err instanceof BackendApiError && err.requestId
          ? err.requestId
          : `tgerr_${randomBytes(5).toString('hex')}`;
      if (!(err instanceof BackendApiError && err.status === 404)) {
        console.warn(
          JSON.stringify({
            level: 'warn',
            component: 'customer-bot',
            context: 'access_check',
            requestId: reqId,
            tgUserId: ctx.from?.id,
            code: err instanceof BackendApiError ? err.code : 'UNKNOWN',
            status: err instanceof BackendApiError ? err.status : undefined,
            message: err instanceof Error ? err.message : String(err),
            causeDetail: err instanceof BackendApiError ? err.causeDetail : undefined,
          }),
        );
      }
      // Security: Never bypass Mandatory Join when backend or Telegram verification fails
      const anyMandatoryEnabled =
        config.customerAccess.requireMandatoryJoin ||
        config.customerAccess.requirePublicGroup ||
        config.customerAccess.requirePublicChannel;
      if (anyMandatoryEnabled) {
        await ctx.reply(
          `🔒 <b>Verification Temporarily Unavailable</b>\n\nMandatory group and channel membership could not be verified right now. Please try again in a moment.\n<i>Ref: <code>${escapeHtml(reqId)}</code></i>`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [Markup.button.callback('✅ Verify Membership', 'access:verify')],
            ]),
          },
        );
        return { allowed: false, config, lang: fallbackLang };
      }
      // If an isolated legacy mock test returns 404 (no studio access endpoint), allow gracefully when mandatory join is OFF
      if (err instanceof BackendApiError && err.status === 404) {
        return { allowed: true, config, lang: fallbackLang };
      }
      return { allowed: true, config, lang: fallbackLang };
    }
  }

  async function renderWelcome(
    ctx: Context,
    config: RuntimeBotConfig,
    lang: BotLocale,
    extraNote?: string,
  ) {
    const { text, parseMode } = formatWelcomeTemplate(ctx, config, lang);
    const fullText = extraNote ? `${text}\n\n${extraNote}` : text;
    try {
      await ctx.reply(fullText, {
        parse_mode: parseMode,
        ...buildMainMenuMarkup(config, lang),
      });
    } catch {
      // Safe fallback to plain text if an admin entered invalid markup syntax
      await ctx.reply(fullText.replace(/<[^>]+>/g, ''), {
        ...buildMainMenuMarkup(config, lang),
      });
    }
  }

  async function performAccountLink(ctx: Context, rawToken: string) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== 'private') {
      await ctx.reply('For your security, account linking is only permitted in a private 1-on-1 chat.');
      return;
    }
    try {
      const linked = await api.request<{
        linked: boolean;
        email?: string | null;
        role: string;
      }>({
        method: 'POST',
        path: '/api/v1/bot/customer/link',
        body: {
          token: rawToken,
          tgUserId: String(ctx.from.id),
          tgUsername: ctx.from.username,
          tgFirstName: ctx.from.first_name,
        },
        tgUserId: ctx.from.id,
        chatType: ctx.chat.type,
      });

      const gate = await enforceCustomerAccess(ctx, { command: 'start', forceFreshConfig: true });
      if (!gate.allowed) {
        await ctx.reply(
          `<b>Account Linked:</b> Connected to <code>${escapeHtml(linked.email ?? 'your SSoma profile')}</code>. Complete the required membership step above to unlock the store menu.`,
          { parse_mode: 'HTML' },
        );
        return;
      }

      await renderWelcome(
        ctx,
        gate.config,
        gate.lang,
        `<b>Account Linked:</b> Your Telegram ID is now securely connected to <code>${escapeHtml(linked.email ?? 'your SSoma profile')}</code>.`,
      );
    } catch (err) {
      const msg =
        err instanceof BackendApiError
          ? err.message
          : 'Unable to link account right now. Please generate a new token on the SSoma website.';
      await ctx.reply(`<b>Linking Failed:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
    }
  }

  // --- Commands -------------------------------------------------------------

  bot.start(async (ctx) => {
    const payload =
      'startPayload' in ctx && typeof ctx.startPayload === 'string'
        ? ctx.startPayload.trim()
        : '';
    if (payload.startsWith('link_')) {
      const token = payload.slice(5);
      await performAccountLink(ctx, token);
      return;
    }

    const deepLinkProductRef = payload.startsWith('prd_') ? payload.slice(4).trim() : '';
    if (ctx.from) {
      if (deepLinkProductRef) {
        setPendingDeepLink(ctx.from.id, deepLinkProductRef);
      } else {
        pendingDeepLinkProducts.delete(ctx.from.id);
      }
    }

    const gate = await enforceCustomerAccess(ctx, {
      command: 'start',
      isStart: true,
      forceFreshConfig: true,
    });
    if (!gate.allowed) return;

    const targetProdRef = consumePendingDeepLink(ctx.from?.id) || deepLinkProductRef;
    if (targetProdRef) {
      await sendProductDetail(ctx, targetProdRef, gate.config);
      return;
    }
    await renderWelcome(ctx, gate.config, gate.lang);
  });

  bot.command('link', async (ctx) => {
    const parts = ctx.message.text.trim().split(/\s+/);
    const rawToken = parts[1];
    if (!rawToken) {
      await ctx.reply(
        `<b>Optional: Connect an SSoma Website Account</b>\n\nYou do <b>not</b> need a website account to browse, buy, pay, or receive deliveries here in Telegram.\n\nIf you already have a website account and want to sync your Telegram orders with the web dashboard:\n1. Sign in at ${escapeHtml(botEnv.WEBSITE_URL)}/dashboard/settings\n2. Click <b>Generate Telegram Link Token</b>\n3. Send <code>/link YOUR_TOKEN</code> here in private chat.`,
        { parse_mode: 'HTML' },
      );
      return;
    }
    await performAccountLink(ctx, rawToken);
  });

  bot.command('language', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'language' });
    if (!gate.allowed) return;
    await sendLanguageMenu(ctx, gate.config);
  });

  bot.command('products', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    await sendProductList(ctx, 1, undefined, gate.config);
  });

  bot.command('categories', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'categories' });
    if (!gate.allowed) return;
    await sendCategories(ctx, gate.config);
  });

  bot.command('search', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'search' });
    if (!gate.allowed) return;
    const query = ctx.message.text.replace(/^\/search\s*/i, '').trim();
    if (!query) {
      if (ctx.from) setSession(ctx.from.id, { mode: 'AWAITING_SEARCH' });
      await ctx.reply('Enter a product or brand name to search (e.g. ChatGPT, Spotify, PlayStation):');
      return;
    }
    await sendProductList(ctx, 1, { search: query }, gate.config);
  });

  bot.command('orders', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    await sendCustomerOrders(ctx, 1, gate.config, gate.lang);
  });

  bot.command('order', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    const code = ctx.message.text.replace(/^\/order\s*/i, '').trim();
    if (!code) {
      await ctx.reply('Usage: <code>/order SSM-YYYYMMDD-XXXXXXXX</code>', { parse_mode: 'HTML' });
      return;
    }
    await sendOrderDetail(ctx, code);
  });

  bot.command('delivery', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    const code = ctx.message.text.replace(/^\/delivery\s*/i, '').trim();
    if (!code) {
      await ctx.reply('Usage: <code>/delivery SSM-YYYYMMDD-XXXXXXXX</code>', { parse_mode: 'HTML' });
      return;
    }
    await sendProtectedDelivery(ctx, code);
  });

  bot.command('account', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'account' });
    if (!gate.allowed) return;
    await sendAccountStatus(ctx, gate.config, gate.lang);
  });

  bot.command('support', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'support' });
    if (!gate.allowed) return;
    await sendSupportInfo(ctx, gate.config, gate.lang);
  });

  bot.command('updates', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'updates' });
    if (!gate.allowed) return;
    await sendLatestUpdates(ctx, gate.config, gate.lang);
  });

  bot.command('policy', async (ctx) => {
    const gate = await enforceCustomerAccess(ctx, { command: 'policy' });
    if (!gate.allowed) return;
    await sendPolicyInfo(ctx, gate.config, gate.lang);
  });

  // --- Shared View Renderers ------------------------------------------------

  async function sendLanguageMenu(ctx: Context, config: RuntimeBotConfig) {
    const enabled = config.welcomeMessage.enabledLanguages ?? ['en', 'so', 'ar'];
    const labels: Record<BotLocale, string> = {
      en: '🇬🇧 English',
      so: '🇸🇴 Af-Soomaali',
      ar: '🇸🇦 العربية',
    };
    const buttons = enabled.map((code) => Markup.button.callback(labels[code], `lang:set:${code}`));
    await ctx.reply('<b>Choose your preferred language:</b>', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([buttons, [Markup.button.callback('Main Menu', 'nav:home')]]),
    });
  }

  async function fetchTelegramProductList(qs: URLSearchParams): Promise<PagedResult<PublicProduct>> {
    try {
      return await api.request<PagedResult<PublicProduct>>({
        path: `/api/v1/bot/catalog/list?${qs.toString()}`,
      });
    } catch (err) {
      if (err instanceof BackendApiError && err.status === 404) {
        return api.request<PagedResult<PublicProduct>>({
          path: `/api/v1/catalog/products?${qs.toString()}`,
        });
      }
      throw err;
    }
  }

  async function fetchTelegramProductDetail(slugOrId: string): Promise<PublicProduct> {
    try {
      return await api.request<PublicProduct>({
        path: `/api/v1/bot/catalog/products/${encodeURIComponent(slugOrId)}`,
      });
    } catch (err) {
      if (err instanceof BackendApiError && err.status === 404) {
        return api.request<PublicProduct>({
          path: `/api/v1/catalog/products/${encodeURIComponent(slugOrId)}`,
        });
      }
      throw err;
    }
  }

  async function resolvePhotoInputForTelegram(imagePathOrUrl: string) {
    const trimmed = imagePathOrUrl.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('/uploads/products/')) {
      const filename = trimmed.split('/').pop()?.split('?')[0];
      if (!filename) return null;
      const media = await api.fetchSignedMedia(
        `/api/v1/bot/media/products/${encodeURIComponent(filename)}`,
      );
      return { source: media.buffer, filename: media.filename };
    }
    try {
      const u = new URL(trimmed);
      if (
        (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
        u.pathname.startsWith('/uploads/products/')
      ) {
        const filename = u.pathname.split('/').pop();
        if (filename) {
          const media = await api.fetchSignedMedia(
            `/api/v1/bot/media/products/${encodeURIComponent(filename)}`,
          );
          return { source: media.buffer, filename: media.filename };
        }
      }
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return trimmed;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function sendProductList(
    ctx: Context,
    page: number,
    filters?: { category?: string; provider?: string; search?: string },
    providedConfig?: RuntimeBotConfig,
  ) {
    try {
      const config = providedConfig ?? (await studioConfig.getConfig());
      const limit = config.productBrowsing.productsPerPage || 6;
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (filters?.category) qs.set('category', filters.category);
      if (filters?.provider) qs.set('provider', filters.provider);
      if (filters?.search) qs.set('search', filters.search);

      const data = await fetchTelegramProductList(qs);

      if (data.items.length === 0 && filters?.search) {
        const snapshot = await catalogSync.getSnapshot().catch(() => null);
        const fuzzy = snapshot
          ? matchProducts(filters.search, snapshot.products, 24).map((m) => m.product)
          : [];
        if (fuzzy.length > 0) {
          data.items = fuzzy.slice(0, limit);
          data.total = fuzzy.length;
        }
      }

      if (data.items.length === 0) {
        await ctx.reply(
          '<b>No matching products found.</b>\nTry another search term or browse categories.',
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [
                Markup.button.callback('🗂 Categories', 'cat:categories:1'),
                Markup.button.callback('🏠 Main Menu', 'nav:home'),
              ],
            ]),
          },
        );
        return;
      }

      const header = filters?.search
        ? `<b>🔎 Search: "${escapeHtml(filters.search)}"</b>`
        : filters?.provider
          ? `<b>🏷 ${escapeHtml(filters.provider)}</b> (Page ${data.page})`
          : filters?.category
            ? `<b>🗂 ${escapeHtml(filters.category)}</b> (Page ${data.page})`
            : `<b>🛍 SSoma Products</b> (Page ${data.page})`;

      const lines = [header, ''];
      const buttons: ReturnType<typeof Markup.button.callback>[][] = [];

      for (const p of data.items) {
        const metaParts: string[] = [];
        const durLabel = formatDurationLabel(p.durationDays);
        if (durLabel) metaParts.push(durLabel);
        if (config.productBrowsing.showStockStatus !== false) {
          metaParts.push(
            p.availability === 'OUT_OF_STOCK'
              ? '❌ Out of Stock'
              : typeof p.stockCount === 'number' && p.stockCount > 0
                ? `✅ ${p.stockCount} in stock`
                : '✅ Available',
          );
        }
        const metaSuffix = metaParts.length > 0 ? ` — <i>${metaParts.join(' · ')}</i>` : '';
        lines.push(
          `• <b>${escapeHtml(p.name)}</b> — <b>${formatUsd(p.price, p.currency)}</b>${metaSuffix}`,
        );
        const btnPrefix = p.availability === 'OUT_OF_STOCK' ? '❌ ' : '';
        buttons.push([
          Markup.button.callback(
            `${btnPrefix}${p.name.slice(0, 28)} · ${formatUsd(p.price, p.currency)}`,
            buildTelegramProductViewCallback(p),
          ),
        ]);
      }

      const buildPageCb = (targetPage: number) => {
        if (filters?.provider) {
          return `cat:provider:${filters.provider.slice(0, 36)}:${targetPage}`;
        }
        if (filters?.category) {
          return `cat:filter:${filters.category.slice(0, 36)}:${targetPage}`;
        }
        return `cat:products:${targetPage}`;
      };

      const totalPages = Math.max(1, Math.ceil((data.total || data.items.length) / Math.max(1, data.limit || limit)));
      const navRow: ReturnType<typeof Markup.button.callback>[] = [];
      if (data.page > 1) {
        navRow.push(Markup.button.callback('⬅️ Prev', buildPageCb(data.page - 1)));
      }
      if (totalPages > 1) {
        navRow.push(Markup.button.callback(`${data.page}/${totalPages}`, 'cat:noop'));
      }
      if (data.hasMore) {
        navRow.push(Markup.button.callback('Next ➡️', buildPageCb(data.page + 1)));
      }
      if (navRow.length > 0) buttons.push(navRow);

      const footerRow: ReturnType<typeof Markup.button.callback>[] = [];
      if (filters?.category || filters?.provider || filters?.search) {
        footerRow.push(Markup.button.callback('⬅️ All Products', 'cat:products:1'));
      } else {
        footerRow.push(Markup.button.callback('🗂 Categories', 'cat:categories:1'));
      }
      footerRow.push(Markup.button.callback('🔎 Search', 'cat:search_prompt'));
      footerRow.push(Markup.button.callback('🏠 Main Menu', 'nav:home'));
      buttons.push(footerRow);

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard(buttons),
      });
    } catch (err) {
      await replyError(ctx, err, 'product_list');
    }
  }

  function categoryIconToEmoji(icon?: string): string {
    const clean = (icon ?? '').trim();
    if (!clean) return '🗂️';
    const map: Record<string, string> = {
      Sparkles: '✨',
      Palette: '🎨',
      Cpu: '💻',
      Cloud: '☁️',
      Briefcase: '💼',
      Layers: '🗂️',
      ShoppingBag: '🛍️',
      Globe: '🌐',
      Shield: '🛡️',
    };
    return map[clean] ?? (clean.length <= 4 ? clean : '🗂️');
  }

  async function sendCategories(ctx: Context, providedConfig?: RuntimeBotConfig, page = 1) {
    try {
      const config = providedConfig ?? (await studioConfig.getConfig());
      const snapshot = await catalogSync.getSnapshot().catch(() => null);

      let categories: Array<{
        name: string;
        slug: string;
        description: string;
        icon?: string;
        productCount: number;
      }> = [];

      // Prefer Telegram-channel-filtered categories endpoint; fall back cleanly to snapshot / public categories
      try {
        const tgCats = await api.request<
          Array<{ name: string; slug: string; description: string; icon?: string; productCount: number }>
        >({
          path: '/api/v1/bot/catalog/categories',
        });
        categories = tgCats.filter((c) => c.productCount > 0 || tgCats.length <= 12);
      } catch {
        categories = snapshot?.categories ?? [];
        if (categories.length === 0) {
          categories = await api.request<
            Array<{ name: string; slug: string; description: string; icon?: string; productCount: number }>
          >({
            path: '/api/v1/catalog/categories',
          });
        }
      }

      if (categories.length === 0) {
        await ctx.reply('No product categories are currently available.', {
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('🛍️ All Products', 'cat:products:1'),
              Markup.button.callback('🏠 Main Menu', 'nav:home'),
            ],
          ]),
        });
        return;
      }

      const orderIndex = new Map<string, number>();
      config.productBrowsing.categoryOrder.forEach((slug, idx) => orderIndex.set(slug, idx));
      const sorted = [...categories].sort((a, b) => {
        const ia = orderIndex.get(a.slug) ?? Number.MAX_SAFE_INTEGER;
        const ib = orderIndex.get(b.slug) ?? Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
        return a.name.localeCompare(b.name);
      });

      const pageSize = 12;
      const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
      const safePage = Math.min(totalPages, Math.max(1, page));
      const slice = sorted.slice((safePage - 1) * pageSize, safePage * pageSize);

      const perRow = Math.min(3, Math.max(1, config.productBrowsing.categoriesPerRow || 2));
      const flatButtons = slice.map((c) =>
        Markup.button.callback(
          `${categoryIconToEmoji(c.icon)} ${c.name} (${c.productCount})`,
          `cat:filter:${c.slug.slice(0, 38)}:1`,
        ),
      );
      const rows: ReturnType<typeof Markup.button.callback>[][] = [];
      for (let i = 0; i < flatButtons.length; i += perRow) {
        rows.push(flatButtons.slice(i, i + perRow));
      }

      if (totalPages > 1) {
        const pageRow: ReturnType<typeof Markup.button.callback>[] = [];
        if (safePage > 1) {
          pageRow.push(Markup.button.callback('⬅️ Prev Categories', `cat:categories:${safePage - 1}`));
        }
        if (safePage < totalPages) {
          pageRow.push(Markup.button.callback('More Categories ➡️', `cat:categories:${safePage + 1}`));
        }
        if (pageRow.length > 0) rows.push(pageRow);
      }

      rows.push([
        Markup.button.callback('🛍 All Products', 'cat:products:1'),
        Markup.button.callback('🔎 Search', 'cat:search_prompt'),
        Markup.button.callback('🏠 Main Menu', 'nav:home'),
      ]);

      await ctx.reply(
        `<b>🗂 Categories</b>${totalPages > 1 ? ` (${safePage}/${totalPages})` : ''}\nSelect a category to browse products:`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard(rows),
        },
      );
    } catch (err) {
      await replyError(ctx, err, 'categories');
    }
  }

  async function sendProductDetail(ctx: Context, slugOrId: string, providedConfig?: RuntimeBotConfig) {
    try {
      const config = providedConfig ?? (await studioConfig.getConfig());
      const p = await fetchTelegramProductDetail(slugOrId);

      const durationText = formatDurationLabel(p.durationDays);
      const warrantyText =
        p.warrantyEnabled && p.warrantyDays
          ? `${p.warrantyDays} days warranty`
          : p.warrantyEnabled
            ? 'Warranty covered'
            : '';

      const stockLabel =
        p.availability === 'OUT_OF_STOCK'
          ? 'Out of Stock'
          : p.availability === 'LIMITED'
            ? typeof p.stockCount === 'number' && p.stockCount > 0
              ? `Limited Stock (${p.stockCount} left)`
              : 'Limited Stock'
            : typeof p.stockCount === 'number' && p.stockCount > 0
              ? `In Stock (${p.stockCount} available)`
              : 'In Stock';

      const headerLines = [
        `<b>${escapeHtml(p.name)}</b>`,
        '',
        `💰 Price: <b>${formatUsd(p.price, p.currency)}</b>${
          p.compareAtPrice && p.compareAtPrice > p.price
            ? ` (<s>${formatUsd(p.compareAtPrice, p.currency)}</s>)`
            : ''
        }`,
        config.productBrowsing.showStockStatus !== false
          ? `📦 Availability: <b>${escapeHtml(stockLabel)}</b>`
          : '',
        durationText ? `⏳ Duration: <b>${escapeHtml(durationText)}</b>` : '',
        warrantyText ? `🛡 Warranty: <b>${escapeHtml(warrantyText)}</b>` : '',
        config.productBrowsing.showDeliveryType !== false
          ? `⚡ Delivery: <b>${formatDeliveryLabel(p.deliveryType)}</b>`
          : '',
      ].filter(Boolean);

      if (p.bulkDiscountEnabled && p.bulkPricingTiers && p.bulkPricingTiers.length > 0) {
        const tiersStr = p.bulkPricingTiers
          .slice(0, 3)
          .map((t) => `${t.minQuantity}+ @ ${formatUsd(t.unitPrice, p.currency)}`)
          .join(' · ');
        headerLines.push(`💎 Bulk Pricing: <i>${escapeHtml(tiersStr)}</i>`);
      }

      const bodyParts: string[] = [];
      if (config.productBrowsing.showDescription !== false) {
        const rawDesc = p.description || p.shortDescription || '';
        const formattedDesc = formatTelegramProductHtml(rawDesc, p.descriptionFormat);
        if (formattedDesc) bodyParts.push(formattedDesc);
      }

      if (p.benefits && p.benefits.length > 0) {
        bodyParts.push(
          `<b>Highlights:</b>\n${p.benefits
            .slice(0, 4)
            .map((b) => `• ${escapeHtml(b)}`)
            .join('\n')}`,
        );
      }
      if (p.features && p.features.length > 0) {
        bodyParts.push(`<b>Includes:</b> ${p.features.slice(0, 4).map(escapeHtml).join(' • ')}`);
      }
      const instructionsText = (p.instructions || p.deliveryInstructions || '').trim();
      if (instructionsText) {
        bodyParts.push(`<b>Delivery Notes:</b>\n${escapeHtml(instructionsText)}`);
      }

      const buyLabel = config.productBrowsing.purchaseButtonLabel?.trim() || 'Buy Now';
      const buttons: ReturnType<typeof Markup.button.callback>[][] = [];
      if (p.availability !== 'OUT_OF_STOCK') {
        buttons.push([
          Markup.button.callback(
            `🛒 ${buyLabel} · ${formatUsd(p.price, p.currency)}`,
            `buy:select:${p.id}`,
          ),
        ]);
      }
      buttons.push([
        Markup.button.callback(
          '⬅️ Back to Products',
          p.categorySlug ? `cat:filter:${p.categorySlug.slice(0, 38)}:1` : 'cat:products:1',
        ),
        Markup.button.callback('🏠 Main Menu', 'nav:home'),
      ]);
      const replyKeyboard = Markup.inlineKeyboard(buttons);

      const headerBlock = headerLines.join('\n');
      const fullBodyBlock = bodyParts.join('\n\n');
      const combined = fullBodyBlock ? `${headerBlock}\n\n${fullBodyBlock}` : headerBlock;

      const imageCandidates = Array.from(
        new Set(
          [p.image, ...(Array.isArray(p.images) ? p.images : []), p.imageUrl, p.localImage]
            .map((u) => (typeof u === 'string' ? u.trim() : ''))
            .filter(Boolean),
        ),
      );
      let photoInput: string | { source: Buffer; filename: string } | null = null;
      for (const candidate of imageCandidates) {
        photoInput = await resolvePhotoInputForTelegram(candidate).catch(() => null);
        if (photoInput) break;
      }

      if (photoInput) {
        if (combined.length <= 980) {
          try {
            await ctx.replyWithPhoto(photoInput, {
              caption: combined,
              parse_mode: 'HTML',
              ...replyKeyboard,
            });
            return;
          } catch {
            // Fall through to text fallback if photo upload or HTML caption rejects
          }
        } else {
          // Caption fits concise product card; full formatted description follows cleanly!
          const photoCaption =
            headerBlock.length <= 980 ? headerBlock : `${headerBlock.slice(0, 960)}...`;
          let photoSent = false;
          try {
            await ctx.replyWithPhoto(photoInput, {
              caption: photoCaption,
              parse_mode: 'HTML',
            });
            photoSent = true;
          } catch {
            photoSent = false;
          }

          if (photoSent) {
            const chunks = splitTelegramHtml(fullBodyBlock, 3600);
            for (let i = 0; i < chunks.length; i++) {
              const isLast = i === chunks.length - 1;
              try {
                await ctx.reply(chunks[i]!, {
                  parse_mode: 'HTML',
                  ...(isLast ? replyKeyboard : {}),
                });
              } catch {
                await ctx.reply(stripHtmlToPlainText(chunks[i]!), {
                  ...(isLast ? replyKeyboard : {}),
                });
              }
            }
            return;
          }
        }
      }

      // No image configured (or photo fallback): split cleanly into Telegram message chunks
      const textChunks = splitTelegramHtml(combined, 3600);
      for (let i = 0; i < textChunks.length; i++) {
        const isLast = i === textChunks.length - 1;
        try {
          await ctx.reply(textChunks[i]!, {
            parse_mode: 'HTML',
            ...(isLast ? replyKeyboard : {}),
          });
        } catch {
          await ctx.reply(stripHtmlToPlainText(textChunks[i]!), {
            ...(isLast ? replyKeyboard : {}),
          });
        }
      }
    } catch (err) {
      await replyError(ctx, err, 'product_detail');
    }
  }

  type PaymentMethodId = 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY';

  function formatPaymentMethodLabel(method: PaymentMethodId): string {
    if (method === 'EVC_PLUS') return 'EVC Plus';
    if (method === 'BINANCE') return 'Binance / USDT';
    return 'Sifalo Pay';
  }

  function formatPaymentMethodButton(method: PaymentMethodId): string {
    if (method === 'EVC_PLUS') return '📱 EVC Plus';
    if (method === 'BINANCE') return '🪙 Binance / USDT';
    return '💳 Sifalo Pay';
  }

  async function sendPaymentMethodPicker(
    ctx: Context,
    productIdOrSlug: string,
    providedConfig?: RuntimeBotConfig,
  ) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== 'private') {
      await ctx.reply('Purchases and payment selection must be completed in a private chat.');
      return;
    }

    try {
      void providedConfig;
      const [p, snap] = await Promise.all([
        fetchTelegramProductDetail(productIdOrSlug),
        catalogSync.getSnapshot().catch(() => null),
      ]);

      if (p.availability === 'OUT_OF_STOCK') {
        await ctx.reply(
          `<b>${escapeHtml(p.name)}</b> is currently out of stock.`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [
                Markup.button.callback('⬅️ Back to Products', 'cat:products:1'),
                Markup.button.callback('🏠 Main Menu', 'nav:home'),
              ],
            ]),
          },
        );
        return;
      }

      const rawEnabled = snap?.support?.enabledPaymentMethods ?? [];
      const enabled = rawEnabled.filter(
        (m): m is PaymentMethodId =>
          m === 'EVC_PLUS' || m === 'BINANCE' || m === 'SIFALO_PAY',
      );
      const methods: PaymentMethodId[] =
        enabled.length > 0 ? enabled : ['EVC_PLUS', 'BINANCE', 'SIFALO_PAY'];

      const rows: ReturnType<typeof Markup.button.callback>[][] = methods.map((m) => [
        Markup.button.callback(formatPaymentMethodButton(m), `buy:confirm:${m}:${p.id}`),
      ]);
      rows.push([
        Markup.button.callback('⬅️ Back to Product', buildTelegramProductViewCallback(p)),
        Markup.button.callback('🏠 Main Menu', 'nav:home'),
      ]);

      await ctx.reply(
        `<b>💳 Choose Payment Method</b>\n\nProduct: <b>${escapeHtml(p.name)}</b>\nPrice: <b>${formatUsd(p.price, p.currency)}</b>\n\nSelect how you would like to pay:`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard(rows),
        },
      );
    } catch (err) {
      await replyError(ctx, err, 'payment_select');
    }
  }

  async function sendOrderConfirmation(
    ctx: Context,
    method: PaymentMethodId,
    productIdOrSlug: string,
  ) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== 'private') {
      await ctx.reply('Order confirmation must be completed in a private chat.');
      return;
    }

    try {
      const p = await fetchTelegramProductDetail(productIdOrSlug);
      if (p.availability === 'OUT_OF_STOCK') {
        await ctx.reply(
          `<b>${escapeHtml(p.name)}</b> is currently out of stock.`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [
                Markup.button.callback('⬅️ Back to Products', 'cat:products:1'),
                Markup.button.callback('🏠 Main Menu', 'nav:home'),
              ],
            ]),
          },
        );
        return;
      }

      const lines = [
        '<b>✅ Confirm Your Order</b>',
        '',
        `Product: <b>${escapeHtml(p.name)}</b>`,
        `Price: <b>${formatUsd(p.price, p.currency)}</b>`,
        `Payment Method: <b>${escapeHtml(formatPaymentMethodLabel(method))}</b>`,
        `Delivery: <b>${formatDeliveryLabel(p.deliveryType)}</b>`,
        '',
        'Tap <b>Confirm Order</b> below to create your order and receive payment details.',
      ];

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('✅ Confirm Order', `buy:${method}:${p.id}`)],
          [
            Markup.button.callback('⬅️ Change Payment', `buy:select:${p.id}`),
            Markup.button.callback('🏠 Main Menu', 'nav:home'),
          ],
        ]),
      });
    } catch (err) {
      await replyError(ctx, err, 'order_confirm');
    }
  }

  async function handlePurchase(
    ctx: Context,
    method: PaymentMethodId,
    productId: string,
  ) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== 'private') {
      await ctx.reply('Purchases and payment instructions must be completed in a private chat.');
      return;
    }

    try {
      // 60-second stable idempotency bucket prevents duplicate orders across timeouts/retries
      const idempotencyKey = `tg:${ctx.from.id}:${productId}:${method}:${Math.floor(Date.now() / 60_000)}`;
      const tgHeaders = tgIdentityHeaders(ctx);
      const order = await api.request<{
        orderCode: string;
        productName: string;
        amount: number;
        currency: string;
      }>({
        method: 'POST',
        path: '/api/v1/bot/customer/orders',
        idempotencyKey,
        body: {
          productIdOrSlug: productId,
          quantity: 1,
          paymentMethod: method,
          idempotencyKey,
        },
        ...tgHeaders,
      });

      const initiated = await api.request<{
        payment: { paymentCode: string; amount: number; currency: string };
        instructions: {
          mode: string;
          ussdDial?: string;
          checkoutUrl?: string;
          network?: string;
          tokenContract?: string;
          recipientWallet?: string;
          paymentReference?: string;
          steps?: string[];
          message?: string;
        };
      }>({
        method: 'POST',
        path: '/api/v1/bot/customer/payments/initiate',
        idempotencyKey: `pay_init:${order.orderCode}:${method}`,
        body: {
          orderCode: order.orderCode,
          method,
          ...(method === 'SIFALO_PAY' ? { sifaloGateway: 'checkout' } : {}),
        },
        ...tgHeaders,
      });

      const inst = initiated.instructions;
      if (inst.mode === 'GATEWAY_COMPLETED') {
        await ctx.reply(
          `<b>Payment Already Verified — ${escapeHtml(order.orderCode)}</b>\n\n${escapeHtml(
            inst.message || 'Your payment for this order is already confirmed.',
          )}`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [Markup.button.callback('🔐 Access Digital Delivery', `ord:delivery:${order.orderCode}`)],
              [
                Markup.button.callback('📦 Order Status', `ord:view:${order.orderCode}`),
                Markup.button.callback('🏠 Main Menu', 'nav:home'),
              ],
            ]),
          },
        );
        return;
      }

      const lines = [
        `<b>Order Created — ${escapeHtml(order.orderCode)}</b>`,
        `Product: <b>${escapeHtml(order.productName)}</b>`,
        `Total Due: <b>${formatUsd(order.amount, order.currency)}</b>`,
        `Payment Reference: <code>${escapeHtml(initiated.payment.paymentCode)}</code>`,
        '',
      ];

      if (inst.ussdDial) {
        lines.push(`<b>EVC Plus USSD:</b> <code>${escapeHtml(inst.ussdDial)}</code>`, '');
      }
      if (inst.checkoutUrl) {
        const label = method === 'SIFALO_PAY' ? 'Sifalo Pay Checkout Link' : 'Binance Pay Link';
        lines.push(`<b>${label}:</b> ${escapeHtml(inst.checkoutUrl)}`, '');
      }
      if (inst.network && inst.recipientWallet) {
        lines.push(
          `<b>Network:</b> <code>${escapeHtml(inst.network)}</code> (USDT)`,
          `<b>Recipient Wallet:</b> <code>${escapeHtml(inst.recipientWallet)}</code>`,
          `<b>Official USDT Contract:</b> <code>${escapeHtml(inst.tokenContract ?? '')}</code>`,
          '',
        );
      }
      if (inst.steps && inst.steps.length > 0) {
        lines.push('<b>Instructions:</b>');
        inst.steps.forEach((step, idx) => {
          lines.push(`${idx + 1}. ${escapeHtml(step)}`);
        });
      }

      const payButtons: Array<
        Array<ReturnType<typeof Markup.button.callback> | ReturnType<typeof Markup.button.url>>
      > = [];

      if (inst.checkoutUrl && isTelegramSafeButtonUrl(inst.checkoutUrl)) {
        payButtons.push([
          Markup.button.url(
            method === 'SIFALO_PAY' ? '💳 Pay Now via Sifalo Pay' : '💳 Open Binance Pay',
            inst.checkoutUrl,
          ),
        ]);
      }

      payButtons.push([
        Markup.button.callback(
          method === 'SIFALO_PAY'
            ? '✅ Verify Sifalo Payment'
            : method === 'EVC_PLUS'
              ? 'Submit EVC Reference'
              : 'Submit TxHash / Verify',
          `pay:claim:${method}:${order.orderCode}`,
        ),
      ]);
      payButtons.push([
        Markup.button.callback('📦 Order Status', `ord:view:${order.orderCode}`),
        Markup.button.callback('🏠 Main Menu', 'nav:home'),
      ]);

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard(payButtons),
      });
    } catch (err) {
      await replyError(ctx, err, 'purchase');
    }
  }

  async function sendCustomerOrders(
    ctx: Context,
    page: number,
    config?: RuntimeBotConfig,
    lang: BotLocale = 'en',
  ) {
    if (!ctx.from) return;
    try {
      const cfg = config ?? (await studioConfig.getConfig());
      const data = await api.request<
        PagedResult<{
          orderCode: string;
          productName: string;
          amount: number;
          currency: string;
          status: string;
          hasDelivery: boolean;
        }>
      >({
        path: `/api/v1/bot/customer/orders?page=${page}&limit=8`,
        ...tgIdentityHeaders(ctx),
      });

      if (data.items.length === 0) {
        await ctx.reply('You do not have any SSoma orders yet.', buildMainMenuMarkup(cfg, lang));
        return;
      }

      const lines = ['<b>Your SSoma Orders</b>', ''];
      const buttons: ReturnType<typeof Markup.button.callback>[][] = [];

      for (const o of data.items) {
        lines.push(
          `• <code>${escapeHtml(o.orderCode)}</code> — ${escapeHtml(o.productName)} (${formatUsd(o.amount, o.currency)})\n  Status: <b>${formatOrderStatus(o.status)}</b>`,
        );
        buttons.push([
          Markup.button.callback(
            `${o.orderCode} — ${formatOrderStatus(o.status)}`,
            `ord:view:${o.orderCode}`,
          ),
        ]);
      }
      buttons.push([Markup.button.callback('🏠 Main Menu', 'nav:home')]);

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard(buttons),
      });
    } catch (err) {
      await replyError(ctx, err, 'orders_list');
    }
  }

  async function sendOrderDetail(ctx: Context, orderCode: string) {
    if (!ctx.from) return;
    try {
      const o = await api.request<{
        orderCode: string;
        productName: string;
        quantity: number;
        amount: number;
        currency: string;
        paymentMethod?: string | null;
        status: string;
        deliveryType?: string | null;
        hasDelivery: boolean;
        createdAt?: string;
      }>({
        path: `/api/v1/bot/customer/orders/${encodeURIComponent(orderCode)}`,
        ...tgIdentityHeaders(ctx),
      });

      const lines = [
        `<b>Order ${escapeHtml(o.orderCode)}</b>`,
        `Product: <b>${escapeHtml(o.productName)}</b> (x${o.quantity})`,
        `Amount: <b>${formatUsd(o.amount, o.currency)}</b>`,
        `Payment Method: <b>${escapeHtml(o.paymentMethod ?? 'N/A')}</b>`,
        `Status: <b>${formatOrderStatus(o.status)}</b>`,
        `Delivery Type: <b>${formatDeliveryLabel(o.deliveryType)}</b>`,
      ];

      const buttons: ReturnType<typeof Markup.button.callback>[][] = [];
      if (o.hasDelivery) {
        buttons.push([
          Markup.button.callback('Access Digital Delivery', `ord:delivery:${o.orderCode}`),
        ]);
      } else if (o.status === 'PAYMENT_PENDING' && o.paymentMethod) {
        buttons.push([
          Markup.button.callback(
            o.paymentMethod === 'SIFALO_PAY'
              ? 'Verify Sifalo Payment Status'
              : 'Submit Payment Reference',
            `pay:claim:${o.paymentMethod}:${o.orderCode}`,
          ),
        ]);
      }
      buttons.push([
        Markup.button.callback('🔄 Refresh Status', `ord:view:${o.orderCode}`),
        Markup.button.callback('📦 My Orders', 'ord:list:1'),
      ]);
      buttons.push([Markup.button.callback('🏠 Main Menu', 'nav:home')]);

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard(buttons),
      });
    } catch (err) {
      await replyError(ctx, err, 'order_detail');
    }
  }

  async function sendProtectedDelivery(ctx: Context, orderCode: string) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== 'private') {
      await ctx.reply(
        '<b>Security Restriction:</b> Digital deliveries and account credentials can only be viewed in a private 1-on-1 chat with this bot.',
        { parse_mode: 'HTML' },
      );
      return;
    }

    try {
      const deliv = await api.request<{
        orderCode: string;
        productName: string;
        deliveryType: string;
        delivery: unknown;
      }>({
        path: `/api/v1/bot/customer/orders/${encodeURIComponent(orderCode)}/delivery`,
        ...tgIdentityHeaders(ctx),
      });

      const lines = [
        `<b>Confidential Digital Delivery — ${escapeHtml(deliv.orderCode)}</b>`,
        `Product: <b>${escapeHtml(deliv.productName)}</b>`,
        `Type: <b>${formatDeliveryLabel(deliv.deliveryType)}</b>`,
        '',
        formatDeliveredPayloadHtml(deliv.delivery),
        '',
        '<i>Keep these details confidential. Do not forward sensitive credentials.</i>',
      ];

      await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        protect_content: true,
      });
    } catch (err) {
      await replyError(ctx, err, 'delivery');
    }
  }

  async function sendAccountStatus(ctx: Context, config?: RuntimeBotConfig, lang: BotLocale = 'en') {
    if (!ctx.from) return;
    const cfg = config ?? (await studioConfig.getConfig());
    try {
      const me = await api.request<{
        email?: string | null;
        fullName?: string | null;
        tgUserId?: string | null;
        tgUsername?: string | null;
        authSource?: 'TELEGRAM' | 'CLERK';
        websiteLinked?: boolean;
        registeredAt?: string | null;
        orderCount?: number;
      }>({
        path: '/api/v1/bot/customer/me',
        ...tgIdentityHeaders(ctx),
      });

      const isWebsiteLinked = me.websiteLinked === true || Boolean(me.email);
      const displayName = me.fullName || ctx.from.first_name || 'SSoma Customer';
      const username = me.tgUsername || ctx.from.username || '';
      const joinedLabel = me.registeredAt
        ? new Date(me.registeredAt).toISOString().slice(0, 10)
        : '';

      const lines = [
        isWebsiteLinked
          ? '<b>SSoma Account (Telegram + Web Synced)</b>'
          : '<b>SSoma Telegram Customer Account</b>',
        '',
        `Name: <b>${escapeHtml(displayName)}</b>`,
        ...(username ? [`Username: <code>@${escapeHtml(username)}</code>`] : []),
        `Telegram ID: <code>${escapeHtml(me.tgUserId ?? String(ctx.from.id))}</code>`,
        ...(me.email ? [`Website Email: <code>${escapeHtml(me.email)}</code>`] : []),
        ...(typeof me.orderCount === 'number' ? [`Orders: <b>${me.orderCount}</b>`] : []),
        ...(joinedLabel ? [`Registered: <code>${escapeHtml(joinedLabel)}</code>`] : []),
        '',
        isWebsiteLinked
          ? `Your Telegram purchases and website dashboard orders stay automatically synchronized.`
          : '✅ Your Telegram account is active — you can browse, buy, pay, and receive deliveries directly here without signing in on the website.\n\n<i>Optional: If you also have an SSoma website account, run <code>/link YOUR_TOKEN</code> anytime to merge your order history.</i>',
      ];

      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', ...buildMainMenuMarkup(cfg, lang) });
    } catch (err) {
      await replyError(ctx, err, 'account_status');
    }
  }

  async function sendDepositCheckoutInfo(ctx: Context, config?: RuntimeBotConfig, lang: BotLocale = 'en') {
    try {
      const cfg = config ?? (await studioConfig.getConfig());
      const site = botEnv.WEBSITE_URL.replace(/\/+$/, '');
      const dashboardUrl = `${site}/dashboard`;
      const rows: Array<
        Array<ReturnType<typeof Markup.button.callback> | ReturnType<typeof Markup.button.url>>
      > = [
        [
          Markup.button.callback('🛍️ Browse Products', 'nav:catalog'),
          Markup.button.callback('📦 My Orders', 'ord:list:1'),
        ],
      ];
      if (isTelegramSafeButtonUrl(dashboardUrl)) {
        rows.push([Markup.button.url('Open Web Store (Optional)', dashboardUrl)]);
      }
      await ctx.reply(
        `<b>Checkout &amp; Payment Methods</b>\n\nShop and pay directly inside Telegram — <b>no website login required</b>:\n• <b>EVC Plus</b> (Direct in Telegram)\n• <b>Binance Pay / USDT</b> (Direct in Telegram)\n• <b>Sifalo Pay</b> (Waafi / eDahab / Premier Wallet / Card checkout directly from Telegram)\n\nSelect any product from the catalog to start checkout safely.`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard(rows),
        },
      );
      void cfg;
      void lang;
    } catch (err) {
      await replyError(ctx, err, 'deposit_info');
    }
  }

  async function sendSupportInfo(ctx: Context, config?: RuntimeBotConfig, lang: BotLocale = 'en') {
    const cfg = config ?? (await studioConfig.getConfig());
    const snap = await catalogSync.getSnapshot().catch(() => null);
    const supportTelegram = snap?.support?.supportTelegram || botEnv.SUPPORT_HANDLE;
    const supportEmail = snap?.support?.supportEmail || botEnv.SUPPORT_EMAIL;
    const customHelp = cfg.helpAndPolicy.helpText[lang] || cfg.helpAndPolicy.helpText.en || '';
    await ctx.reply(
      `${customHelp}\n\n• Telegram Desk: ${escapeHtml(supportTelegram)}\n• Support Email: ${escapeHtml(supportEmail)}\n• Website: ${escapeHtml(botEnv.WEBSITE_URL)}/contact`,
      { parse_mode: 'HTML', ...buildMainMenuMarkup(cfg, lang) },
    );
  }

  async function sendPolicyInfo(ctx: Context, config?: RuntimeBotConfig, lang: BotLocale = 'en') {
    const cfg = config ?? (await studioConfig.getConfig());
    const policyHtml =
      cfg.helpAndPolicy.policyText[lang] ||
      cfg.helpAndPolicy.policyText.en ||
      '<b>SSoma Store Policy</b>';
    await ctx.reply(policyHtml, { parse_mode: 'HTML', ...buildMainMenuMarkup(cfg, lang) });
  }

  async function sendLatestUpdates(ctx: Context, config?: RuntimeBotConfig, lang: BotLocale = 'en') {
    const cfg = config ?? (await studioConfig.getConfig());
    const snap = await catalogSync.getSnapshot().catch(() => null);
    const available = (snap?.products ?? []).filter((p) => p.availability !== 'OUT_OF_STOCK');

    const title =
      lang === 'so'
        ? '<b>📢 Wararka &amp; Alaabta Cusub ee SSoma</b>'
        : lang === 'ar'
          ? '<b>📢 أحدث التحديثات والمنتجات في SSoma</b>'
          : '<b>📢 Latest SSoma Store Updates</b>';

    const lines: string[] = [
      title,
      '',
      `✅ <b>${available.length}</b> digital product${available.length === 1 ? '' : 's'} currently available in stock.`,
    ];

    if (available.length > 0) {
      lines.push('', '<b>Featured Available Products:</b>');
      for (const p of available.slice(0, 5)) {
        const stockText =
          typeof p.stockCount === 'number' && p.stockCount > 0 ? ` · ${p.stockCount} left` : '';
        lines.push(`• <b>${escapeHtml(p.name)}</b> — <b>${formatUsd(p.price, p.currency)}</b>${stockText}`);
      }
    }

    const buttons: Array<
      Array<ReturnType<typeof Markup.button.url> | ReturnType<typeof Markup.button.callback>>
    > = [];

    const ch = cfg.updatesChannel;
    if (ch?.enabled && ch.joinUrl && isTelegramSafeButtonUrl(ch.joinUrl)) {
      lines.push(
        '',
        `Follow <b>${escapeHtml(ch.title || 'SSoma Updates Channel')}</b> for real-time new product drops, restock alerts, and Available Products catalog updates.`,
      );
      buttons.push([Markup.button.url(`📢 Join ${ch.title || 'Updates Channel'}`, ch.joinUrl)]);
    }

    buttons.push([
      Markup.button.callback('🛍️ Browse Products', 'cat:products:1'),
      Markup.button.callback('🗂️ Categories', 'cat:categories:1'),
    ]);
    buttons.push([Markup.button.callback('🏠 Main Menu', 'nav:home')]);

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  }

  async function dispatchMenuButtonAction(
    ctx: Context,
    actionType: RuntimeMenuButton['actionType'],
    config: RuntimeBotConfig,
    lang: BotLocale,
  ) {
    switch (actionType) {
      case 'PRODUCTS':
        if (config.productBrowsing.browseMethod === 'CATEGORIES_FIRST') {
          await sendCategories(ctx, config);
        } else {
          await sendProductList(ctx, 1, undefined, config);
        }
        break;
      case 'CATEGORIES':
        await sendCategories(ctx, config);
        break;
      case 'SEARCH':
        if (ctx.from) setSession(ctx.from.id, { mode: 'AWAITING_SEARCH' });
        await ctx.reply('Type the product or brand name you want to search for:');
        break;
      case 'ORDERS':
        await sendCustomerOrders(ctx, 1, config, lang);
        break;
      case 'ACCOUNT':
        await sendAccountStatus(ctx, config, lang);
        break;
      case 'DEPOSIT_CHECKOUT':
        await sendDepositCheckoutInfo(ctx, config, lang);
        break;
      case 'HELP':
        await sendSupportInfo(ctx, config, lang);
        break;
      case 'UPDATES':
        await sendLatestUpdates(ctx, config, lang);
        break;
      case 'BOT_POLICY':
        await sendPolicyInfo(ctx, config, lang);
        break;
      case 'LANGUAGE':
        await sendLanguageMenu(ctx, config);
        break;
      default:
        await renderWelcome(ctx, config, lang);
    }
  }

  function extractTelegramErrorDetails(err: unknown): {
    telegramCode?: number;
    telegramDescription?: string;
  } {
    if (typeof err !== 'object' || err === null) return {};
    const rec = err as { response?: { error_code?: number; description?: string } };
    if (rec.response && (rec.response.error_code || rec.response.description)) {
      return {
        telegramCode: rec.response.error_code,
        telegramDescription: rec.response.description,
      };
    }
    return {};
  }

  async function replyError(ctx: Context, err: unknown, contextLabel = 'customer_bot') {
    if (err instanceof BackendApiError && err.code === 'TELEGRAM_NOT_LINKED') {
      await sendAccountStatus(ctx);
      return;
    }

    const tgErr = extractTelegramErrorDetails(err);
    const requestId =
      (err instanceof BackendApiError && err.requestId) ||
      `tgerr_${randomBytes(5).toString('hex')}`;

    // Always log the real technical error server-side (never logging tokens/secrets)
    console.error(
      JSON.stringify({
        level: 'error',
        component: 'customer-bot',
        context: contextLabel,
        requestId,
        tgUserId: ctx.from?.id,
        chatType: ctx.chat?.type,
        status: err instanceof BackendApiError ? err.status : undefined,
        code:
          err instanceof BackendApiError
            ? err.code
            : tgErr.telegramCode
              ? 'TELEGRAM_API_ERROR'
              : 'UNEXPECTED_ERROR',
        message: err instanceof Error ? err.message : String(err),
        causeDetail: err instanceof BackendApiError ? err.causeDetail : undefined,
        ...(tgErr.telegramCode ? { telegramCode: tgErr.telegramCode } : {}),
        ...(tgErr.telegramDescription ? { telegramDescription: tgErr.telegramDescription } : {}),
      }),
    );

    let customerMsg: string;
    let includeRef = false;

    if (err instanceof BackendApiError) {
      switch (err.code) {
        case 'OUT_OF_STOCK':
          customerMsg = `${err.message}\n\nBrowse /products to view currently available items.`;
          break;
        case 'INSUFFICIENT_BALANCE':
          customerMsg = err.message;
          includeRef = true;
          break;
        case 'SUPPLIER_PRICE_CHANGED':
          customerMsg = `${err.message}\n\nRe-open the product from /products to view the updated price.`;
          break;
        case 'DUPLICATE_ORDER':
          customerMsg =
            'An identical pending order was already created. Check /orders to continue or pay for it before creating another order.';
          break;
        case 'PAYMENT_ALREADY_IN_PROGRESS':
          customerMsg = `${err.message}\n\nCheck /orders to view your current payment status.`;
          break;
        case 'PAYMENT_STATUS_UNVERIFIED':
          customerMsg = `${err.message}\n\nCheck /orders in a moment before attempting another payment.`;
          includeRef = true;
          break;
        case 'NETWORK_TIMEOUT':
          customerMsg =
            contextLabel === 'purchase' || contextLabel === 'payment_claim'
              ? 'The request timed out while waiting for confirmation. No duplicate order will be created — please check /orders first before retrying.'
              : 'The SSoma store server took too long to respond. Please retry your request in a moment.';
          includeRef = true;
          break;
        case 'BACKEND_UNREACHABLE':
          customerMsg =
            'Unable to reach the SSoma store server right now. Please try again in a few moments.';
          includeRef = true;
          break;
        case 'DB_UNAVAILABLE':
          customerMsg =
            'The SSoma catalog database is momentarily reconnecting. Please try again in a few moments.';
          includeRef = true;
          break;
        case 'BOT_AUTH_UNCONFIGURED':
          customerMsg =
            'The store bot is awaiting backend authentication synchronization. Please contact support with the reference ID below.';
          includeRef = true;
          break;
        case 'RATE_LIMITED':
        case 'CHECKOUT_RATE_LIMITED':
          customerMsg = 'You are sending requests too quickly. Please wait a few seconds and try again.';
          break;
        default:
          customerMsg = err.message;
          includeRef = err.status >= 500;
          break;
      }
    } else if (tgErr.telegramCode) {
      customerMsg =
        'We could not display that screen inside Telegram right now. Our team has logged the issue — please try again or use /products.';
      includeRef = true;
    } else {
      customerMsg =
        'Something went wrong while processing your request. Please try again shortly or contact support with the reference ID below.';
      includeRef = true;
    }

    const refSuffix = includeRef ? `\n<i>Ref: <code>${escapeHtml(requestId)}</code></i>` : '';
    await ctx
      .reply(`<b>Notice:</b> ${escapeHtml(customerMsg)}${refSuffix}`, { parse_mode: 'HTML' })
      .catch(() => undefined);
  }

  // --- Callback Actions -----------------------------------------------------

  bot.action('access:verify', async (ctx) => {
    await ctx.answerCbQuery('Verifying group & channel membership...').catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, {
      command: 'start',
      forceFreshConfig: true,
      isVerifyRetry: true,
    });
    if (!gate.allowed) return;
    const pendingRef = consumePendingDeepLink(ctx.from?.id);
    if (pendingRef) {
      await ctx.reply(
        '✅ <b>Membership Verified!</b> Opening your selected product now...',
        { parse_mode: 'HTML' },
      );
      await sendProductDetail(ctx, pendingRef, gate.config);
      return;
    }
    await renderWelcome(
      ctx,
      gate.config,
      gate.lang,
      '✅ <b>Membership Verified!</b> Full access to the SSoma store bot is unlocked.',
    );
  });

  bot.action(/^lang:set:(en|so|ar)$/, async (ctx) => {
    const newLang = ctx.match[1] as BotLocale;
    await ctx.answerCbQuery().catch(() => undefined);
    if (ctx.from) {
      userLanguages.set(ctx.from.id, newLang);
      await api
        .request({
          method: 'POST',
          path: '/api/v1/bot/customer/language',
          body: { tgUserId: String(ctx.from.id), language: newLang },
          tgUserId: ctx.from.id,
          chatType: ctx.chat?.type,
        })
        .catch(() => undefined);
    }
    const gate = await enforceCustomerAccess(ctx, { command: 'language' });
    if (!gate.allowed) return;
    await renderWelcome(ctx, gate.config, newLang);
  });

  bot.action('lang:menu', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'language' });
    if (!gate.allowed) return;
    await sendLanguageMenu(ctx, gate.config);
  });

  bot.action('nav:home', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'start' });
    if (!gate.allowed) return;
    await renderWelcome(ctx, gate.config, gate.lang);
  });

  bot.action('nav:catalog', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    if (gate.config.productBrowsing.browseMethod === 'CATEGORIES_FIRST') {
      await sendCategories(ctx, gate.config);
    } else {
      await sendProductList(ctx, 1, undefined, gate.config);
    }
  });

  bot.action(/^cat:products:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    const page = Number(ctx.match[1] ?? '1');
    await sendProductList(ctx, page, undefined, gate.config);
  });

  bot.action('cat:categories', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'categories' });
    if (!gate.allowed) return;
    await sendCategories(ctx, gate.config, 1);
  });

  bot.action(/^cat:categories:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'categories' });
    if (!gate.allowed) return;
    await sendCategories(ctx, gate.config, Number(ctx.match[1] ?? '1'));
  });

  bot.action(/^cat:filter:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    await sendProductList(
      ctx,
      Number(ctx.match[2] ?? '1'),
      { category: ctx.match[1] },
      gate.config,
    );
  });

  bot.action(/^cat:filter:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    await sendProductList(ctx, 1, { category: ctx.match[1] }, gate.config);
  });

  bot.action(/^cat:provider:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    await sendProductList(
      ctx,
      Number(ctx.match[2] ?? '1'),
      { provider: ctx.match[1] },
      gate.config,
    );
  });

  bot.action('cat:noop', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
  });

  bot.action('cat:search_prompt', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'search' });
    if (!gate.allowed) return;
    if (ctx.from) setSession(ctx.from.id, { mode: 'AWAITING_SEARCH' });
    await ctx.reply('Type the product or brand name you want to search for:');
  });

  bot.action(/^prd:view:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    await sendProductDetail(ctx, ctx.match[1]!, gate.config);
  });

  bot.action(/^buy:select:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'products' });
    if (!gate.allowed) return;
    await sendPaymentMethodPicker(ctx, ctx.match[1]!, gate.config);
  });

  bot.action(/^buy:confirm:(EVC_PLUS|BINANCE|SIFALO_PAY):(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    const method = ctx.match[1] as PaymentMethodId;
    const prodId = ctx.match[2]!;
    await sendOrderConfirmation(ctx, method, prodId);
  });

  bot.action(/^buy:(EVC_PLUS|BINANCE|SIFALO_PAY):(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    const method = ctx.match[1] as PaymentMethodId;
    const prodId = ctx.match[2]!;
    await handlePurchase(ctx, method, prodId);
  });

  bot.action(/^pay:claim:(EVC_PLUS|BINANCE|SIFALO_PAY):(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    if (!ctx.from) return;
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    const method = ctx.match[1] as 'EVC_PLUS' | 'BINANCE' | 'SIFALO_PAY';
    const orderCode = ctx.match[2]!;

    if (method === 'SIFALO_PAY') {
      try {
        const res = await api.request<{
          autoVerified: boolean;
          status: string;
        }>({
          method: 'POST',
          path: '/api/v1/bot/customer/payments/claim',
          body: { orderCode },
          ...tgIdentityHeaders(ctx),
        });
        if (res.autoVerified || res.status === 'COMPLETED') {
          await ctx.reply(
            `<b>Payment Verified!</b>\nYour Sifalo Pay payment for <code>${escapeHtml(orderCode)}</code> is confirmed and digital delivery has been triggered.`,
            {
              parse_mode: 'HTML',
              ...Markup.inlineKeyboard([
                [Markup.button.callback('🔐 Access Digital Delivery', `ord:delivery:${orderCode}`)],
                [Markup.button.callback('View Order Status', `ord:view:${orderCode}`)],
              ]),
            },
          );
        } else {
          await ctx.reply(
            `<b>Payment Status: ${escapeHtml(res.status)}</b>\nYour Sifalo Pay transaction for <code>${escapeHtml(orderCode)}</code> is currently <b>${escapeHtml(res.status)}</b>. Tap Refresh once completed.`,
            {
              parse_mode: 'HTML',
              ...Markup.inlineKeyboard([
                [Markup.button.callback('Refresh Status', `ord:view:${orderCode}`)],
              ]),
            },
          );
        }
      } catch (err) {
        await replyError(ctx, err, 'payment_claim');
      }
      return;
    }

    setSession(ctx.from.id, {
      mode: 'AWAITING_PAYMENT_CLAIM',
      orderCode,
      paymentMethod: method,
    });

    if (method === 'EVC_PLUS') {
      await ctx.reply(
        `<b>Submit EVC Plus Reference for ${escapeHtml(orderCode)}</b>\n\nReply with your EVC transaction reference and optional sender phone separated by a space.\nExample: <code>TX99887766 0615123456</code>`,
        { parse_mode: 'HTML' },
      );
    } else {
      await ctx.reply(
        `<b>Submit Binance Verification for ${escapeHtml(orderCode)}</b>\n\nReply with your confirmed USDT blockchain transaction hash (TxID) — or reply <code>VERIFY</code> if you completed checkout via Binance Pay.`,
        { parse_mode: 'HTML' },
      );
    }
  });

  bot.action(/^ord:list:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    await sendCustomerOrders(ctx, Number(ctx.match[1] ?? '1'), gate.config, gate.lang);
  });

  bot.action(/^ord:view:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    await sendOrderDetail(ctx, ctx.match[1]!);
  });

  bot.action(/^ord:delivery:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    await sendProtectedDelivery(ctx, ctx.match[1]!);
  });

  bot.action('acc:status', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'account' });
    if (!gate.allowed) return;
    await sendAccountStatus(ctx, gate.config, gate.lang);
  });

  bot.action('dep:info', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'orders' });
    if (!gate.allowed) return;
    await sendDepositCheckoutInfo(ctx, gate.config, gate.lang);
  });

  bot.action('sup:info', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'support' });
    if (!gate.allowed) return;
    await sendSupportInfo(ctx, gate.config, gate.lang);
  });

  bot.action('upd:info', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'updates' });
    if (!gate.allowed) return;
    await sendLatestUpdates(ctx, gate.config, gate.lang);
  });

  bot.action('pol:info', async (ctx) => {
    await ctx.answerCbQuery().catch(() => undefined);
    const gate = await enforceCustomerAccess(ctx, { command: 'policy' });
    if (!gate.allowed) return;
    await sendPolicyInfo(ctx, gate.config, gate.lang);
  });

  // --- Guided Text & Reply Keyboard Handler --------------------------------

  bot.on('text', async (ctx) => {
    if (!ctx.from) return;
    const text = ctx.message.text.trim();
    if (text.startsWith('/')) return;

    const gate = await enforceCustomerAccess(ctx);
    if (!gate.allowed) return;

    // Match visible Reply Keyboard labels dynamically across configured languages
    const matchedButton = gate.config.menuLayout.buttons.find((btn) => {
      if (!btn.visible || btn.actionType === 'CUSTOM_URL') return false;
      const emoji = btn.emoji?.trim() ?? '';
      const candidates = [btn.label, btn.labelSo, btn.labelAr]
        .filter((l): l is string => Boolean(l && l.trim()))
        .flatMap((l) => [l.trim(), emoji ? `${emoji} ${l.trim()}` : l.trim()]);
      return candidates.includes(text);
    });

    if (matchedButton) {
      await dispatchMenuButtonAction(ctx, matchedButton.actionType, gate.config, gate.lang);
      return;
    }

    const state = getSession(ctx.from.id);
    if (!state) {
      try {
        const snapshot = await catalogSync.getSnapshot();
        const answer = answerCustomerQuestion({
          question: text,
          snapshot,
          websiteUrl: botEnv.WEBSITE_URL,
        });
        await ctx.reply(answer.html, {
          parse_mode: 'HTML',
          ...(answer.keyboard ?? buildMainMenuMarkup(gate.config, gate.lang)),
        });
      } catch (err) {
        await replyError(ctx, err, 'customer_qa');
      }
      return;
    }

    sessions.delete(ctx.from.id);

    if (state.mode === 'AWAITING_SEARCH') {
      await sendProductList(ctx, 1, { search: text }, gate.config);
      return;
    }

    if (state.mode === 'AWAITING_PAYMENT_CLAIM' && state.orderCode) {
      try {
        let body: Record<string, unknown>;
        if (state.paymentMethod === 'EVC_PLUS') {
          const [ref, phone] = text.split(/\s+/);
          body = {
            orderCode: state.orderCode,
            reference: ref,
            ...(phone ? { payerPhone: phone } : {}),
          };
        } else if (text.toUpperCase() === 'VERIFY') {
          body = { orderCode: state.orderCode };
        } else {
          body = {
            orderCode: state.orderCode,
            txHash: text,
          };
        }

        const res = await api.request<{
          autoVerified: boolean;
          status: string;
        }>({
          method: 'POST',
          path: '/api/v1/bot/customer/payments/claim',
          body,
          ...tgIdentityHeaders(ctx),
        });

        if (res.autoVerified) {
          await ctx.reply(
            `<b>Payment Verified!</b>\nYour payment for <code>${escapeHtml(state.orderCode)}</code> was verified automatically and digital fulfillment has been triggered.`,
            {
              parse_mode: 'HTML',
              ...Markup.inlineKeyboard([
                [Markup.button.callback('🔐 Access Digital Delivery', `ord:delivery:${state.orderCode}`)],
                [Markup.button.callback('View Order Status', `ord:view:${state.orderCode}`)],
              ]),
            },
          );
        } else {
          await ctx.reply(
            `<b>Reference Submitted for Verification</b>\nYour payment reference for <code>${escapeHtml(state.orderCode)}</code> is now under administrator verification. You will be notified as soon as it is approved.`,
            {
              parse_mode: 'HTML',
              ...Markup.inlineKeyboard([
                [Markup.button.callback('Track Order Status', `ord:view:${state.orderCode}`)],
              ]),
            },
          );
        }
      } catch (err) {
        await replyError(ctx, err, 'payment_claim');
      }
    }
  });

  bot.catch(async (err, ctx) => {
    await replyError(ctx, err, 'uncaught_update');
  });

  return bot;
}
