import { Markup } from 'telegraf';
import type { CatalogSnapshot, SyncedProduct } from './catalogSyncService.js';
import {
  buildTelegramProductViewCallback,
  escapeHtml,
  formatDeliveryLabel,
  formatDurationLabel,
  formatUsd,
  isTelegramSafeButtonUrl,
  stripHtmlToPlainText,
} from './formatters.js';

export type CustomerLang = 'en' | 'so';

export type CustomerIntent =
  | 'GREETING'
  | 'LIST_ALL'
  | 'SPECIAL_OFFERS'
  | 'COMPARE'
  | 'PRICE'
  | 'STOCK'
  | 'DELIVERY'
  | 'RECOMMEND'
  | 'DETAIL'
  | 'UNKNOWN';

export interface CustomerQaReply {
  html: string;
  lang: CustomerLang;
  intent: CustomerIntent;
  matchedProductIds: string[];
  keyboard?: ReturnType<typeof Markup.inlineKeyboard>;
}

const SOMALI_MARKERS = new Set([
  'maxaa',
  'maxaad',
  'maxay',
  'imisa',
  'qiimo',
  'qiimaha',
  'qiimihiisa',
  'qiimahooda',
  'alaab',
  'alaabta',
  'alaabo',
  'alaabaha',
  'haysaa',
  'haysaan',
  'hayaa',
  'diyaar',
  'yaal',
  'yaalla',
  'sidee',
  'hel',
  'helaa',
  'gaarsiin',
  'gaarsiiyaa',
  'isticmaal',
  'isticmaalaa',
  'isbarbar',
  'farqi',
  'farqiga',
  'iyo',
  'ama',
  'kee',
  'tee',
  'fiican',
  'wanaagsan',
  'rabaa',
  'doonayaa',
  'baahan',
  'adeeg',
  'adeegyo',
  'dhammaan',
  'liiska',
  'mahadsanid',
  'mahadsan',
  'asc',
  'salaan',
  'subax',
  'galab',
  'fiid',
  'weeye',
  'miyaa',
  'miyay',
  'dhamaatay',
  'dhimis',
  'lacag',
  'lacagta',
  'bixin',
  'bixiyaa',
  'talo',
  'fadlan',
  'soomaali',
  'sheeg',
  'faahfaahin',
]);

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'for',
  'to',
  'of',
  'in',
  'on',
  'with',
  'is',
  'are',
  'was',
  'do',
  'does',
  'you',
  'your',
  'we',
  'me',
  'my',
  'i',
  'have',
  'has',
  'what',
  'which',
  'how',
  'much',
  'many',
  'price',
  'cost',
  'pricing',
  'stock',
  'available',
  'availability',
  'deliver',
  'delivery',
  'redeem',
  'redemption',
  'instructions',
  'compare',
  'versus',
  'vs',
  'difference',
  'between',
  'recommend',
  'best',
  'need',
  'want',
  'looking',
  'product',
  'products',
  'all',
  'list',
  'show',
  'tell',
  'about',
  'can',
  'get',
  'please',
  'sell',
  'buy',
  'purchase',
  'give',
  ...SOMALI_MARKERS,
]);

// Concept expansion groups ONLY boost scores against actual live database fields
const NEED_SYNONYMS: Record<string, string[]> = {
  ai: ['ai', 'gpt', 'chatgpt', 'openai', 'reasoning', 'writing', 'coding', 'copilot', 'qoraal'],
  music: ['music', 'spotify', 'audio', 'streaming', 'song', 'podcast', 'hees', 'muusik'],
  design: ['design', 'canva', 'graphic', 'template', 'brand', 'poster', 'naqshad', 'sawir'],
  video: ['video', 'capcut', 'edit', 'editing', 'creator', 'youtube', 'tiktok', 'muuqaal'],
  gaming: ['game', 'gaming', 'playstation', 'psn', 'ps5', 'ps4', 'console', 'wallet', 'ciyaar'],
  security: ['vpn', 'security', 'cloud', 'privacy', 'storage', 'ammaan'],
};

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9$\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(raw: string): string[] {
  return normalizeText(raw)
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[b.length]!;
}

function fuzzyTokenMatch(queryToken: string, candidateWords: string[]): number {
  if (candidateWords.length === 0) return 0;
  let best = 0;
  for (const w of candidateWords) {
    if (w === queryToken) return 1.0;
    if (w.length >= 4 && queryToken.length >= 4 && (w.includes(queryToken) || queryToken.includes(w))) {
      best = Math.max(best, 0.85);
      continue;
    }
    const maxDist = queryToken.length >= 7 ? 2 : queryToken.length >= 4 ? 1 : 0;
    if (maxDist > 0 && Math.abs(w.length - queryToken.length) <= maxDist) {
      const dist = levenshtein(queryToken, w);
      if (dist <= maxDist) {
        best = Math.max(best, dist === 1 ? 0.78 : 0.65);
      }
    }
  }
  return best;
}

export function detectLanguage(text: string): CustomerLang {
  const words = normalizeText(text).split(' ').filter(Boolean);
  let somaliHits = 0;
  for (const w of words) {
    if (SOMALI_MARKERS.has(w)) somaliHits++;
  }
  if (somaliHits >= 1) return 'so';
  return 'en';
}

function scoreProduct(queryNorm: string, queryTokens: string[], p: SyncedProduct): number {
  const nameNorm = normalizeText(p.name);
  const slugNorm = normalizeText(p.slug.replace(/-/g, ' '));
  const provNorm = normalizeText(p.providerName ?? '');
  const catNorm = normalizeText((p.categorySlug ?? '').replace(/-/g, ' '));
  const descPlain = stripHtmlToPlainText(p.description || '');
  const descNorm = normalizeText(
    `${p.shortDescription} ${descPlain} ${(p.benefits ?? []).join(' ')} ${(p.features ?? []).join(' ')}`,
  );

  let score = 0;

  if (nameNorm && queryNorm.includes(nameNorm)) score += 140;
  if (provNorm && provNorm.length >= 3 && queryNorm.includes(provNorm)) score += 90;

  const titleWords = Array.from(new Set([...nameNorm.split(' '), ...slugNorm.split(' '), ...provNorm.split(' ')].filter((w) => w.length >= 2)));
  const bodyWords = Array.from(new Set([...catNorm.split(' '), ...descNorm.split(' ')].filter((w) => w.length >= 3)));

  // Expand query tokens with concept synonyms if applicable
  const expanded = new Set<string>(queryTokens);
  for (const tok of queryTokens) {
    for (const group of Object.values(NEED_SYNONYMS)) {
      if (group.some((alias) => levenshtein(tok, alias) <= (tok.length >= 6 ? 1 : 0))) {
        for (const alias of group) expanded.add(alias);
      }
    }
  }

  for (const qt of queryTokens) {
    const titleScore = fuzzyTokenMatch(qt, titleWords);
    if (titleScore > 0) {
      score += titleScore * 55;
      continue;
    }
    const bodyScore = fuzzyTokenMatch(qt, bodyWords);
    if (bodyScore > 0) {
      score += bodyScore * 20;
    }
  }

  // Gentle bonus from concept synonym overlap
  for (const syn of expanded) {
    if (queryTokens.includes(syn)) continue;
    if (titleWords.includes(syn)) score += 18;
    else if (bodyWords.includes(syn)) score += 10;
  }

  return score;
}

export function matchProducts(
  query: string,
  products: SyncedProduct[],
  minScore = 24,
): Array<{ product: SyncedProduct; score: number }> {
  const qNorm = normalizeText(query);
  const qTokens = tokenize(query);
  if (qTokens.length === 0 && qNorm.length < 2) return [];

  const ranked = products
    .map((product) => ({ product, score: scoreProduct(qNorm, qTokens, product) }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score);

  return ranked;
}

function extractComparePair(
  rawQuery: string,
  products: SyncedProduct[],
): { pair: SyncedProduct[]; unmatchedSegments: string[] } {
  const cleaned = normalizeText(rawQuery)
    .replace(/\b(compare|between|difference|which is better|isbarbar dhig|farqiga|kee fiican)\b/g, ' ')
    .trim();

  const splitParts = cleaned
    .split(/\b(?:vs|versus|and|or|with|iyo|ama)\b|,/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  if (splitParts.length >= 2) {
    const matched: SyncedProduct[] = [];
    const unmatched: string[] = [];
    for (const seg of splitParts.slice(0, 3)) {
      const m = matchProducts(seg, products, 26);
      const best = m.find((x) => !matched.some((existing) => existing.id === x.product.id));
      if (best) {
        matched.push(best.product);
      } else {
        unmatched.push(seg);
      }
    }
    if (matched.length >= 2 || (matched.length === 1 && unmatched.length >= 1)) {
      return { pair: matched.slice(0, 2), unmatchedSegments: unmatched };
    }
  }

  const allMatches = matchProducts(rawQuery, products, 26);
  return { pair: allMatches.slice(0, 2).map((m) => m.product), unmatchedSegments: [] };
}

function productUrl(websiteUrl: string, slug: string): string {
  const base = websiteUrl.replace(/\/+$/, '');
  return `${base}/products/${encodeURIComponent(slug)}`;
}

function stockBadge(p: SyncedProduct, lang: CustomerLang): string {
  if (p.availability === 'OUT_OF_STOCK') {
    return lang === 'so' ? 'Dhammaatay (Out of Stock)' : 'Out of Stock';
  }
  const countStr = typeof p.stockCount === 'number' && p.stockCount > 0 ? ` (${p.stockCount})` : '';
  if (p.availability === 'LIMITED') {
    return lang === 'so'
      ? `Tirada Kooban${countStr} (Limited Stock)`
      : `Limited Stock${countStr}`;
  }
  return lang === 'so' ? `Diyaar ah${countStr} (In Stock)` : `In Stock${countStr}`;
}

function hasDiscount(p: SyncedProduct): boolean {
  return typeof p.compareAtPrice === 'number' && p.compareAtPrice > p.price;
}

function priceLine(p: SyncedProduct): string {
  const current = formatUsd(p.price, p.currency);
  if (hasDiscount(p)) {
    const orig = p.compareAtPrice as number;
    const pct = Math.round(((orig - p.price) / orig) * 100);
    return `<b>${current}</b> (<s>${formatUsd(orig, p.currency)}</s> — Save ${pct}%)`;
  }
  return `<b>${current}</b>`;
}

function productButtons(p: SyncedProduct) {
  const rows: ReturnType<typeof Markup.button.callback>[][] = [];
  if (p.availability !== 'OUT_OF_STOCK') {
    rows.push([
      Markup.button.callback('Buy with EVC Plus', `buy:EVC_PLUS:${p.id}`),
      Markup.button.callback('Buy with Binance', `buy:BINANCE:${p.id}`),
    ]);
    rows.push([
      Markup.button.callback('💳 Pay with Sifalo Pay', `buy:SIFALO_PAY:${p.id}`),
    ]);
  }
  rows.push([
    Markup.button.callback('Full Details', buildTelegramProductViewCallback(p)),
    Markup.button.callback('All Products', 'cat:products:1'),
  ]);
  return Markup.inlineKeyboard(rows);
}

export function classifyIntent(rawText: string): CustomerIntent {
  const norm = normalizeText(rawText);
  const words = norm.split(' ').filter(Boolean);

  if (
    words.length <= 3 &&
    words.some((w) =>
      ['hi', 'hello', 'hey', 'hola', 'asc', 'salaam', 'salam', 'subax', 'galab'].includes(w),
    )
  ) {
    return 'GREETING';
  }

  if (/\b(vs|versus|compare|difference|which is better|isbarbar|farqi|farqiga|kee fiican)\b/.test(norm)) {
    return 'COMPARE';
  }

  if (/\b(offer|offers|discount|discounts|promo|sale|deal|deals|dhimis|qiimo dhimis)\b/.test(norm)) {
    return 'SPECIAL_OFFERS';
  }

  if (
    /\b(all products|available products|what do you sell|catalog|catalogue|everything|show products|list products|dhammaan alaabta|alaabta la heli karo|maxaad iibisaan|liiska alaabta|alaabaha)\b/.test(
      norm,
    )
  ) {
    return 'LIST_ALL';
  }

  if (/\b(deliver|delivery|redeem|redemption|instructions|activate|activation|receive|get it|how do i use|sidee|gaarsiin|hel|helaa|isticmaal|furid)\b/.test(norm)) {
    return 'DELIVERY';
  }

  if (/\b(stock|available|availability|in stock|sold out|out of stock|diyaar|haysaa|haysaan|hayaa|yaal|dhamaatay)\b/.test(norm)) {
    return 'STOCK';
  }

  if (/\b(price|cost|pricing|how much|usd|imisa|qiimo|qiimaha|qiimihiisa|lacag)\b/.test(norm)) {
    return 'PRICE';
  }

  if (/\b(recommend|suggest|looking for|best for|i need|i want|help me choose|waxaan rabaa|baahan|talo)\b/.test(norm)) {
    return 'RECOMMEND';
  }

  return 'DETAIL';
}

export function answerCustomerQuestion(params: {
  question: string;
  snapshot: CatalogSnapshot;
  websiteUrl: string;
}): CustomerQaReply {
  const { question, snapshot, websiteUrl } = params;
  const lang = detectLanguage(question);
  const intent = classifyIntent(question);
  const allPublished = snapshot.products;
  const availableProducts = allPublished.filter((p) => p.availability !== 'OUT_OF_STOCK');

  const staleNotice = snapshot.stale
    ? lang === 'so'
      ? '\n\n<i>Fiiro: Xogta waxaa la soo cusbooneysiiyay dhowaan; adeegga dambe ayaa hadda xirmay muddo yar.</i>'
      : '\n\n<i>Note: Showing most recent synced catalog snapshot while backend reconnects.</i>'
    : '';

  if (intent === 'GREETING') {
    const html =
      lang === 'so'
        ? [
            '<b>Kusoo dhawoow SSoma!</b>',
            '',
            'Waxaan kaa caawin karaa dhammaan alaabta rasmiga ah ee hadda diyaarka ah. Waxaad i weydiin kartaa:',
            '• <i>"Dhammaan alaabta la heli karo"</i>',
            '• <i>"ChatGPT Plus imisa weeye?"</i>',
            '• <i>"Isbarbar dhig ChatGPT Plus iyo Canva Pro"</i>',
            '• <i>"Sidee loo helaa ama loo adeegsadaa Spotify?"</i>',
          ].join('\n')
        : [
            '<b>Welcome to SSoma Store Support!</b>',
            '',
            'I am connected directly to the live SSoma catalog. Feel free to ask:',
            '• <i>"Show all available products"</i>',
            '• <i>"How much is ChatGPT Plus?"</i>',
            '• <i>"Compare ChatGPT Plus and Canva Pro"</i>',
            '• <i>"How do I redeem Spotify Premium?"</i>',
          ].join('\n');

    return {
      html,
      lang,
      intent,
      matchedProductIds: [],
      keyboard: Markup.inlineKeyboard([
        [
          Markup.button.callback('Browse Catalog', 'cat:products:1'),
          Markup.button.callback('Categories', 'cat:categories'),
        ],
      ]),
    };
  }

  if (allPublished.length === 0) {
    const html =
      lang === 'so'
        ? '<b>Alaab la daabacay hadda ma jiraan.</b>\nFadlan dib u hubi dhowaan ama la xiriir taageerada.'
        : '<b>No published products are currently available in the catalog.</b>\nPlease check back shortly or contact SSoma support.';
    return { html: html + staleNotice, lang, intent, matchedProductIds: [] };
  }

  if (intent === 'LIST_ALL') {
    const header =
      lang === 'so'
        ? `<b>Alaabta Hadda Diyaarka ah (${availableProducts.length})</b>`
        : `<b>Available SSoma Products (${availableProducts.length})</b>`;

    const displayList = allPublished.slice(0, 12);
    const lines = [header, ''];
    const btns: ReturnType<typeof Markup.button.callback>[][] = [];

    for (const p of displayList) {
      lines.push(
        `• <b>${escapeHtml(p.name)}</b> — ${priceLine(p)}\n  ${escapeHtml(stockBadge(p, lang))} &middot; ${escapeHtml(formatDeliveryLabel(p.deliveryType))}\n  <a href="${escapeHtml(productUrl(websiteUrl, p.slug))}">View Product</a>`,
      );
    }
    if (allPublished.length > 12) {
      lines.push('', `<i>Showing 12 of ${allPublished.length}. Browse full catalog: ${escapeHtml(websiteUrl)}/products</i>`);
    }

    for (const p of displayList.slice(0, 4)) {
      btns.push([
        Markup.button.callback(
          `${p.name.slice(0, 28)} (${formatUsd(p.price, p.currency)})`,
          buildTelegramProductViewCallback(p),
        ),
      ]);
    }
    btns.push([Markup.button.callback('Main Menu', 'nav:home')]);

    return {
      html: lines.join('\n') + staleNotice,
      lang,
      intent,
      matchedProductIds: displayList.map((p) => p.id),
      keyboard: Markup.inlineKeyboard(btns),
    };
  }

  if (intent === 'SPECIAL_OFFERS') {
    const offers = allPublished.filter((p) => hasDiscount(p) && p.availability !== 'OUT_OF_STOCK');
    if (offers.length === 0) {
      const html =
        lang === 'so'
          ? `<b>Qiimo Dhimis Gaar ah Hadda Ma Jirto.</b>\nDhammaan alaabtayada hadda waxay ku jiraan qiimahooda caadiga ah. Eeg bogga: ${escapeHtml(websiteUrl)}/products`
          : `<b>No Active Promotional Discounts Right Now.</b>\nAll products are currently listed at verified everyday catalog prices: ${escapeHtml(websiteUrl)}/products`;
      return {
        html: html + staleNotice,
        lang,
        intent,
        matchedProductIds: [],
        keyboard: Markup.inlineKeyboard([[Markup.button.callback('Browse Catalog', 'cat:products:1')]]),
      };
    }

    const lines = [
      lang === 'so'
        ? `<b>Qiimo Dhimisyada Hadda Jira (${offers.length})</b>`
        : `<b>Active Special Offers (${offers.length})</b>`,
      '',
    ];
    for (const p of offers.slice(0, 8)) {
      const offerUrl = productUrl(websiteUrl, p.slug);
      const linkPart = isTelegramSafeButtonUrl(offerUrl)
        ? `<a href="${escapeHtml(offerUrl)}">View Offer</a>`
        : escapeHtml(offerUrl);
      lines.push(
        `• <b>${escapeHtml(p.name)}</b> — ${priceLine(p)}\n  ${escapeHtml(stockBadge(p, lang))} &middot; ${linkPart}`,
      );
    }
    return {
      html: lines.join('\n') + staleNotice,
      lang,
      intent,
      matchedProductIds: offers.map((o) => o.id),
      keyboard: Markup.inlineKeyboard(
        offers
          .slice(0, 4)
          .map((p) => [Markup.button.callback(`${p.name.slice(0, 32)}`, buildTelegramProductViewCallback(p))]),
      ),
    };
  }

  if (intent === 'COMPARE') {
    const { pair, unmatchedSegments } = extractComparePair(question, allPublished);
    if (pair.length < 2) {
      const missingMsg =
        unmatchedSegments.length > 0
          ? unmatchedSegments.map((s) => `"${escapeHtml(s)}"`).join(', ')
          : '';
      const html =
        lang === 'so'
          ? `Ma helin laba alaabood oo la isbarbar dhigo${missingMsg ? ` (${missingMsg} lama helin)` : ''}. Fadlan sheeg laba magac oo sax ah, tusaale: <i>"Isbarbar dhig ChatGPT Plus iyo Canva Pro"</i>.`
          : `I could not match two published products to compare${missingMsg ? ` (could not find ${missingMsg})` : ''}. Try mentioning two product names, e.g. <i>"Compare ChatGPT Plus and Canva Pro"</i>.`;
      return {
        html: html + staleNotice,
        lang,
        intent,
        matchedProductIds: pair.map((p) => p.id),
      };
    }

    const [a, b] = pair as [SyncedProduct, SyncedProduct];
    const lines = [
      lang === 'so' ? '<b>Isbarbardhigga Alaabta (Live Catalog)</b>' : '<b>Live Product Comparison</b>',
      '',
    ];

    for (const [idx, item] of [a, b].entries()) {
      const benefits = item.benefits?.slice(0, 2).join('; ') || item.shortDescription;
      lines.push(
        `<b>${idx + 1}. ${escapeHtml(item.name)}</b>`,
        `• ${lang === 'so' ? 'Qiimaha' : 'Price'}: ${priceLine(item)}`,
        `• ${lang === 'so' ? 'Diyaar' : 'Stock'}: <b>${escapeHtml(stockBadge(item, lang))}</b>`,
        `• ${lang === 'so' ? 'Gaarsiinta' : 'Delivery'}: <b>${escapeHtml(formatDeliveryLabel(item.deliveryType))}</b>`,
        benefits ? `• ${lang === 'so' ? 'Faa’iidooyin' : 'Benefits'}: ${escapeHtml(benefits)}` : '',
        item.deliveryInstructions
          ? `• ${lang === 'so' ? 'Tilmaamaha' : 'Redeem'}: ${escapeHtml(item.deliveryInstructions)}`
          : '',
        `• ${lang === 'so' ? 'Bogga Alaabta' : 'Link'}: ${escapeHtml(productUrl(websiteUrl, item.slug))}`,
        '',
      );
    }

    return {
      html: lines.filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n') + staleNotice,
      lang,
      intent,
      matchedProductIds: [a.id, b.id],
      keyboard: Markup.inlineKeyboard([
        [
          Markup.button.callback(`View ${a.name.slice(0, 18)}`, buildTelegramProductViewCallback(a)),
          Markup.button.callback(`View ${b.name.slice(0, 18)}`, buildTelegramProductViewCallback(b)),
        ],
      ]),
    };
  }

  // Match products for PRICE / STOCK / DELIVERY / RECOMMEND / DETAIL
  const pool = intent === 'RECOMMEND' ? availableProducts : allPublished;
  const matches = matchProducts(question, pool, intent === 'RECOMMEND' ? 18 : 24);

  if (matches.length === 0) {
    if (intent === 'RECOMMEND') {
      const top = availableProducts.slice(0, 4);
      const lines = [
        lang === 'so'
          ? '<b>Alaabta Hadda La Heli Karo Ee Lagu Talinayo</b>'
          : '<b>Top Available Products Right Now</b>',
        '',
      ];
      for (const p of top) {
        lines.push(
          `• <b>${escapeHtml(p.name)}</b> — ${priceLine(p)}\n  ${escapeHtml(p.shortDescription || formatDeliveryLabel(p.deliveryType))}\n  ${escapeHtml(productUrl(websiteUrl, p.slug))}`,
        );
      }
      return {
        html: lines.join('\n') + staleNotice,
        lang,
        intent,
        matchedProductIds: top.map((p) => p.id),
        keyboard: Markup.inlineKeyboard(
          top.map((p) => [Markup.button.callback(p.name.slice(0, 34), buildTelegramProductViewCallback(p))]),
        ),
      };
    }

    const sampleNames = availableProducts
      .slice(0, 4)
      .map((p) => escapeHtml(p.name))
      .join(', ');
    const html =
      lang === 'so'
        ? `Waan ka xumahay, alaabtaas kama helin liiska hadda la daabacay ee SSoma.\n\nAlaabta hadda diyaarka ah waxaa ka mid ah: <b>${sampleNames || 'Eeg bogga alaabta'}</b>.\nBogga rasmiga ah: ${escapeHtml(websiteUrl)}/products`
        : `I could not find that product in the live published SSoma catalog.\n\nCurrently available items include: <b>${sampleNames || 'Browse storefront'}</b>.\nBrowse full catalog: ${escapeHtml(websiteUrl)}/products`;

    return {
      html: html + staleNotice,
      lang,
      intent: 'UNKNOWN',
      matchedProductIds: [],
      keyboard: Markup.inlineKeyboard([
        [
          Markup.button.callback('Browse All Products', 'cat:products:1'),
          Markup.button.callback('Support', 'sup:info'),
        ],
      ]),
    };
  }

  const best = matches[0]!.product;

  if (intent === 'RECOMMEND' && matches.length > 1) {
    const picks = matches.slice(0, 3).map((m) => m.product);
    const lines = [
      lang === 'so' ? '<b>Alaabta Ku Habboon Baahidaada</b>' : '<b>Recommended Products for Your Needs</b>',
      '',
    ];
    for (const p of picks) {
      lines.push(
        `• <b>${escapeHtml(p.name)}</b> — ${priceLine(p)}\n  <i>${escapeHtml(p.shortDescription || formatDeliveryLabel(p.deliveryType))}</i>\n  ${escapeHtml(stockBadge(p, lang))} &middot; ${escapeHtml(productUrl(websiteUrl, p.slug))}`,
      );
    }
    return {
      html: lines.join('\n') + staleNotice,
      lang,
      intent,
      matchedProductIds: picks.map((p) => p.id),
      keyboard: Markup.inlineKeyboard(
        picks.map((p) => [Markup.button.callback(`View ${p.name.slice(0, 26)}`, buildTelegramProductViewCallback(p))]),
      ),
    };
  }

  if (intent === 'PRICE') {
    const availLine =
      best.availability === 'OUT_OF_STOCK'
        ? lang === 'so'
          ? 'Fiiro: Alaabtani hadda way dhammaatay (Out of Stock).'
          : 'Note: This product is currently out of stock.'
        : lang === 'so'
          ? `Diyaar: <b>${escapeHtml(stockBadge(best, lang))}</b>`
          : `Availability: <b>${escapeHtml(stockBadge(best, lang))}</b>`;

    const html =
      lang === 'so'
        ? [
            `<b>${escapeHtml(best.name)}</b>`,
            `Qiimaha: ${priceLine(best)}`,
            availLine,
            `Gaarsiinta: <b>${escapeHtml(formatDeliveryLabel(best.deliveryType))}</b>`,
            best.benefits?.[0] ? `Faa’iido: ${escapeHtml(best.benefits[0])}` : '',
            `Bogga Alaabta: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `<b>${escapeHtml(best.name)}</b>`,
            `Price: ${priceLine(best)}`,
            availLine,
            `Delivery: <b>${escapeHtml(formatDeliveryLabel(best.deliveryType))}</b>`,
            best.benefits?.[0] ? `Key Benefit: ${escapeHtml(best.benefits[0])}` : '',
            `Product Page: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
          ]
            .filter(Boolean)
            .join('\n');

    return {
      html: html + staleNotice,
      lang,
      intent,
      matchedProductIds: [best.id],
      keyboard: productButtons(best),
    };
  }

  if (intent === 'STOCK') {
    const out = best.availability === 'OUT_OF_STOCK';
    const html =
      lang === 'so'
        ? [
            `<b>Xaaladda Kaydka — ${escapeHtml(best.name)}</b>`,
            `Xaaladda: <b>${escapeHtml(stockBadge(best, lang))}</b>`,
            `Qiimaha: ${priceLine(best)}`,
            out
              ? 'Alaabtani hadda ma diyaarsana. Fadlan eeg alaabta kale ama dib u hubi dhowaan.'
              : 'Haa, hadda way diyaar tahay oo isla markiiba waad dalban kartaa.',
            `Bogga Alaabta: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
          ].join('\n')
        : [
            `<b>Stock Check — ${escapeHtml(best.name)}</b>`,
            `Availability: <b>${escapeHtml(stockBadge(best, lang))}</b>`,
            `Price: ${priceLine(best)}`,
            out
              ? 'This product is currently unavailable / sold out. Please check back later or browse alternatives.'
              : 'Yes, this product is currently in stock and ready to order.',
            `Product Page: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
          ].join('\n');

    return {
      html: html + staleNotice,
      lang,
      intent,
      matchedProductIds: [best.id],
      keyboard: productButtons(best),
    };
  }

  if (intent === 'DELIVERY') {
    const deliveryDesc =
      best.deliveryInstructions?.trim() ||
      (lang === 'so'
        ? 'Marka lacagta la xaqiijiyo, alaabta waxaa si degdeg ah loogu soo diraa Dashboard-kaaga iyo sheekada gaarka ah ee Telegram (/delivery).'
        : 'Once payment is verified, delivery is dispatched to your encrypted Customer Dashboard and private Telegram chat (/delivery).');

    const html =
      lang === 'so'
        ? [
            `<b>Gaarsiinta &amp; Isticmaalka — ${escapeHtml(best.name)}</b>`,
            `Nooca Gaarsiinta: <b>${escapeHtml(formatDeliveryLabel(best.deliveryType))}</b>`,
            `Tilmaamaha: ${escapeHtml(deliveryDesc)}`,
            `Qiimaha: ${priceLine(best)} (${escapeHtml(stockBadge(best, lang))})`,
            `Bogga Alaabta: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
          ].join('\n')
        : [
            `<b>Delivery &amp; Redemption — ${escapeHtml(best.name)}</b>`,
            `Delivery Format: <b>${escapeHtml(formatDeliveryLabel(best.deliveryType))}</b>`,
            `Redemption Instructions: ${escapeHtml(deliveryDesc)}`,
            `Price: ${priceLine(best)} (${escapeHtml(stockBadge(best, lang))})`,
            `Product Page: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
          ].join('\n');

    return {
      html: html + staleNotice,
      lang,
      intent,
      matchedProductIds: [best.id],
      keyboard: productButtons(best),
    };
  }

  // DETAIL (Full synced product breakdown)
  const dur = formatDurationLabel(best.durationDays);
  const warranty = best.warrantyEnabled
    ? best.warrantyDays
      ? `${best.warrantyDays} days`
      : 'Included'
    : '';
  const descClean = stripHtmlToPlainText(best.description || best.shortDescription);
  const lines = [
    `<b>${escapeHtml(best.name)}</b>`,
    best.providerName
      ? `${lang === 'so' ? 'Bixiyaha' : 'Provider'}: <b>${escapeHtml(best.providerName)}</b>`
      : '',
    `${lang === 'so' ? 'Qiimaha' : 'Price'}: ${priceLine(best)}`,
    dur ? `${lang === 'so' ? 'Muddada' : 'Duration'}: <b>${escapeHtml(dur)}</b>` : '',
    warranty ? `${lang === 'so' ? 'Damaanad' : 'Warranty'}: <b>${escapeHtml(warranty)}</b>` : '',
    `${lang === 'so' ? 'Kaydka' : 'Availability'}: <b>${escapeHtml(stockBadge(best, lang))}</b>`,
    `${lang === 'so' ? 'Gaarsiinta' : 'Delivery'}: <b>${escapeHtml(formatDeliveryLabel(best.deliveryType))}</b>`,
    '',
    escapeHtml(descClean.slice(0, 1200)),
  ].filter(Boolean);

  if (best.benefits && best.benefits.length > 0) {
    lines.push('', `<b>${lang === 'so' ? 'Faa’iidooyinka' : 'Benefits'}:</b>`);
    for (const b of best.benefits.slice(0, 4)) {
      lines.push(`• ${escapeHtml(b)}`);
    }
  }
  if (best.features && best.features.length > 0) {
    lines.push('', `<b>${lang === 'so' ? 'Astaamaha' : 'Features'}:</b> ${best.features.slice(0, 4).map(escapeHtml).join(' • ')}`);
  }
  const inst = best.instructions || best.deliveryInstructions;
  if (inst) {
    lines.push(
      '',
      `<b>${lang === 'so' ? 'Tilmaamaha Isticmaalka' : 'Instructions'}:</b> ${escapeHtml(inst)}`,
    );
  }
  lines.push(
    '',
    `${lang === 'so' ? 'Bogga Alaabta' : 'Product Page'}: ${escapeHtml(productUrl(websiteUrl, best.slug))}`,
  );

  return {
    html: lines.join('\n') + staleNotice,
    lang,
    intent: 'DETAIL',
    matchedProductIds: [best.id],
    keyboard: productButtons(best),
  };
}
