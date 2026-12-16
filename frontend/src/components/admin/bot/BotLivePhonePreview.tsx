'use client';

import React, { useMemo } from 'react';
import {
  ArrowLeft,
  Battery,
  ExternalLink,
  Menu,
  Mic,
  MoreVertical,
  Paperclip,
  Signal,
  Smile,
  Wifi,
} from 'lucide-react';
import type {
  AvailableCatalogPreviewData,
  BotConfigPayload,
  BotLocale,
  BotMenuButtonConfig,
} from './botTypes';

export type PreviewMode =
  | 'main_menu'
  | 'product_browsing'
  | 'product_detail'
  | 'commands'
  | 'channel_catalog'
  | 'purchase_alert'
  | 'channel_announcement';

interface BotLivePhonePreviewProps {
  config: BotConfigPayload;
  categories: Array<{ id: string; name: string; slug: string; icon?: string }>;
  productsSample?: Array<{
    name: string;
    price: number;
    availability: string;
    deliveryType: string;
    image?: string;
    shortDescription?: string;
    stockCount?: number;
  }>;
  catalogPreview?: AvailableCatalogPreviewData | null;
  previewMode: PreviewMode;
  onChangePreviewMode: (mode: PreviewMode) => void;
  previewLang: BotLocale;
  onChangePreviewLang: (lang: BotLocale) => void;
  isDirty?: boolean;
}

function renderSafeFormattedLines(text: string): React.ReactNode[] {
  const substituted = text
    .replace(/\{first_name\}/g, 'Ahmed')
    .replace(/\{username\}/g, '@ahmed_demo')
    .replace(/\{store_name\}/g, 'SSoma Store')
    .replace(/\{telegram_id\}/g, '123456789');

  const lines = substituted.split('\n');
  return lines.map((line, lineIdx) => {
    // Parse limited safe Telegram inline tags for visual fidelity without dangerouslySetInnerHTML
    const tokens = line.split(/(<b>.*?<\/b>|<i>.*?<\/i>|<code>.*?<\/code>|\*\*.*?\*\*)/g);
    return (
      <span key={lineIdx} className="block min-h-[1em]">
        {tokens.map((tok, i) => {
          if (tok.startsWith('<b>') && tok.endsWith('</b>')) {
            return <strong key={i}>{tok.slice(3, -4)}</strong>;
          }
          if (tok.startsWith('**') && tok.endsWith('**')) {
            return <strong key={i}>{tok.slice(2, -2)}</strong>;
          }
          if (tok.startsWith('<i>') && tok.endsWith('</i>')) {
            return (
              <em key={i} className="opacity-90">
                {tok.slice(3, -4)}
              </em>
            );
          }
          if (tok.startsWith('<code>') && tok.endsWith('</code>')) {
            return (
              <code
                key={i}
                className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[10px] dark:bg-slate-700"
              >
                {tok.slice(6, -7)}
              </code>
            );
          }
          return <React.Fragment key={i}>{tok.replace(/<\/?[^>]+(>|$)/g, '')}</React.Fragment>;
        })}
      </span>
    );
  });
}

function getLocalizedLabel(btn: BotMenuButtonConfig, lang: BotLocale): string {
  const txt =
    (lang === 'so' && btn.labelSo?.trim()) ||
    (lang === 'ar' && btn.labelAr?.trim()) ||
    btn.label.trim();
  return btn.emoji?.trim() ? `${btn.emoji.trim()} ${txt}` : txt;
}

export function BotLivePhonePreview({
  config,
  categories,
  productsSample = [],
  catalogPreview = null,
  previewMode,
  onChangePreviewMode,
  previewLang,
  onChangePreviewLang,
  isDirty,
}: BotLivePhonePreviewProps) {
  const buttonRows = useMemo(() => {
    const visible = config.menuLayout.buttons.filter((b) => b.visible);
    const map = new Map<number, BotMenuButtonConfig[]>();
    for (const btn of visible) {
      const arr = map.get(btn.row) ?? [];
      arr.push(btn);
      map.set(btn.row, arr);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, arr]) => arr.sort((a, b) => a.order - b.order));
  }, [config.menuLayout.buttons]);

  const orderedCategories = useMemo(() => {
    const orderIdx = new Map<string, number>();
    config.productBrowsing.categoryOrder.forEach((slug, i) => orderIdx.set(slug, i));
    return [...categories].sort((a, b) => {
      const ia = orderIdx.get(a.slug) ?? Number.MAX_SAFE_INTEGER;
      const ib = orderIdx.get(b.slug) ?? Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return a.name.localeCompare(b.name);
    });
  }, [categories, config.productBrowsing.categoryOrder]);

  const visibleCommands = useMemo(
    () => config.botCommands.filter((c) => c.enabled && c.visibleInMenu),
    [config.botCommands],
  );

  const welcomeRaw =
    config.welcomeMessage.messages[previewLang]?.trim() ||
    config.welcomeMessage.messages.en?.trim() ||
    '<b>Welcome to {store_name}!</b>';

  const botTitle = config.identity.botFirstName || 'SSoma Store Bot';
  const headerTitle =
    previewMode === 'channel_catalog' || previewMode === 'channel_announcement'
      ? config.updatesChannel?.title || 'SSoma Updates Channel'
      : previewMode === 'purchase_alert'
        ? config.groupsAndChannels.publicGroup.title || 'SSoma Community Group'
        : botTitle;
  const headerSubtitle =
    previewMode === 'channel_catalog' || previewMode === 'channel_announcement'
      ? config.updatesChannel?.username || 'updates channel'
      : previewMode === 'purchase_alert'
        ? config.groupsAndChannels.publicGroup.username || 'community group'
        : config.identity.botUsername || 'bot';
  const botInitials = headerTitle.slice(0, 1).toUpperCase();
  const isReplyMode = config.menuLayout.keyboardType === 'REPLY';

  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm dark:border-[#273449] dark:bg-[#111827]">
      {/* Preview Toolbar */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-[#0F172A] dark:text-white">Live preview</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Follows your draft edits live
          </p>
        </div>

        <select
          aria-label="Preview language"
          value={previewLang}
          onChange={(e) => onChangePreviewLang(e.target.value as BotLocale)}
          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-[#4F46E5] dark:border-[#273449] dark:bg-slate-900 dark:text-slate-200"
        >
          <option value="en">English</option>
          <option value="so">Af-Soomaali</option>
          <option value="ar">العربية</option>
        </select>
      </div>

      {/* Mode selector pill */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <select
          aria-label="Preview view mode"
          value={previewMode}
          onChange={(e) => onChangePreviewMode(e.target.value as PreviewMode)}
          className="h-8 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-[#4F46E5] dark:border-[#273449] dark:bg-slate-800/80 dark:text-slate-200"
        >
          <option value="main_menu">Main menu &amp; Welcome</option>
          <option value="product_browsing">Category &amp; Catalog list</option>
          <option value="product_detail">Product detail (sendPhoto)</option>
          <option value="commands">Bot commands (/)</option>
          <option value="channel_catalog">Channel: Available Products</option>
          <option value="purchase_alert">Group: Purchase Notification</option>
          <option value="channel_announcement">Channel: New Product Post</option>
        </select>
        {isDirty && (
          <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            Draft
          </span>
        )}
      </div>

      {/* Realistic Smartphone Frame */}
      <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-[34px] border-[5px] border-[#0F172A] bg-white shadow-xl dark:border-slate-700 dark:bg-[#0B1120]">
        {/* Phone Status Bar */}
        <div className="flex items-center justify-between bg-white px-5 pb-1 pt-2.5 text-[10px] font-semibold text-slate-900 dark:bg-[#17212B] dark:text-slate-100">
          <span>9:41</span>
          <div className="h-3.5 w-16 rounded-full bg-slate-950 dark:bg-black" />
          <span className="flex items-center gap-1">
            <Signal className="h-2.5 w-2.5" />
            <Wifi className="h-2.5 w-2.5" />
            <Battery className="h-3 w-3" />
          </span>
        </div>

        {/* Telegram App Top Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-white px-3 py-2 dark:border-[#273449] dark:bg-[#111827]">
          <div className="flex min-w-0 items-center gap-2">
            <ArrowLeft className="h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-bold text-white">
              {botInitials}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                {headerTitle}
              </p>
              <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                {headerSubtitle}
              </p>
            </div>
          </div>
          <MoreVertical className="h-4 w-4 shrink-0 text-slate-400" />
        </div>

        {/* Telegram Chat Canvas */}
        <div
          className="relative flex h-[390px] flex-col justify-between overflow-hidden bg-[#E8ECEF] dark:bg-[#0E1621]"
          dir={previewLang === 'ar' ? 'rtl' : 'ltr'}
        >
          {/* Date pill */}
          <div className="flex justify-center pt-2">
            <span className="rounded-full bg-black/20 px-2.5 py-0.5 text-[9px] font-medium text-white backdrop-blur-sm">
              Today
            </span>
          </div>

          {/* Interactive Content Area */}
          <div className="flex-1 overflow-y-auto px-2.5 py-2">
            {previewMode === 'main_menu' && (
              <div className="space-y-1.5">
                {/* Message Bubble */}
                <div className="max-w-[95%] rounded-2xl rounded-tl-sm bg-white p-2.5 text-[11px] leading-relaxed text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                  {renderSafeFormattedLines(welcomeRaw)}
                  <span className="mt-1 block text-right text-[9px] text-slate-400">
                    9:41
                  </span>
                </div>

                {/* Inline Keyboard inside Chat when mode === INLINE */}
                {!isReplyMode && (
                  <div className="space-y-1">
                    {buttonRows.map((row, rIdx) => (
                      <div
                        key={rIdx}
                        className="grid gap-1"
                        style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}
                      >
                        {row.map((btn) => (
                          <div
                            key={btn.id}
                            className="flex items-center justify-center gap-1 rounded-lg bg-[#2B5278]/85 px-2 py-1.5 text-center text-[10.5px] font-semibold text-white shadow-sm backdrop-blur-sm dark:bg-[#2B5278]/95"
                          >
                            <span className="truncate">{getLocalizedLabel(btn, previewLang)}</span>
                            {btn.actionType === 'CUSTOM_URL' && (
                              <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-80" />
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {previewMode === 'product_browsing' && (
              <div className="space-y-1.5">
                {config.productBrowsing.browseMethod === 'CATEGORIES_FIRST' ? (
                  <>
                    <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-white p-2.5 text-[11px] font-semibold text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                      Select a Product Category:
                      <span className="mt-0.5 block text-right text-[9px] font-normal text-slate-400">
                        9:41
                      </span>
                    </div>
                    <div
                      className="grid gap-1"
                      style={{
                        gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, config.productBrowsing.categoriesPerRow || 2))}, minmax(0, 1fr))`,
                      }}
                    >
                      {(orderedCategories.length > 0
                        ? orderedCategories
                        : [{ id: 'empty', name: 'No categories published', slug: 'empty' }]
                      )
                        .slice(0, 8)
                        .map((cat) => (
                          <div
                            key={cat.id}
                            className="truncate rounded-lg bg-white/90 px-2 py-1.5 text-center text-[10.5px] font-semibold text-slate-800 shadow-sm backdrop-blur-sm dark:bg-[#182533] dark:text-slate-100"
                          >
                            {cat.icon ? `${cat.icon} ` : ''}
                            {cat.name}
                          </div>
                        ))}
                    </div>
                  </>
                ) : (
                  <div className="space-y-1.5">
                    <div className="rounded-2xl rounded-tl-sm bg-white p-2.5 text-[10.5px] leading-relaxed text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                      <p className="mb-1 font-bold">SSoma Product Catalog (Page 1)</p>
                      {(productsSample.length > 0
                        ? productsSample
                        : [
                            {
                              name: 'No published products yet',
                              price: 0,
                              availability: 'IN_STOCK',
                              deliveryType: 'INSTANT',
                            },
                          ]
                      )
                        .slice(0, Math.min(4, config.productBrowsing.productsPerPage || 6))
                        .map((p, idx) => (
                          <p key={idx} className="truncate text-[10px]">
                            • <strong>{p.name}</strong>{' '}
                            {p.price > 0 ? `— $${(p.price / 100).toFixed(2)}` : ''}
                            {config.productBrowsing.showStockStatus && p.price > 0
                              ? ` (${p.availability === 'OUT_OF_STOCK' ? 'Out of stock' : 'Available'})`
                              : ''}
                          </p>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {previewMode === 'product_detail' && (
              <div className="space-y-1.5">
                {(() => {
                  const sample = productsSample[0] ?? {
                    name: 'ChatGPT Plus 1 Month',
                    price: 1999,
                    availability: 'IN_STOCK',
                    deliveryType: 'READY_ACCOUNT',
                    shortDescription: 'Instant verified digital subscription with full warranty.',
                    stockCount: 14,
                  };
                  const buyLabel = config.productBrowsing.purchaseButtonLabel?.trim() || 'Buy Now';
                  return (
                    <>
                      <div className="overflow-hidden rounded-2xl rounded-tl-sm bg-white shadow-sm dark:bg-[#182533]">
                        <div className="flex h-24 items-center justify-center bg-[#EEF2FF] text-[11px] font-bold text-[#4F46E5] dark:bg-[#1E293B] dark:text-[#818CF8]">
                          {sample.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={sample.image}
                              alt={sample.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span>Telegram sendPhoto Preview</span>
                          )}
                        </div>
                        <div className="space-y-1 p-2.5 text-[10.5px] leading-snug text-slate-800 dark:text-slate-100">
                          <p className="font-bold">{sample.name}</p>
                          <p>
                            Price: <strong>${((sample.price || 0) / 100).toFixed(2)}</strong>
                          </p>
                          {config.productBrowsing.showDeliveryType !== false && (
                            <p className="text-[10px] text-slate-600 dark:text-slate-300">
                              Delivery: <strong>{sample.deliveryType}</strong>
                            </p>
                          )}
                          {config.productBrowsing.showStockStatus !== false && (
                            <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                              Stock:{' '}
                              <strong>
                                {sample.stockCount ? `In Stock (${sample.stockCount})` : 'Available'}
                              </strong>
                            </p>
                          )}
                          {config.productBrowsing.showDescription !== false && (
                            <p className="pt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                              {sample.shortDescription ||
                                'Complete HTML description & redemption instructions.'}
                            </p>
                          )}
                          <span className="block text-right text-[9px] text-slate-400">9:41</span>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="truncate rounded-lg bg-[#2B5278]/90 px-2 py-1.5 text-center text-[10px] font-semibold text-white">
                          🛒 {buyLabel} · ${((sample.price || 0) / 100).toFixed(2)}
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          <div className="truncate rounded-lg bg-[#2B5278]/75 px-2 py-1 text-center text-[10px] font-semibold text-white">
                            ⬅️ Back to Products
                          </div>
                          <div className="truncate rounded-lg bg-[#2B5278]/75 px-2 py-1 text-center text-[10px] font-semibold text-white">
                            🏠 Main Menu
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {previewMode === 'commands' && (
              <div className="mt-2 rounded-xl border border-slate-200/80 bg-white/95 p-2 shadow-md backdrop-blur-sm dark:border-slate-700 dark:bg-[#17212B]">
                {visibleCommands.map((c) => {
                  const desc =
                    (previewLang === 'so' && c.descriptionSo?.trim()) ||
                    (previewLang === 'ar' && c.descriptionAr?.trim()) ||
                    c.description;
                  return (
                    <div
                      key={c.command}
                      className="flex items-baseline justify-between gap-2 border-b border-[#E2E8F0]/70 py-1.5 last:border-b-0 dark:border-[#273449]"
                    >
                      <span className="shrink-0 font-mono text-[10.5px] font-bold text-[#4F46E5] dark:text-[#818CF8]">
                        /{c.command}
                      </span>
                      <span className="truncate text-[10px] text-slate-600 dark:text-slate-300">
                        {desc}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {previewMode === 'channel_catalog' && (
              <div className="space-y-1.5">
                <div className="rounded-2xl rounded-tl-sm bg-white p-2.5 text-[10px] leading-snug text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                  {catalogPreview && catalogPreview.messages.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="font-bold">
                        {config.updatesChannel?.catalogHeaderTitle || '📦 Available Products'}
                      </p>
                      <p className="text-[9.5px] text-slate-500 dark:text-slate-400">
                        {catalogPreview.totalProducts} product
                        {catalogPreview.totalProducts === 1 ? '' : 's'} • {catalogPreview.messages.length}{' '}
                        msg{catalogPreview.messages.length === 1 ? '' : 's'}
                      </p>
                      <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-100 p-2 font-mono text-[8.5px] leading-tight text-slate-800 dark:bg-[#0E1621] dark:text-slate-200">
                        {catalogPreview.messages[0]!
                          .replace(/<[^>]+>/g, '')
                          .replace(/&amp;/g, '&')
                          .slice(0, 520)}
                      </pre>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <p className="font-bold">
                        {config.updatesChannel?.catalogHeaderTitle || '📦 Available Products'}
                      </p>
                      <p className="text-[9.5px] text-slate-500 dark:text-slate-400">
                        {productsSample.length} live product{productsSample.length === 1 ? '' : 's'}
                      </p>
                      <pre className="overflow-x-auto rounded-lg bg-slate-100 p-2 font-mono text-[8.5px] leading-tight text-slate-800 dark:bg-[#0E1621] dark:text-slate-200">
                        {[
                          'PRODUCT             QTY    PRICE',
                          ...(productsSample.length > 0
                            ? productsSample.slice(0, 6).map((p) => {
                                const nameCol = p.name.slice(0, 18).padEnd(19, ' ');
                                const qtyCol = String(p.stockCount ?? 'In').padStart(3, ' ');
                                const priceCol = `$${((p.price || 0) / 100).toFixed(2)}`.padStart(8, ' ');
                                return `${nameCol} ${qtyCol} ${priceCol}`;
                              })
                            : ['(No in-stock products yet)']),
                        ].join('\n')}
                      </pre>
                    </div>
                  )}
                  <span className="mt-1 block text-right text-[9px] text-slate-400">9:41</span>
                </div>
                <div className="rounded-lg bg-[#2B5278]/90 px-2 py-1.5 text-center text-[10px] font-semibold text-white">
                  🛍 Open SSoma Store Bot
                </div>
              </div>
            )}

            {previewMode === 'purchase_alert' && (
              <div className="space-y-1.5">
                {(() => {
                  const sampleProduct = productsSample[0];
                  const rawTpl =
                    config.purchaseNotifications?.template ||
                    '🎉 <b>New Purchase!</b>\n\n▪️ Service: <b>{providerName}</b>\n👤 By: <b>{maskedCustomerIdentifier}</b>\n🛍 Plan: <b>{productName}</b>\n🔖 Order No.: <code>{orderNumber}</code>\nQTY: <b>{quantity}</b>\n📈 Total Purchase: <b>{formattedTotal}</b>';
                  const hydrated = rawTpl
                    .replace(/\{providerName\}/g, 'SSoma Digital')
                    .replace(/\{maskedCustomerIdentifier\}/g, '@ah***06')
                    .replace(/\{productName\}/g, sampleProduct?.name || 'ChatGPT Plus 1 Month')
                    .replace(/\{orderNumber\}/g, 'SSM-20261211-AB12')
                    .replace(/\{quantity\}/g, '1')
                    .replace(
                      /\{formattedTotal\}/g,
                      sampleProduct ? `$${((sampleProduct.price || 0) / 100).toFixed(2)}` : '$12.50',
                    );
                  return (
                    <>
                      <div className="rounded-2xl rounded-tl-sm bg-white p-2.5 text-[10.5px] leading-relaxed text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                        {renderSafeFormattedLines(hydrated)}
                        <span className="mt-1 block text-right text-[9px] text-slate-400">9:41</span>
                      </div>
                      <div className="rounded-lg bg-[#2B5278]/90 px-2 py-1.5 text-center text-[10px] font-semibold text-white">
                        🛍 Open SSoma Store
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {previewMode === 'channel_announcement' && (
              <div className="space-y-1.5">
                {(() => {
                  const sample = productsSample[0] ?? {
                    name: 'CapCut Pro 30 Day',
                    price: 380,
                    availability: 'IN_STOCK',
                    deliveryType: 'READY_ACCOUNT',
                    shortDescription: 'Instant verified access with full SSoma warranty.',
                    stockCount: 18,
                  };
                  return (
                    <>
                      <div className="overflow-hidden rounded-2xl rounded-tl-sm bg-white shadow-sm dark:bg-[#182533]">
                        <div className="flex h-20 items-center justify-center bg-[#EEF2FF] text-[10.5px] font-bold text-[#4F46E5] dark:bg-[#1E293B] dark:text-[#818CF8]">
                          {sample.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={sample.image}
                              alt={sample.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span>Channel Product Image</span>
                          )}
                        </div>
                        <div className="space-y-1 p-2.5 text-[10.5px] leading-snug text-slate-800 dark:text-slate-100">
                          <p className="font-bold">🆕 New Product Available!</p>
                          <p className="font-semibold">🛍 {sample.name}</p>
                          <p>
                            💰 Price: <strong>${((sample.price || 0) / 100).toFixed(2)}</strong>
                          </p>
                          <p>
                            📦 Delivery: <strong>{sample.deliveryType}</strong>
                          </p>
                          <p className="text-emerald-600 dark:text-emerald-400">
                            ✅ Availability:{' '}
                            <strong>
                              {sample.stockCount ? `In Stock (${sample.stockCount})` : 'In Stock'}
                            </strong>
                          </p>
                          <span className="block text-right text-[9px] text-slate-400">9:41</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-center gap-1 rounded-lg bg-[#2B5278]/90 px-2 py-1.5 text-center text-[10px] font-semibold text-white">
                        <span>🛒 View Product / Buy Now</span>
                        <ExternalLink className="h-2.5 w-2.5 opacity-80" />
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Telegram Persistent Reply Keyboard (when mode === REPLY on Main Menu) */}
          {previewMode === 'main_menu' && isReplyMode && (
            <div className="border-t border-[#E2E8F0] bg-[#F1F5F9]/95 p-1.5 dark:border-[#273449] dark:bg-[#111827]">
              <div className="space-y-1">
                {buttonRows.slice(0, 4).map((row, rIdx) => (
                  <div
                    key={rIdx}
                    className="grid gap-1"
                    style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}
                  >
                    {row.map((btn) => (
                      <div
                        key={btn.id}
                        className="truncate rounded-md border border-slate-200 bg-white px-2 py-1.5 text-center text-[10px] font-semibold text-slate-800 shadow-xs dark:border-slate-700 dark:bg-[#232E3C] dark:text-slate-100"
                      >
                        {getLocalizedLabel(btn, previewLang)}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Telegram Message Composer */}
          <div className="flex items-center gap-2 border-t border-[#E2E8F0] bg-white px-3 py-2 text-slate-400 dark:border-[#273449] dark:bg-[#111827]">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
              <Menu className="h-3.5 w-3.5" />
            </span>
            <Paperclip className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 text-[11px] text-slate-400">Message</span>
            <Smile className="h-3.5 w-3.5 shrink-0" />
            <Mic className="h-3.5 w-3.5 shrink-0" />
          </div>
        </div>
      </div>

      <p className="mt-3 text-center text-[11px] text-slate-400 dark:text-slate-500">
        Live store preview • Unified Telegram rendering ({config.menuLayout.keyboardType.toLowerCase()} mode)
      </p>
    </div>
  );
}
