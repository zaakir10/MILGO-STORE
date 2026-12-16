'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  Bot,
  CheckCircle2,
  ExternalLink,
  Eye,
  HelpCircle,
  Megaphone,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ActionModal,
  PageHeader,
  PulseStatCard,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import type {
  AvailableCatalogPreviewData,
  BotConfigPayload,
  BotLocale,
  BotUpdateCycleSummary,
  CustomerAccessVerification,
  DestinationVerifyDetail,
  PurchaseNotificationsConfig,
  TelegramAnnouncementLogItem,
  UpdatesChannelConfig,
} from './botTypes';

type BotSettingsTabId =
  | 'bot_access'
  | 'groups_channels'
  | 'updates_channel'
  | 'purchase_notifications'
  | 'help_policy'
  | 'analytics_logs';

const DEFAULT_PURCHASE_TEMPLATE =
  '🎉 <b>New Purchase!</b>\n\n▪️ Service: <b>{providerName}</b>\n👤 By: <b>{maskedCustomerIdentifier}</b>\n🛍 Plan: <b>{productName}</b>\n🔖 Order No.: <code>{orderNumber}</code>\nQTY: <b>{quantity}</b>\n📈 Total Purchase: <b>{formattedTotal}</b>';

const PURCHASE_VARIABLES = [
  '{providerName}',
  '{maskedCustomerIdentifier}',
  '{productName}',
  '{orderNumber}',
  '{quantity}',
  '{formattedTotal}',
] as const;

interface BotSettingsAccessSectionProps {
  config: BotConfigPayload;
  updateCycle: {
    current: BotUpdateCycleSummary;
    history: BotUpdateCycleSummary[];
  };
  auditLogs: Array<{
    _id: string;
    actor: string;
    action: string;
    entityType?: string;
    entityId?: string;
    meta?: Record<string, unknown>;
    createdAt?: string;
  }>;
  recentAnnouncements?: TelegramAnnouncementLogItem[];
  catalogPreview?: AvailableCatalogPreviewData | null;
  busyAction: string | null;
  onTestConnection: () => Promise<void>;
  onTestGroupConnection: () => Promise<void>;
  onTestUpdatesChannelConnection: () => Promise<void>;
  onPreviewChannelCatalog: () => Promise<void>;
  onPublishChannelCatalog: () => Promise<void>;
  onPublishChannelAnnouncement: (payload: {
    format: 'HTML' | 'Markdown';
    message: string;
    mediaType: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: Array<{ text: string; url: string }>;
  }) => Promise<void>;
  onTestPurchaseNotification: (payload?: { template?: string; targetChatId?: string }) => Promise<void>;
  onSaveBotSettings: (patch: {
    expectedVersion?: number;
    identity?: { descriptionText?: string };
    groupsAndChannels?: {
      publicGroup?: { chatId?: string; username?: string; title?: string; inviteLink?: string };
      publicChannel?: { chatId?: string; username?: string; title?: string; inviteLink?: string };
    };
    customerAccess?: {
      requireMandatoryJoin?: boolean;
      requirePublicGroup?: boolean;
      requirePublicChannel?: boolean;
    };
    updatesChannel?: Partial<UpdatesChannelConfig>;
    purchaseNotifications?: Partial<PurchaseNotificationsConfig>;
    helpAndPolicy?: {
      helpText?: Partial<Record<BotLocale, string>>;
      policyText?: Partial<Record<BotLocale, string>>;
    };
  }) => Promise<void>;
  onVerifyBotAdmin: () => Promise<CustomerAccessVerification | void>;
  onStartUpdateCycle: (promptMessage?: string) => Promise<void>;
  onStopUpdateCycle: (outcome: 'CANCELLED' | 'COMPLETED') => Promise<void>;
  onNavigateHome: () => void;
  onOpenBotDesign: () => void;
}

function DestinationVerificationCard({
  label,
  detail,
}: {
  label: string;
  detail: DestinationVerifyDetail | null;
}) {
  if (!detail) return null;
  return (
    <div
      className={`rounded-xl border p-3.5 text-xs ${
        detail.botIsAdmin
          ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-800/60 dark:bg-emerald-950/30'
          : 'border-red-200 bg-red-50/70 dark:border-red-800/60 dark:bg-red-950/30'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-[#0F172A] dark:text-white">
          {label}: {detail.title || detail.username || detail.chatId || 'Not configured'}
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
            detail.botIsAdmin
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
              : 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200'
          }`}
        >
          {detail.botIsAdmin ? (
            <>
              <CheckCircle2 className="h-3 w-3" /> Admin Verified
            </>
          ) : (
            <>
              <XCircle className="h-3 w-3" /> Verification Failed
            </>
          )}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-slate-600 dark:text-slate-300">
        {detail.chatId && (
          <span>
            ID: <code>{detail.chatId}</code>
          </span>
        )}
        {detail.chatType && <span>Type: {detail.chatType}</span>}
        {detail.botStatus && <span>Bot status: {detail.botStatus}</span>}
      </div>
      {detail.missingPermissions.length > 0 && (
        <p className="mt-1.5 text-[11px] font-semibold text-red-700 dark:text-red-300">
          Missing permissions: {detail.missingPermissions.join(', ')}
        </p>
      )}
      {detail.error && (
        <p className="mt-1 text-[11px] text-red-700 dark:text-red-300">{detail.error}</p>
      )}
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  disabled,
  onToggle,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <p className="text-xs font-bold text-[#0F172A] dark:text-white">{title}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
          checked ? 'bg-[#4F46E5]' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

function renderPreviewTextLines(raw: string): React.ReactNode {
  const lines = raw.split('\n');
  return lines.map((line, i) => {
    const tokens = line.split(/(<b>.*?<\/b>|<i>.*?<\/i>|<code>.*?<\/code>)/g);
    return (
      <span key={i} className="block min-h-[1em]">
        {tokens.map((tok, j) => {
          if (tok.startsWith('<b>') && tok.endsWith('</b>')) {
            return <strong key={j}>{tok.slice(3, -4)}</strong>;
          }
          if (tok.startsWith('<i>') && tok.endsWith('</i>')) {
            return <em key={j}>{tok.slice(3, -4)}</em>;
          }
          if (tok.startsWith('<code>') && tok.endsWith('</code>')) {
            return (
              <code
                key={j}
                className="rounded bg-slate-200/80 px-1 py-0.5 font-mono text-[11px] dark:bg-slate-800"
              >
                {tok.slice(6, -7)}
              </code>
            );
          }
          return <React.Fragment key={j}>{tok.replace(/<\/?[^>]+(>|$)/g, '')}</React.Fragment>;
        })}
      </span>
    );
  });
}

function defaultUpdatesChannel(cfg?: UpdatesChannelConfig): UpdatesChannelConfig {
  return {
    enabled: cfg?.enabled ?? false,
    chatId: cfg?.chatId ?? '',
    username: cfg?.username ?? '',
    title: cfg?.title ?? 'SSoma Updates Channel',
    inviteLink: cfg?.inviteLink ?? '',
    autoAnnounceNewProducts: cfg?.autoAnnounceNewProducts ?? true,
    autoAnnounceRestock: cfg?.autoAnnounceRestock ?? true,
    autoAnnounceSoldOut: cfg?.autoAnnounceSoldOut ?? false,
    autoAnnouncePromotions: cfg?.autoAnnouncePromotions ?? true,
    autoPublishCatalogAfterSync: cfg?.autoPublishCatalogAfterSync ?? false,
    catalogHeaderTitle: cfg?.catalogHeaderTitle ?? '📦 Available Products',
    lastCatalogPublishedAt: cfg?.lastCatalogPublishedAt ?? null,
    lastCatalogMessageIds: cfg?.lastCatalogMessageIds ?? [],
    lastCatalogProductCount: cfg?.lastCatalogProductCount ?? 0,
    verification: cfg?.verification ?? null,
    verificationCheckedAt: cfg?.verificationCheckedAt ?? null,
  };
}

function defaultPurchaseNotif(cfg?: PurchaseNotificationsConfig): PurchaseNotificationsConfig {
  return {
    enabled: cfg?.enabled ?? false,
    usePublicGroup: cfg?.usePublicGroup ?? true,
    targetChatId: cfg?.targetChatId ?? '',
    template: cfg?.template ?? DEFAULT_PURCHASE_TEMPLATE,
    lastSentAt: cfg?.lastSentAt ?? null,
    totalSentCount: cfg?.totalSentCount ?? 0,
  };
}

export function BotSettingsAccessSection({
  config,
  updateCycle,
  auditLogs,
  recentAnnouncements = [],
  catalogPreview = null,
  busyAction,
  onTestConnection,
  onTestGroupConnection,
  onTestUpdatesChannelConnection,
  onPreviewChannelCatalog,
  onPublishChannelCatalog,
  onPublishChannelAnnouncement,
  onTestPurchaseNotification,
  onSaveBotSettings,
  onVerifyBotAdmin,
  onStartUpdateCycle,
  onStopUpdateCycle,
  onNavigateHome,
  onOpenBotDesign,
}: BotSettingsAccessSectionProps) {
  const [tab, setTab] = useState<BotSettingsTabId>('bot_access');

  // Local editable form states
  const [descriptionText, setDescriptionText] = useState(config.identity.descriptionText || '');
  const [publicGroup, setPublicGroup] = useState(config.groupsAndChannels.publicGroup);
  const [publicChannel, setPublicChannel] = useState(config.groupsAndChannels.publicChannel);
  const [updatesChannel, setUpdatesChannel] = useState<UpdatesChannelConfig>(() =>
    defaultUpdatesChannel(config.updatesChannel),
  );
  const [purchaseNotif, setPurchaseNotif] = useState<PurchaseNotificationsConfig>(() =>
    defaultPurchaseNotif(config.purchaseNotifications),
  );

  // Custom channel announcement composer state
  const [announceFormat, setAnnounceFormat] = useState<'HTML' | 'Markdown'>('HTML');
  const [announceMessage, setAnnounceMessage] = useState('');
  const [announceMediaUrl, setAnnounceMediaUrl] = useState('');
  const [announceButtons, setAnnounceButtons] = useState<Array<{ text: string; url: string }>>([]);

  // Help & Policy
  const [helpLang, setHelpLang] = useState<BotLocale>('en');
  const [helpText, setHelpText] = useState(config.helpAndPolicy.helpText);
  const [policyText, setPolicyText] = useState(config.helpAndPolicy.policyText);
  const [cyclePrompt, setCyclePrompt] = useState(
    'A new SSoma store bot update is available. Tap /start below to refresh your menu.',
  );
  const [startCycleModalOpen, setStartCycleModalOpen] = useState(false);

  useEffect(() => {
    setDescriptionText(config.identity.descriptionText || '');
    setPublicGroup(config.groupsAndChannels.publicGroup);
    setPublicChannel(config.groupsAndChannels.publicChannel);
    setUpdatesChannel(defaultUpdatesChannel(config.updatesChannel));
    setPurchaseNotif(defaultPurchaseNotif(config.purchaseNotifications));
    setHelpText(config.helpAndPolicy.helpText);
    setPolicyText(config.helpAndPolicy.policyText);
  }, [config]);

  const botHandleClean = config.identity.botUsername?.replace(/^@/, '') || '';
  const cyclePct =
    updateCycle.current.eligibleCount > 0
      ? Math.min(
          100,
          Math.round((updateCycle.current.restartedCount / updateCycle.current.eligibleCount) * 100),
        )
      : 0;

  const commandEntries = Object.entries(config.telemetry?.commandCounts ?? {}).sort(
    (a, b) => b[1] - a[1],
  );
  const maxCmdCount = Math.max(1, ...commandEntries.map(([, c]) => c));

  const verification = config.customerAccess.verification;
  const renderedPurchaseSample = (purchaseNotif.template || DEFAULT_PURCHASE_TEMPLATE)
    .replace(/\{providerName\}/g, 'GG Soma')
    .replace(/\{maskedCustomerIdentifier\}/g, '@ah***06')
    .replace(/\{productName\}/g, 'CapCut Pro 30 Day')
    .replace(/\{orderNumber\}/g, 'SSM-20261211-8F2A')
    .replace(/\{quantity\}/g, '1')
    .replace(/\{formattedTotal\}/g, '$3.80');

  const groupsDirty =
    JSON.stringify(publicGroup) !== JSON.stringify(config.groupsAndChannels.publicGroup) ||
    JSON.stringify(publicChannel) !== JSON.stringify(config.groupsAndChannels.publicChannel);

  const updatesChannelDirty =
    JSON.stringify({
      enabled: updatesChannel.enabled,
      chatId: updatesChannel.chatId,
      username: updatesChannel.username,
      title: updatesChannel.title,
      inviteLink: updatesChannel.inviteLink,
      autoAnnounceNewProducts: updatesChannel.autoAnnounceNewProducts,
      autoAnnounceRestock: updatesChannel.autoAnnounceRestock,
      autoAnnounceSoldOut: updatesChannel.autoAnnounceSoldOut,
      autoAnnouncePromotions: updatesChannel.autoAnnouncePromotions,
      autoPublishCatalogAfterSync: updatesChannel.autoPublishCatalogAfterSync,
      catalogHeaderTitle: updatesChannel.catalogHeaderTitle,
    }) !==
    JSON.stringify({
      enabled: defaultUpdatesChannel(config.updatesChannel).enabled,
      chatId: defaultUpdatesChannel(config.updatesChannel).chatId,
      username: defaultUpdatesChannel(config.updatesChannel).username,
      title: defaultUpdatesChannel(config.updatesChannel).title,
      inviteLink: defaultUpdatesChannel(config.updatesChannel).inviteLink,
      autoAnnounceNewProducts: defaultUpdatesChannel(config.updatesChannel).autoAnnounceNewProducts,
      autoAnnounceRestock: defaultUpdatesChannel(config.updatesChannel).autoAnnounceRestock,
      autoAnnounceSoldOut: defaultUpdatesChannel(config.updatesChannel).autoAnnounceSoldOut,
      autoAnnouncePromotions: defaultUpdatesChannel(config.updatesChannel).autoAnnouncePromotions,
      autoPublishCatalogAfterSync: defaultUpdatesChannel(config.updatesChannel).autoPublishCatalogAfterSync,
      catalogHeaderTitle: defaultUpdatesChannel(config.updatesChannel).catalogHeaderTitle,
    });

  async function handleSaveAndTestGroup() {
    if (groupsDirty) {
      await onSaveBotSettings({
        expectedVersion: config.configVersion,
        groupsAndChannels: { publicGroup, publicChannel },
      });
    }
    await onTestGroupConnection();
  }

  async function handleSaveAndTestChannel() {
    if (updatesChannelDirty) {
      await onSaveBotSettings({
        expectedVersion: config.configVersion,
        updatesChannel: {
          enabled: updatesChannel.enabled,
          chatId: updatesChannel.chatId,
          username: updatesChannel.username,
          title: updatesChannel.title,
          inviteLink: updatesChannel.inviteLink,
          autoAnnounceNewProducts: updatesChannel.autoAnnounceNewProducts,
          autoAnnounceRestock: updatesChannel.autoAnnounceRestock,
          autoAnnounceSoldOut: updatesChannel.autoAnnounceSoldOut,
          autoAnnouncePromotions: updatesChannel.autoAnnouncePromotions,
          autoPublishCatalogAfterSync: updatesChannel.autoPublishCatalogAfterSync,
          catalogHeaderTitle: updatesChannel.catalogHeaderTitle,
        },
      });
    }
    await onTestUpdatesChannelConnection();
  }

  async function handleSendCustomAnnouncement() {
    const cleanMsg = announceMessage.trim();
    if (!cleanMsg) return;
    const validButtons = announceButtons
      .map((b) => ({ text: b.text.trim(), url: b.url.trim() }))
      .filter((b) => b.text && b.url);

    await onPublishChannelAnnouncement({
      format: announceFormat,
      message: cleanMsg,
      mediaType: announceMediaUrl.trim() ? 'PHOTO' : 'NONE',
      ...(announceMediaUrl.trim() ? { mediaUrl: announceMediaUrl.trim() } : {}),
      ...(validButtons.length > 0 ? { buttons: validButtons } : {}),
    });
    setAnnounceMessage('');
    setAnnounceMediaUrl('');
    setAnnounceButtons([]);
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Telegram Ecosystem & Bot Settings' },
        ]}
        title="Telegram Bot, Group & Channel Settings"
        subtitle="Independently manage your SSoma Customer Bot, Mandatory Community Group, Updates Channel catalog publishing, and confirmed Purchase Notifications."
      />

      <UnderlineTabs
        tabs={[
          { id: 'bot_access', label: 'Bot & Access' },
          { id: 'groups_channels', label: 'Mandatory Group' },
          { id: 'updates_channel', label: 'Updates Channel & Catalog' },
          { id: 'purchase_notifications', label: 'Purchase Notifications' },
          { id: 'help_policy', label: 'Help & Policy' },
          { id: 'analytics_logs', label: 'Analytics & Logs' },
        ]}
        activeId={tab}
        onChange={(id) => setTab(id as BotSettingsTabId)}
      />

      {/* TAB 1: BOT & ACCESS */}
      {tab === 'bot_access' && (
        <div className="space-y-6">
          {/* 1. Connection Card */}
          <div className="ssoma-card p-6">
            <p className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Connection
            </p>
            <div className="flex flex-col gap-4 rounded-2xl border border-[#E2E8F0] p-4 dark:border-[#273449] sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                    <Bot className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#0F172A] dark:text-white">
                      {config.identity.botUsername
                        ? `Connected as ${config.identity.botUsername}`
                        : config.identity.tokenConfigured
                          ? 'Bot token configured — verify connection'
                          : 'CUSTOMER_BOT_TOKEN not configured'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {config.identity.lastHealthCheckAt
                        ? `Last verified ${new Date(config.identity.lastHealthCheckAt).toLocaleString()}`
                        : 'Token remains protected inside backend/.env'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {botHandleClean && (
                    <a
                      href={`https://t.me/${encodeURIComponent(botHandleClean)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ssoma-btn-outline !py-1.5 !text-xs"
                    >
                      Open bot <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={busyAction === 'test_connection'}
                    onClick={() => void onTestConnection()}
                    className="ssoma-btn-outline !py-1.5 !text-xs"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${busyAction === 'test_connection' ? 'animate-spin' : ''}`}
                    />
                    Test Telegram Connection
                  </button>
                </div>
              </div>

              <span
                className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-full px-3 py-1 text-xs font-semibold ${
                  config.identity.connectionStatus === 'CONNECTED'
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : config.identity.connectionStatus === 'ERROR'
                      ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    config.identity.connectionStatus === 'CONNECTED'
                      ? 'bg-emerald-500'
                      : config.identity.connectionStatus === 'ERROR'
                        ? 'bg-red-500'
                        : 'bg-slate-400'
                  }`}
                />
                {config.identity.connectionStatus === 'CONNECTED'
                  ? 'Connected'
                  : config.identity.connectionStatus === 'ERROR'
                    ? 'Error'
                    : 'Pending Check'}
              </span>
            </div>

            {config.identity.connectionError && (
              <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                {config.identity.connectionError}
              </p>
            )}
          </div>

          {/* 2. Customer-Facing Presence & Description */}
          <div className="ssoma-card p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Customer-Facing Presence
                </p>
                <h3 className="mt-1 text-sm font-bold text-[#0F172A] dark:text-white">
                  Description (&ldquo;What can this bot do?&rdquo;)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Plain text only &mdash; shown before customers tap Start in Telegram. Synced via{' '}
                  <code>setMyDescription</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenBotDesign}
                className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
              >
                Welcome &amp; Menu Studio &bull; Bot Design &rarr;
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="space-y-2.5">
                <textarea
                  rows={4}
                  maxLength={512}
                  value={descriptionText}
                  onChange={(e) => setDescriptionText(e.target.value)}
                  className="ssoma-input text-xs"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busyAction === 'save_bot_settings'}
                    onClick={() =>
                      void onSaveBotSettings({
                        expectedVersion: config.configVersion,
                        identity: { descriptionText },
                      })
                    }
                    className="ssoma-btn-primary !py-2 !text-xs"
                  >
                    Save Description
                  </button>
                </div>
              </div>

              <div className="flex flex-col justify-center rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Telegram Preview
                </p>
                <div className="rounded-2xl bg-[#1E3A5F] px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-sm">
                  {descriptionText.trim() || 'Message body will appear here'}
                </div>
              </div>
            </div>
          </div>

          {/* 3. Customer Access — Mandatory Group & Channel Join */}
          <div className="ssoma-card space-y-5 p-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Customer Access Gate
              </p>
              <h3 className="mt-1 text-base font-bold text-[#0F172A] dark:text-white">
                Mandatory Group &amp; Updates Channel Membership
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Customers never need website login to shop. When both toggles are enabled, customers
                must join <strong>BOTH</strong> your Telegram Community Group and Updates Channel
                (verified independently via <code>getChatMember</code> on every protected action).
              </p>
            </div>

            <div className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
              <ToggleRow
                title="Enforce Mandatory Membership Gate"
                description="Master toggle — automatically turns on when Mandatory Group or Channel membership is enabled."
                checked={config.customerAccess.requireMandatoryJoin}
                disabled={Boolean(busyAction)}
                onToggle={() =>
                  void onSaveBotSettings({
                    expectedVersion: config.configVersion,
                    customerAccess: {
                      requireMandatoryJoin: !config.customerAccess.requireMandatoryJoin,
                    },
                  })
                }
              />

              <div className="flex items-center justify-between gap-4 py-3.5">
                <div>
                  <p className="text-xs font-bold text-[#0F172A] dark:text-white">
                    Require Mandatory Group Membership
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Community Group:{' '}
                    {config.groupsAndChannels.publicGroup.title ||
                      config.groupsAndChannels.publicGroup.username ||
                      config.groupsAndChannels.publicGroup.chatId ||
                      'Not configured'}
                    {config.groupsAndChannels.publicGroup.chatId
                      ? ` (${config.groupsAndChannels.publicGroup.chatId})`
                      : ''}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    {!config.groupsAndChannels.groupConfigured && (
                      <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        Group ID / @username required
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setTab('groups_channels')}
                      className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                    >
                      Configure Group ID &amp; Invite URL &rarr;
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.customerAccess.requirePublicGroup}
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    void onSaveBotSettings({
                      expectedVersion: config.configVersion,
                      customerAccess: {
                        requirePublicGroup: !config.customerAccess.requirePublicGroup,
                      },
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    config.customerAccess.requirePublicGroup
                      ? 'bg-[#4F46E5]'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      config.customerAccess.requirePublicGroup ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 py-3.5">
                <div>
                  <p className="text-xs font-bold text-[#0F172A] dark:text-white">
                    Require Mandatory Channel Membership (Updates Channel)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Channel:{' '}
                    {updatesChannel.chatId || updatesChannel.username
                      ? `${updatesChannel.title || updatesChannel.username || updatesChannel.chatId}${
                          updatesChannel.chatId ? ` (${updatesChannel.chatId})` : ''
                        }`
                      : config.groupsAndChannels.publicChannel.title ||
                        config.groupsAndChannels.publicChannel.username ||
                        config.groupsAndChannels.publicChannel.chatId ||
                        'Not configured'}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    {!config.groupsAndChannels.channelConfigured &&
                      !updatesChannel.chatId &&
                      !updatesChannel.username && (
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Channel ID / @username required
                        </span>
                      )}
                    <button
                      type="button"
                      onClick={() => setTab('updates_channel')}
                      className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                    >
                      Configure Updates Channel ID &amp; URL &rarr;
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.customerAccess.requirePublicChannel}
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    void onSaveBotSettings({
                      expectedVersion: config.configVersion,
                      customerAccess: {
                        requirePublicChannel: !config.customerAccess.requirePublicChannel,
                      },
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    config.customerAccess.requirePublicChannel
                      ? 'bg-[#4F46E5]'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      config.customerAccess.requirePublicChannel ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Real Bot Admin Verification Action */}
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/70 p-4 dark:border-[#273449] dark:bg-[#0B1120]">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Verifies via Telegram Bot API whether your store bot is an active administrator
                    in BOTH your Community Group and Updates Channel.
                  </p>
                  {verification?.checkedAt && (
                    <p className="mt-1 text-[11px] text-slate-400">
                      Last verified: {new Date(verification.checkedAt).toLocaleString()}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction === 'test_group'}
                    onClick={() => void onTestGroupConnection()}
                    className="ssoma-btn-outline !py-2 !text-xs"
                  >
                    <Users className="h-3.5 w-3.5" />
                    {busyAction === 'test_group' ? 'Testing...' : 'Test Group'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'test_channel'}
                    onClick={() => void onTestUpdatesChannelConnection()}
                    className="ssoma-btn-outline !py-2 !text-xs"
                  >
                    <Megaphone className="h-3.5 w-3.5" />
                    {busyAction === 'test_channel' ? 'Testing...' : 'Test Channel'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'verify_admin'}
                    onClick={() => void onVerifyBotAdmin()}
                    className="ssoma-btn-primary !py-2 !text-xs"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {busyAction === 'verify_admin' ? 'Verifying...' : 'Verify Both (Bot Admin)'}
                  </button>
                </div>
              </div>

              {verification && (verification.group || verification.channel) && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <DestinationVerificationCard label="Community Group" detail={verification.group} />
                  <DestinationVerificationCard
                    label="Updates Channel"
                    detail={verification.channel}
                  />
                </div>
              )}
            </div>
          </div>

          {/* 4. Update Cycle Management */}
          <div className="ssoma-card space-y-5 p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Update Cycle
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2.5">
                  <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                    Update cycle
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      updateCycle.current.status === 'ACTIVE'
                        ? 'bg-[#EEF2FF] text-[#4338CA] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                        : updateCycle.current.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {updateCycle.current.status}
                  </span>
                  <span className="font-mono text-xs text-slate-400">
                    Ref {updateCycle.current.refNumber}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Ask existing customers to send <code>/start</code> again before they continue so
                  they receive your newest menu &amp; onboarding. Starting a cycle never sends mass
                  broadcasts.
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {updateCycle.current.status === 'ACTIVE' ? (
                  <>
                    <button
                      type="button"
                      disabled={busyAction === 'stop_cycle'}
                      onClick={() => void onStopUpdateCycle('COMPLETED')}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      Mark Completed
                    </button>
                    <button
                      type="button"
                      disabled={busyAction === 'stop_cycle'}
                      onClick={() => void onStopUpdateCycle('CANCELLED')}
                      className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      Stop Cycle
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busyAction === 'start_cycle'}
                    onClick={() => setStartCycleModalOpen(true)}
                    className="ssoma-btn-primary !py-2 !text-xs"
                  >
                    Start update cycle
                  </button>
                )}
              </div>
            </div>

            {updateCycle.current.refNumber > 0 && (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <PulseStatCard
                  label="ELIGIBLE CUSTOMERS"
                  value={updateCycle.current.eligibleCount}
                  accent="sky"
                  tinted
                />
                <PulseStatCard
                  label="RESTARTED (/START)"
                  value={updateCycle.current.restartedCount}
                  accent="emerald"
                  tinted
                />
                <PulseStatCard
                  label="PENDING RESTART"
                  value={updateCycle.current.pendingCount}
                  accent="amber"
                  tinted
                />
                <PulseStatCard label="COMPLETION" value={`${cyclePct}%`} accent="purple" tinted />
              </div>
            )}

            {updateCycle.history.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] dark:border-[#273449]">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-bold uppercase text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                    <tr>
                      <th className="px-4 py-2.5">Ref</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Restarted</th>
                      <th className="px-4 py-2.5">Pending</th>
                      <th className="px-4 py-2.5">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                    {updateCycle.history.map((h) => (
                      <tr key={h.refNumber}>
                        <td className="px-4 py-2.5 font-mono font-bold">Ref #{h.refNumber}</td>
                        <td className="px-4 py-2.5 font-semibold">{h.status}</td>
                        <td className="px-4 py-2.5">
                          {h.restartedCount} / {h.eligibleCount}
                        </td>
                        <td className="px-4 py-2.5">{h.pendingCount}</td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {h.startedAt ? new Date(h.startedAt).toLocaleString() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: MANDATORY GROUP SETTINGS */}
      {tab === 'groups_channels' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#4F46E5]/20 bg-[#EEF2FF] px-4 py-3 text-xs text-[#3730A3] dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/10 dark:text-[#C7D2FE]">
            <strong>Separate Destinations:</strong> Configure your <strong>Mandatory Community Group</strong>{' '}
            here (used for membership gating &amp; optional purchase notifications). Your{' '}
            <strong>Updates Channel</strong> for product announcements and the Available Products
            catalog is configured independently under the{' '}
            <button
              type="button"
              onClick={() => setTab('updates_channel')}
              className="font-bold underline"
            >
              Updates Channel &amp; Catalog
            </button>{' '}
            tab.
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Mandatory Group */}
            <div className="ssoma-card space-y-4 p-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300">
                    <Users className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                      Mandatory Community Group
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Supergroup checked via <code>getChatMember</code> when mandatory join is active.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'test_group' || busyAction === 'save_bot_settings'}
                  onClick={() => void handleSaveAndTestGroup()}
                  className="ssoma-btn-outline shrink-0 !py-1.5 !text-xs"
                >
                  {busyAction === 'test_group'
                    ? 'Testing...'
                    : groupsDirty
                      ? 'Save & Test Group'
                      : 'Test Group'}
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Group Chat ID (recommended, e.g. -1001234567890)
                  </label>
                  <input
                    value={publicGroup.chatId}
                    onChange={(e) => setPublicGroup((p) => ({ ...p, chatId: e.target.value }))}
                    placeholder="-1001234567890"
                    className="ssoma-input h-9 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Group @username (optional if numeric ID set)
                  </label>
                  <input
                    value={publicGroup.username}
                    onChange={(e) => setPublicGroup((p) => ({ ...p, username: e.target.value }))}
                    placeholder="@ssoma_community"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Display Title
                  </label>
                  <input
                    value={publicGroup.title}
                    onChange={(e) => setPublicGroup((p) => ({ ...p, title: e.target.value }))}
                    placeholder="SSoma Community Group"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Group Invite URL (shown on customer Join Group button)
                  </label>
                  <input
                    type="url"
                    value={publicGroup.inviteLink}
                    onChange={(e) => setPublicGroup((p) => ({ ...p, inviteLink: e.target.value }))}
                    placeholder="https://t.me/ssoma_community"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
              </div>

              {verification?.group && (
                <DestinationVerificationCard label="Mandatory Group Status" detail={verification.group} />
              )}
            </div>

            {/* Optional Mandatory Public Channel */}
            <div className="ssoma-card space-y-4 p-6">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                  <MessageSquare className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Optional Mandatory Access Channel
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Only used if &ldquo;Also Require Public Channel&rdquo; is toggled on under Bot &amp; Access.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Numeric Channel ID (e.g. -1009876543210)
                  </label>
                  <input
                    value={publicChannel.chatId}
                    onChange={(e) => setPublicChannel((p) => ({ ...p, chatId: e.target.value }))}
                    placeholder="-1009876543210"
                    className="ssoma-input h-9 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Channel @username (optional)
                  </label>
                  <input
                    value={publicChannel.username}
                    onChange={(e) => setPublicChannel((p) => ({ ...p, username: e.target.value }))}
                    placeholder="@ssoma_official"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Display Title
                  </label>
                  <input
                    value={publicChannel.title}
                    onChange={(e) => setPublicChannel((p) => ({ ...p, title: e.target.value }))}
                    placeholder="SSoma Official Channel"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Invite URL
                  </label>
                  <input
                    type="url"
                    value={publicChannel.inviteLink}
                    onChange={(e) => setPublicChannel((p) => ({ ...p, inviteLink: e.target.value }))}
                    placeholder="https://t.me/ssoma_official"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
              </div>

              {verification?.channel && (
                <DestinationVerificationCard
                  label="Mandatory Channel Status"
                  detail={verification.channel}
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4 dark:border-[#273449] dark:bg-[#111827]">
            <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Save destinations first, then click <strong>Test Group</strong> to verify bot admin
              permissions via Telegram API.
            </p>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void onSaveBotSettings({
                  expectedVersion: config.configVersion,
                  groupsAndChannels: { publicGroup, publicChannel },
                })
              }
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              Save Mandatory Group Settings
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: UPDATES CHANNEL & AVAILABLE PRODUCTS CATALOG */}
      {tab === 'updates_channel' && (
        <div className="space-y-6">
          {/* 1. Channel Identity + Automation Settings */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="ssoma-card space-y-4 p-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                    <Megaphone className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                      Telegram Updates Channel
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Independent channel for product launches, stock alerts, and live catalog posts.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'test_channel' || busyAction === 'save_bot_settings'}
                  onClick={() => void handleSaveAndTestChannel()}
                  className="ssoma-btn-outline shrink-0 !py-1.5 !text-xs"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${busyAction === 'test_channel' ? 'animate-spin' : ''}`}
                  />
                  {busyAction === 'test_channel'
                    ? 'Testing...'
                    : updatesChannelDirty
                      ? 'Save & Test Channel'
                      : 'Test Channel'}
                </button>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] px-3.5 py-1 dark:border-[#273449]">
                <ToggleRow
                  title="Enable Updates Channel Integration"
                  description="Master switch for automated channel posts and catalog publishing."
                  checked={updatesChannel.enabled}
                  disabled={Boolean(busyAction)}
                  onToggle={() =>
                    setUpdatesChannel((prev) => ({ ...prev, enabled: !prev.enabled }))
                  }
                />
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Channel ID (recommended, e.g. -1002223334445)
                  </label>
                  <input
                    value={updatesChannel.chatId}
                    onChange={(e) =>
                      setUpdatesChannel((prev) => ({ ...prev, chatId: e.target.value }))
                    }
                    placeholder="-1002223334445"
                    className="ssoma-input h-9 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Channel @username (optional if numeric ID set)
                  </label>
                  <input
                    value={updatesChannel.username}
                    onChange={(e) =>
                      setUpdatesChannel((prev) => ({ ...prev, username: e.target.value }))
                    }
                    placeholder="@ssoma_updates"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Channel Display Title
                  </label>
                  <input
                    value={updatesChannel.title}
                    onChange={(e) =>
                      setUpdatesChannel((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="SSoma Updates & Drops"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Invitation URL (shown inside Bot Latest Updates)
                  </label>
                  <input
                    type="url"
                    value={updatesChannel.inviteLink}
                    onChange={(e) =>
                      setUpdatesChannel((prev) => ({ ...prev, inviteLink: e.target.value }))
                    }
                    placeholder="https://t.me/ssoma_updates"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
              </div>

              {updatesChannel.verification && (
                <DestinationVerificationCard
                  label="Updates Channel"
                  detail={updatesChannel.verification}
                />
              )}
            </div>

            {/* Channel Automation Switches */}
            <div className="ssoma-card flex flex-col justify-between space-y-4 p-6">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Automated Channel Triggers
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Control which supplier &amp; catalog events automatically post to your Updates
                  Channel. Duplicate updates are suppressed automatically.
                </p>

                <div className="mt-4 divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                  <ToggleRow
                    title="Auto-Announce New Products"
                    description="Posts newly imported GG Soma products with photo, price, delivery type & Buy Now bot deep-link."
                    checked={updatesChannel.autoAnnounceNewProducts}
                    onToggle={() =>
                      setUpdatesChannel((prev) => ({
                        ...prev,
                        autoAnnounceNewProducts: !prev.autoAnnounceNewProducts,
                      }))
                    }
                  />
                  <ToggleRow
                    title="Auto-Announce Restocks"
                    description="Notifies subscribers when an out-of-stock product returns to available stock."
                    checked={updatesChannel.autoAnnounceRestock}
                    onToggle={() =>
                      setUpdatesChannel((prev) => ({
                        ...prev,
                        autoAnnounceRestock: !prev.autoAnnounceRestock,
                      }))
                    }
                  />
                  <ToggleRow
                    title="Auto-Announce Sold-Out Alerts"
                    description="Posts a concise notice when an active product drops to 0 stock (protected by Safe Sync Guard)."
                    checked={updatesChannel.autoAnnounceSoldOut}
                    onToggle={() =>
                      setUpdatesChannel((prev) => ({
                        ...prev,
                        autoAnnounceSoldOut: !prev.autoAnnounceSoldOut,
                      }))
                    }
                  />
                  <ToggleRow
                    title="Enable Promotional Announcements"
                    description="Allows admins to publish custom announcements with images and inline buttons."
                    checked={updatesChannel.autoAnnouncePromotions}
                    onToggle={() =>
                      setUpdatesChannel((prev) => ({
                        ...prev,
                        autoAnnouncePromotions: !prev.autoAnnouncePromotions,
                      }))
                    }
                  />
                  <ToggleRow
                    title="Auto-Publish Available Products Catalog After Sync"
                    description="Refreshes the category-grouped Available Products table in the channel whenever supplier sync detects stock changes."
                    checked={updatesChannel.autoPublishCatalogAfterSync}
                    onToggle={() =>
                      setUpdatesChannel((prev) => ({
                        ...prev,
                        autoPublishCatalogAfterSync: !prev.autoPublishCatalogAfterSync,
                      }))
                    }
                  />
                </div>
              </div>

              <div className="flex justify-end border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    void onSaveBotSettings({
                      expectedVersion: config.configVersion,
                      updatesChannel: {
                        enabled: updatesChannel.enabled,
                        chatId: updatesChannel.chatId,
                        username: updatesChannel.username,
                        title: updatesChannel.title,
                        inviteLink: updatesChannel.inviteLink,
                        autoAnnounceNewProducts: updatesChannel.autoAnnounceNewProducts,
                        autoAnnounceRestock: updatesChannel.autoAnnounceRestock,
                        autoAnnounceSoldOut: updatesChannel.autoAnnounceSoldOut,
                        autoAnnouncePromotions: updatesChannel.autoAnnouncePromotions,
                        autoPublishCatalogAfterSync: updatesChannel.autoPublishCatalogAfterSync,
                        catalogHeaderTitle: updatesChannel.catalogHeaderTitle,
                      },
                    })
                  }
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  Save Updates Channel Settings
                </button>
              </div>
            </div>
          </div>

          {/* 2. Available Products Catalog Publisher */}
          <div className="ssoma-card space-y-5 p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <Package className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Available Products Channel Catalog
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Generates a real-time, category-grouped aligned table (Product | Stock | Price)
                    from live SSoma database stock and automatically splits messages to stay under
                    Telegram&apos;s character limit.
                  </p>
                  {updatesChannel.lastCatalogPublishedAt && (
                    <p className="mt-1 text-[11px] text-slate-400">
                      Last published: {new Date(updatesChannel.lastCatalogPublishedAt).toLocaleString()} •{' '}
                      {updatesChannel.lastCatalogProductCount} product(s) in{' '}
                      {updatesChannel.lastCatalogMessageIds.length || 1} message(s)
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'preview_catalog'}
                  onClick={() => void onPreviewChannelCatalog()}
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {busyAction === 'preview_catalog' ? 'Loading...' : 'Preview Live Catalog'}
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'publish_catalog'}
                  onClick={() => void onPublishChannelCatalog()}
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  <Send className="h-3.5 w-3.5" />
                  {busyAction === 'publish_catalog' ? 'Publishing...' : 'Publish Catalog to Channel'}
                </button>
              </div>
            </div>

            <div className="max-w-md">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Catalog Message Header Title
              </label>
              <input
                value={updatesChannel.catalogHeaderTitle}
                onChange={(e) =>
                  setUpdatesChannel((prev) => ({ ...prev, catalogHeaderTitle: e.target.value }))
                }
                placeholder="📦 Available Products"
                className="ssoma-input h-9 text-xs"
              />
            </div>

            {catalogPreview && (
              <div className="space-y-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#273449] dark:bg-[#0B1120]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#0F172A] dark:text-white">
                    Live Catalog Preview ({catalogPreview.totalProducts} in-stock products across{' '}
                    {catalogPreview.categoryCount} categories)
                  </span>
                  <span className="rounded-full bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                    {catalogPreview.messages.length} Telegram message
                    {catalogPreview.messages.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {catalogPreview.messages.map((msg, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 dark:border-[#273449] dark:bg-[#111827]"
                    >
                      <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Message {idx + 1} / {catalogPreview.messages.length} ({msg.length} chars)
                      </p>
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
                        {msg.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. Custom Channel Announcement Composer */}
          <div className="ssoma-card space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Publish Custom Channel Announcement
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Send a formatted text or photo announcement with inline buttons directly to your
                  configured Updates Channel.
                </p>
              </div>
              <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-slate-50 p-1 dark:border-[#273449] dark:bg-slate-800/80">
                {(['HTML', 'Markdown'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setAnnounceFormat(fmt)}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                      announceFormat === fmt
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Announcement Message ({announceFormat})
                  </label>
                  <textarea
                    rows={5}
                    value={announceMessage}
                    onChange={(e) => setAnnounceMessage(e.target.value)}
                    placeholder="🔥 <b>Weekend Flash Drop!</b>&#10;&#10;Fresh ChatGPT Plus, CapCut Pro, and Canva Pro seats are now live in our Telegram store."
                    className="ssoma-input font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Optional Image URL (HTTPS)
                  </label>
                  <input
                    type="url"
                    value={announceMediaUrl}
                    onChange={(e) => setAnnounceMediaUrl(e.target.value)}
                    placeholder="https://example.com/banner.jpg"
                    className="ssoma-input h-9 text-xs"
                  />
                </div>

                {/* Inline URL Buttons */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Inline Action Buttons (optional, up to 6)
                    </label>
                    {announceButtons.length < 6 && (
                      <button
                        type="button"
                        onClick={() =>
                          setAnnounceButtons((prev) => [...prev, { text: '', url: '' }])
                        }
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Button
                      </button>
                    )}
                  </div>
                  {announceButtons.map((btn, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
                      <input
                        value={btn.text}
                        onChange={(e) =>
                          setAnnounceButtons((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, text: e.target.value } : item,
                            ),
                          )
                        }
                        placeholder="🛒 Open Store Bot"
                        className="ssoma-input h-9 text-xs"
                      />
                      <input
                        type="url"
                        value={btn.url}
                        onChange={(e) =>
                          setAnnounceButtons((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, url: e.target.value } : item,
                            ),
                          )
                        }
                        placeholder="https://t.me/your_bot"
                        className="ssoma-input h-9 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setAnnounceButtons((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Remove button"
                        className="rounded-xl border border-slate-200 px-2.5 text-slate-500 hover:text-red-600 dark:border-slate-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    disabled={!announceMessage.trim() || busyAction === 'publish_announcement'}
                    onClick={() => void handleSendCustomAnnouncement()}
                    className="ssoma-btn-primary !py-2 !text-xs"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {busyAction === 'publish_announcement'
                      ? 'Publishing...'
                      : 'Publish Announcement to Channel'}
                  </button>
                </div>
              </div>

              {/* Live Channel Post Preview */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#E8ECEF] p-3.5 dark:border-[#273449] dark:bg-[#0E1621]">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Live Channel Post Preview
                </p>
                <div className="overflow-hidden rounded-2xl rounded-tl-sm bg-white shadow-sm dark:bg-[#182533]">
                  {announceMediaUrl.trim() && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={announceMediaUrl.trim()}
                      alt="Announcement preview"
                      className="h-28 w-full object-cover"
                    />
                  )}
                  <div className="p-3 text-xs leading-relaxed text-slate-800 dark:text-slate-100">
                    {announceMessage.trim() ? (
                      renderPreviewTextLines(announceMessage)
                    ) : (
                      <span className="italic text-slate-400">
                        Your announcement preview updates here as you type...
                      </span>
                    )}
                  </div>
                </div>
                {announceButtons.filter((b) => b.text.trim()).length > 0 && (
                  <div className="mt-1.5 space-y-1">
                    {announceButtons
                      .filter((b) => b.text.trim())
                      .map((b, i) => (
                        <div
                          key={i}
                          className="rounded-lg bg-[#2B5278]/90 px-3 py-1.5 text-center text-[11px] font-semibold text-white"
                        >
                          {b.text}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: AUTOMATIC PURCHASE NOTIFICATIONS */}
      {tab === 'purchase_notifications' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="ssoma-card space-y-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
                  <BellRing className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Automatic Group Purchase Notifications
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Fires ONLY after server-verified payment confirmation. Customer identifiers are
                    strictly masked and delivery credentials are never included.
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {purchaseNotif.totalSentCount} sent
              </span>
            </div>

            <div className="divide-y divide-[#E2E8F0]/70 rounded-xl border border-[#E2E8F0] px-4 dark:divide-[#273449] dark:border-[#273449]">
              <ToggleRow
                title="Enable Confirmed Purchase Alerts"
                description="Automatically publish a verified purchase summary to your configured Telegram group."
                checked={purchaseNotif.enabled}
                onToggle={() =>
                  setPurchaseNotif((prev) => ({ ...prev, enabled: !prev.enabled }))
                }
              />
              <ToggleRow
                title="Send to Mandatory Community Group"
                description={`Uses your saved Mandatory Group (${config.groupsAndChannels.publicGroup.title || config.groupsAndChannels.publicGroup.chatId || 'not configured yet'}).`}
                checked={purchaseNotif.usePublicGroup}
                onToggle={() =>
                  setPurchaseNotif((prev) => ({
                    ...prev,
                    usePublicGroup: !prev.usePublicGroup,
                  }))
                }
              />
            </div>

            {!purchaseNotif.usePublicGroup && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Custom Target Group Chat ID or @username
                </label>
                <input
                  value={purchaseNotif.targetChatId}
                  onChange={(e) =>
                    setPurchaseNotif((prev) => ({ ...prev, targetChatId: e.target.value }))
                  }
                  placeholder="-1001234567890"
                  className="ssoma-input h-9 font-mono text-xs"
                />
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Purchase Notification Template (Telegram HTML)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setPurchaseNotif((prev) => ({
                      ...prev,
                      template: DEFAULT_PURCHASE_TEMPLATE,
                    }))
                  }
                  className="text-xs font-semibold text-[#4F46E5] hover:underline dark:text-[#818CF8]"
                >
                  Reset to default
                </button>
              </div>
              <textarea
                rows={8}
                value={purchaseNotif.template}
                onChange={(e) =>
                  setPurchaseNotif((prev) => ({ ...prev, template: e.target.value }))
                }
                className="ssoma-input font-mono text-xs"
              />
              <div className="flex flex-wrap gap-1.5">
                {PURCHASE_VARIABLES.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() =>
                      setPurchaseNotif((prev) => ({
                        ...prev,
                        template: `${prev.template}${token}`,
                      }))
                    }
                    className="rounded-lg border border-[#E2E8F0] bg-slate-50 px-2 py-1 font-mono text-[11px] font-medium text-[#4F46E5] hover:bg-[#EEF2FF] dark:border-[#273449] dark:bg-slate-800 dark:text-[#818CF8]"
                  >
                    + {token}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
              <p className="text-[11px] text-slate-400">
                {purchaseNotif.lastSentAt
                  ? `Last sent: ${new Date(purchaseNotif.lastSentAt).toLocaleString()}`
                  : 'No live purchase notifications sent yet'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'test_purchase_notif'}
                  onClick={() =>
                    void onTestPurchaseNotification({
                      template: purchaseNotif.template,
                      ...(!purchaseNotif.usePublicGroup && purchaseNotif.targetChatId.trim()
                        ? { targetChatId: purchaseNotif.targetChatId.trim() }
                        : {}),
                    })
                  }
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  <Send className="h-3.5 w-3.5" />
                  {busyAction === 'test_purchase_notif' ? 'Sending...' : 'Send Test Notification'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    void onSaveBotSettings({
                      expectedVersion: config.configVersion,
                      purchaseNotifications: {
                        enabled: purchaseNotif.enabled,
                        usePublicGroup: purchaseNotif.usePublicGroup,
                        targetChatId: purchaseNotif.targetChatId,
                        template: purchaseNotif.template,
                      },
                    })
                  }
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  Save Notification Settings
                </button>
              </div>
            </div>
          </div>

          {/* Live Group Purchase Alert Preview */}
          <div className="ssoma-card space-y-3 p-5">
            <div>
              <p className="text-xs font-bold text-[#0F172A] dark:text-white">
                Live Group Notification Preview
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Preview rendered with masked sample values
              </p>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-[#E8ECEF] p-3.5 dark:border-[#273449] dark:bg-[#0E1621]">
              <div className="mb-2 flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-bold text-white">
                  S
                </span>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    {config.groupsAndChannels.publicGroup.title || 'SSoma Community Group'}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {config.identity.botUsername || 'SSoma Bot'}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl rounded-tl-sm bg-white p-3 text-xs leading-relaxed text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                {renderPreviewTextLines(renderedPurchaseSample)}
                <span className="mt-1.5 block text-right text-[10px] text-slate-400">9:41</span>
              </div>
              <div className="mt-1.5 rounded-lg bg-[#2B5278]/90 px-3 py-1.5 text-center text-[11px] font-semibold text-white">
                🛍 Open SSoma Store
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Idempotent deduplication ensures every confirmed Order Number triggers at most one
              group alert. Pending, failed, or cancelled orders never notify.
            </p>
          </div>
        </div>
      )}

      {/* TAB 5: HELP & POLICY */}
      {tab === 'help_policy' && (
        <div className="ssoma-card space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                Customer Help &amp; Store Policy
              </h2>
            </div>
            <div className="inline-flex gap-1.5">
              {(
                [
                  { id: 'en', label: 'English' },
                  { id: 'so', label: 'Af-Soomaali' },
                  { id: 'ar', label: 'العربية' },
                ] as const
              ).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setHelpLang(l.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    helpLang === l.id
                      ? 'bg-[#4F46E5] text-white'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Help &amp; Support Message (/support)
              </label>
              <textarea
                rows={6}
                dir={helpLang === 'ar' ? 'rtl' : 'ltr'}
                value={helpText[helpLang] ?? ''}
                onChange={(e) => setHelpText((p) => ({ ...p, [helpLang]: e.target.value }))}
                className="ssoma-input font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Bot Store Policy Message (/policy)
              </label>
              <textarea
                rows={6}
                dir={helpLang === 'ar' ? 'rtl' : 'ltr'}
                value={policyText[helpLang] ?? ''}
                onChange={(e) => setPolicyText((p) => ({ ...p, [helpLang]: e.target.value }))}
                className="ssoma-input font-mono text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() =>
                void onSaveBotSettings({
                  expectedVersion: config.configVersion,
                  helpAndPolicy: { helpText, policyText },
                })
              }
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              Save Help &amp; Policy
            </button>
          </div>
        </div>
      )}

      {/* TAB 6: ANALYTICS & LOGS */}
      {tab === 'analytics_logs' && (
        <div className="space-y-6">
          {/* Channel & Group Announcement Delivery Log */}
          <div className="ssoma-card space-y-4 p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Recent Channel &amp; Group Announcements
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Idempotent delivery history for Purchase Alerts, New Products, Restocks, Catalog
                  Publishes, and Custom Announcements.
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {recentAnnouncements.length} recent
              </span>
            </div>

            {recentAnnouncements.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No channel posts or group purchase alerts recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] dark:border-[#273449]">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-bold uppercase text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                    <tr>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Target</th>
                      <th className="px-4 py-2.5">Summary</th>
                      <th className="px-4 py-2.5">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                    {recentAnnouncements.map((item) => (
                      <tr key={item._id}>
                        <td className="px-4 py-2.5 font-mono text-[11px] font-semibold">
                          {item.type}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              item.status === 'COMPLETED'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : item.status === 'FAILED'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {item.targetChatId}
                        </td>
                        <td className="max-w-xs truncate px-4 py-2.5 text-slate-700 dark:text-slate-200">
                          {item.errorMessage || item.summary || `${item.messageCount} message(s)`}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-400">
                          {item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Command Telemetry */}
            <div className="ssoma-card space-y-4 p-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Bot Command &amp; Interaction Telemetry
                  </h2>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {config.telemetry?.totalInteractions ?? 0} total interactions
                </span>
              </div>

              {commandEntries.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No command interactions recorded yet. Usage counts populate automatically as
                  customers run bot commands.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {commandEntries.map(([cmd, count]) => (
                    <div key={cmd}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">
                          /{cmd}
                        </span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {count}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#F1F5F9] dark:bg-[#1E293B]">
                        <div
                          className="h-full rounded-full bg-[#4F46E5] dark:bg-[#818CF8]"
                          style={{
                            width: `${Math.max(4, Math.round((count / maxCmdCount) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bot Audit Log */}
            <div className="ssoma-card space-y-4 p-6">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Recent Bot Configuration &amp; Security Audit Trail
              </h2>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No bot configuration changes or broadcasts logged yet.
                </p>
              ) : (
                <div className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                  {auditLogs.slice(0, 10).map((log) => (
                    <div key={log._id} className="py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-100">
                          {log.action}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {log.createdAt ? new Date(log.createdAt).toLocaleString() : ''}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        By {log.actor} {log.entityId ? `• ${log.entityId}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal to Start Update Cycle */}
      <ActionModal
        open={startCycleModalOpen}
        title="Start Customer Update Cycle?"
        description="Customers who started earlier will be prompted once on their next interaction to send /start so they load the updated menu and onboarding. Starting a cycle does NOT broadcast messages automatically."
        confirmLabel="Activate Update Cycle"
        inputLabel="Prompt shown to existing customers"
        inputValue={cyclePrompt}
        onInputChange={setCyclePrompt}
        busy={busyAction === 'start_cycle'}
        onClose={() => !busyAction && setStartCycleModalOpen(false)}
        onConfirm={async () => {
          await onStartUpdateCycle(cyclePrompt);
          setStartCycleModalOpen(false);
        }}
      />
    </div>
  );
}
