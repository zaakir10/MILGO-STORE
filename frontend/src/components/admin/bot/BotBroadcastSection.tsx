'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ActionModal,
  EmptyStateCard,
  PageHeader,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import type {
  BotAudienceCounts,
  BroadcastAudienceType,
  BroadcastJobItem,
} from './botTypes';

interface BroadcastButtonDraft {
  text: string;
  actionType: 'URL' | 'CALLBACK';
  value: string;
}

interface BotBroadcastSectionProps {
  audienceCounts: BotAudienceCounts;
  jobs: BroadcastJobItem[];
  loadingJobs: boolean;
  onRefreshJobs: () => Promise<void>;
  onSendTest: (payload: {
    format: 'HTML' | 'Markdown';
    message: string;
    mediaType: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: BroadcastButtonDraft[];
    testTgUserId?: string;
  }) => Promise<void>;
  onStartBroadcast: (payload: {
    format: 'HTML' | 'Markdown';
    message: string;
    mediaType: 'NONE' | 'PHOTO';
    mediaUrl?: string;
    buttons?: BroadcastButtonDraft[];
    audience: BroadcastAudienceType;
  }) => Promise<void>;
  onCancelBroadcast: (jobCode: string) => Promise<void>;
  onNavigateHome: () => void;
}

const AUDIENCE_OPTIONS: Array<{
  id: BroadcastAudienceType;
  label: string;
  description: string;
}> = [
  {
    id: 'ALL_SUBSCRIBERS',
    label: 'All Eligible Subscribers',
    description: 'Every customer who started or linked the bot (excludes blocked chats).',
  },
  {
    id: 'ACTIVE_30D',
    label: 'Active Customers (30 Days)',
    description: 'Subscribers who interacted with the bot within the past 30 days.',
  },
  {
    id: 'LINKED_CUSTOMERS',
    label: 'Linked SSoma Accounts',
    description: 'Only Telegram users verified & linked to an SSoma Clerk profile.',
  },
  {
    id: 'UNLINKED_SUBSCRIBERS',
    label: 'Unlinked Bot Visitors',
    description: 'Bot visitors who started /start but have not linked a web account yet.',
  },
];

const CALLBACK_BUTTON_PRESETS = [
  { label: 'Browse Products', value: 'nav:catalog' },
  { label: 'View Categories', value: 'cat:categories' },
  { label: 'My Orders', value: 'ord:list:1' },
  { label: 'Customer Support', value: 'sup:info' },
];

export function BotBroadcastSection({
  audienceCounts,
  jobs,
  loadingJobs,
  onRefreshJobs,
  onSendTest,
  onStartBroadcast,
  onCancelBroadcast,
  onNavigateHome,
}: BotBroadcastSectionProps) {
  const [tab, setTab] = useState<'compose' | 'history'>('compose');
  const [messageMode, setMessageMode] = useState<'standard' | 'rich'>('standard');
  const [format, setFormat] = useState<'HTML' | 'Markdown'>('HTML');
  const [message, setMessage] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [audience, setAudience] = useState<BroadcastAudienceType>('ALL_SUBSCRIBERS');
  const [buttons, setButtons] = useState<BroadcastButtonDraft[]>([]);

  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testTgIdInput, setTestTgIdInput] = useState('');
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [reuseModalOpen, setReuseModalOpen] = useState(false);
  const [expandedFailureJobCode, setExpandedFailureJobCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hasActiveJob = useMemo(
    () => jobs.some((j) => j.status === 'PENDING' || j.status === 'RUNNING'),
    [jobs],
  );

  // Auto-poll broadcast progress cleanly while active jobs exist
  useEffect(() => {
    if (!hasActiveJob && tab !== 'history') return;
    if (!hasActiveJob) return;
    const timer = setInterval(() => {
      void onRefreshJobs();
    }, 3000);
    return () => clearInterval(timer);
  }, [hasActiveJob, tab, onRefreshJobs]);

  const selectedAudienceCount = useMemo(() => {
    switch (audience) {
      case 'ACTIVE_30D':
        return audienceCounts.active30d;
      case 'LINKED_CUSTOMERS':
        return audienceCounts.linkedCustomers;
      case 'UNLINKED_SUBSCRIBERS':
        return audienceCounts.unlinkedSubscribers;
      default:
        return audienceCounts.allSubscribers;
    }
  }, [audience, audienceCounts]);

  function resetDraft() {
    setMessage('');
    setMediaUrl('');
    setButtons([]);
    setMessageMode('standard');
    setFormat('HTML');
  }

  function addButtonRow() {
    if (buttons.length >= 6) return;
    setButtons((prev) => [
      ...prev,
      { text: 'Browse Store', actionType: 'CALLBACK', value: 'nav:catalog' },
    ]);
  }

  function insertFormattingSnippet(tagOpen: string, tagClose: string) {
    setMessage((prev) => `${prev}${tagOpen}text${tagClose}`);
  }

  async function handleConfirmSend() {
    setBusy(true);
    try {
      await onStartBroadcast({
        format,
        message: message.trim(),
        mediaType: messageMode === 'rich' && mediaUrl.trim() ? 'PHOTO' : 'NONE',
        mediaUrl: messageMode === 'rich' && mediaUrl.trim() ? mediaUrl.trim() : undefined,
        buttons,
        audience,
      });
      setConfirmSendOpen(false);
      setTab('history');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendTestSubmit() {
    setBusy(true);
    try {
      await onSendTest({
        format,
        message: message.trim(),
        mediaType: messageMode === 'rich' && mediaUrl.trim() ? 'PHOTO' : 'NONE',
        mediaUrl: messageMode === 'rich' && mediaUrl.trim() ? mediaUrl.trim() : undefined,
        buttons,
        testTgUserId: testTgIdInput.trim() || undefined,
      });
      setTestModalOpen(false);
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = message.trim().length > 0 && selectedAudienceCount > 0 && !busy;

  return (
    <div>
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Broadcast' },
        ]}
        title="Broadcast"
        subtitle="Compose targeted announcements with Telegram formatting, optional media, test delivery, and live rate-limited progress."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={resetDraft} className="ssoma-btn-outline !py-2 !text-xs">
              New draft
            </button>
            <button
              type="button"
              disabled={jobs.length === 0}
              onClick={() => setReuseModalOpen(true)}
              className="ssoma-btn-outline !py-2 !text-xs disabled:opacity-45"
            >
              Reuse a message
            </button>
          </div>
        }
      />

      <UnderlineTabs
        tabs={[
          { id: 'compose', label: 'Compose' },
          { id: 'history', label: 'History', count: jobs.length },
        ]}
        activeId={tab}
        onChange={(id) => {
          setTab(id as 'compose' | 'history');
          if (id === 'history') void onRefreshJobs();
        }}
      />

      {tab === 'compose' && (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* Left Composer Card */}
          <div className="ssoma-card space-y-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#273449]">
              <div className="flex items-center gap-2">
                <Send className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Message</h2>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                Draft
              </span>
            </div>

            {/* Standard vs Rich Mode Switcher */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Message format
              </span>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/80">
                {(
                  [
                    { id: 'standard', label: 'Standard message' },
                    { id: 'rich', label: 'Rich message' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMessageMode(m.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      messageMode === m.id
                        ? 'bg-white text-[#4F46E5] shadow-xs dark:bg-[#111827] dark:text-[#818CF8]'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/70 px-3.5 py-2.5 text-[11px] text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
              <span>
                {messageMode === 'rich'
                  ? 'Supports formatted headings, HTTPS photo attachment, and interactive buttons.'
                  : 'Lightweight text announcement sent with Telegram formatting.'}
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Parse mode"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as 'HTML' | 'Markdown')}
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="HTML">HTML</option>
                  <option value="Markdown">Markdown</option>
                </select>
                {format === 'HTML' && (
                  <>
                    <button
                      type="button"
                      onClick={() => insertFormattingSnippet('<b>', '</b>')}
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-bold hover:border-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:hover:border-[#818CF8]"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => insertFormattingSnippet('<i>', '</i>')}
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 italic hover:border-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:hover:border-[#818CF8]"
                    >
                      I
                    </button>
                    <button
                      type="button"
                      onClick={() => insertFormattingSnippet('<code>', '</code>')}
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono hover:border-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:hover:border-[#818CF8]"
                    >
                      Code
                    </button>
                  </>
                )}
              </div>
            </div>

            {messageMode === 'rich' && (
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <ImageIcon className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
                  Optional Image Attachment URL (HTTPS)
                </label>
                <input
                  type="url"
                  value={mediaUrl}
                  onChange={(e) => setMediaUrl(e.target.value)}
                  placeholder="https://cdn.ssoma.store/offers/promo-banner.jpg"
                  className="ssoma-input h-9 text-xs"
                />
              </div>
            )}

            <div>
              <textarea
                rows={7}
                maxLength={4000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write your announcement message for customers here..."
                className="ssoma-input text-xs leading-relaxed"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  Max {messageMode === 'rich' && mediaUrl.trim() ? '1,024 photo caption' : '4,000'}{' '}
                  characters
                </span>
                <span>{message.length} chars</span>
              </div>
            </div>

            {/* Reply / Inline Buttons */}
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-[#273449]">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
                    Reply buttons ({buttons.length})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Attach optional shortcuts or HTTPS links below your broadcast message.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={buttons.length >= 6}
                  onClick={addButtonRow}
                  className="ssoma-btn-outline !py-1.5 !text-[11px] disabled:opacity-45"
                >
                  <Plus className="h-3 w-3" /> Add button
                </button>
              </div>

              {buttons.length > 0 && (
                <div className="space-y-2.5">
                  {buttons.map((b, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-2.5 dark:bg-slate-900/60 sm:grid-cols-[1fr_110px_1fr_auto]"
                    >
                      <input
                        placeholder="Button text"
                        maxLength={64}
                        value={b.text}
                        onChange={(e) =>
                          setButtons((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, text: e.target.value } : item)),
                          )
                        }
                        className="ssoma-input h-8 text-xs"
                      />
                      <select
                        value={b.actionType}
                        onChange={(e) => {
                          const nextType = e.target.value as 'URL' | 'CALLBACK';
                          setButtons((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    actionType: nextType,
                                    value: nextType === 'URL' ? 'https://' : 'nav:catalog',
                                  }
                                : item,
                            ),
                          );
                        }}
                        className="ssoma-input h-8 text-xs"
                      >
                        <option value="CALLBACK">Bot Screen</option>
                        <option value="URL">HTTPS Link</option>
                      </select>

                      {b.actionType === 'CALLBACK' ? (
                        <select
                          value={b.value}
                          onChange={(e) =>
                            setButtons((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, value: e.target.value } : item,
                              ),
                            )
                          }
                          className="ssoma-input h-8 text-xs"
                        >
                          {CALLBACK_BUTTON_PRESETS.map((p) => (
                            <option key={p.value} value={p.value}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="url"
                          placeholder="https://ssoma.store/products"
                          value={b.value}
                          onChange={(e) =>
                            setButtons((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, value: e.target.value } : item,
                              ),
                            )
                          }
                          className="ssoma-input h-8 text-xs"
                        />
                      )}

                      <button
                        type="button"
                        onClick={() => setButtons((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remove button"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Inline Live Telegram Bubble Preview */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#E8ECEF] p-4 dark:border-[#273449] dark:bg-[#0E1621]">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Telegram Message Preview
              </p>
              <div className="max-w-md rounded-2xl rounded-tl-sm bg-white p-3 text-xs leading-relaxed text-slate-800 shadow-sm dark:bg-[#182533] dark:text-slate-100">
                {messageMode === 'rich' && mediaUrl.trim() && (
                  <div className="mb-2 rounded-lg bg-slate-100 px-3 py-2 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                    🖼️ Photo: <span className="break-all font-mono">{mediaUrl.trim()}</span>
                  </div>
                )}
                <p className="whitespace-pre-wrap">
                  {message.trim() || 'Your formatted broadcast preview will appear here...'}
                </p>
              </div>
              {buttons.length > 0 && (
                <div className="mt-1.5 max-w-md space-y-1">
                  {buttons.map((b, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-center gap-1 rounded-lg bg-[#2B5278]/90 px-3 py-1.5 text-[11px] font-semibold text-white shadow-xs"
                    >
                      <span>{b.text}</span>
                      {b.actionType === 'URL' && <ExternalLink className="h-3 w-3 opacity-80" />}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Audience & Dispatch Panel */}
          <div className="space-y-4">
            <div className="ssoma-card space-y-4 p-5">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Audience</h2>
              </div>

              <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900/60">
                <p className="text-3xl font-extrabold tabular-nums text-[#0F172A] dark:text-white">
                  {selectedAudienceCount}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Eligible recipients ({audienceCounts.blockedCount} blocked suppressed)
                </p>
              </div>

              <div className="space-y-2">
                {AUDIENCE_OPTIONS.map((opt) => {
                  const count =
                    opt.id === 'ACTIVE_30D'
                      ? audienceCounts.active30d
                      : opt.id === 'LINKED_CUSTOMERS'
                        ? audienceCounts.linkedCustomers
                        : opt.id === 'UNLINKED_SUBSCRIBERS'
                          ? audienceCounts.unlinkedSubscribers
                          : audienceCounts.allSubscribers;
                  const active = audience === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAudience(opt.id)}
                      className={`w-full rounded-xl border p-3 text-left transition-colors ${
                        active
                          ? 'border-[#4F46E5] bg-[#EEF2FF]/70 dark:border-[#818CF8] dark:bg-[#4F46E5]/15'
                          : 'border-[#E2E8F0] hover:border-slate-300 dark:border-[#273449] dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#0F172A] dark:text-white">
                          {opt.label}
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 shadow-2xs dark:bg-slate-800 dark:text-slate-200">
                          {count}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                        {opt.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  disabled={!message.trim() || busy}
                  onClick={() => setTestModalOpen(true)}
                  className="ssoma-btn-outline w-full justify-center !py-2.5 !text-xs disabled:opacity-45"
                >
                  Send Test Message
                </button>
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={() => setConfirmSendOpen(true)}
                  className="ssoma-btn-primary w-full justify-center !py-2.5 !text-xs disabled:opacity-45"
                >
                  <Send className="h-3.5 w-3.5" />
                  Review and send
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Counts reflect Telegram Bot API send confirmations (&ldquo;Accepted by Telegram&rdquo;).
            </p>
            <button
              type="button"
              onClick={() => void onRefreshJobs()}
              className="ssoma-btn-outline !py-1.5 !text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingJobs ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {jobs.length === 0 ? (
            <EmptyStateCard
              icon={Send}
              title="No broadcasts sent yet"
              description="Compose an announcement or offer in the Compose tab to see live Telegram delivery analytics here."
              action={
                <button
                  type="button"
                  onClick={() => setTab('compose')}
                  className="ssoma-btn-primary !py-2 !text-xs"
                >
                  Compose Broadcast
                </button>
              }
            />
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const processed = job.acceptedByTelegramCount + job.failedCount;
                const pct =
                  job.totalRecipients > 0
                    ? Math.min(100, Math.round((processed / job.totalRecipients) * 100))
                    : 0;
                const showFailures = expandedFailureJobCode === job.jobCode;
                return (
                  <div key={job.jobCode} className="ssoma-card p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-white">
                            {job.jobCode}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              job.status === 'COMPLETED'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : job.status === 'RUNNING' || job.status === 'PENDING'
                                  ? 'bg-[#EEF2FF] text-[#4338CA] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]'
                                  : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                            }`}
                          >
                            {job.status}
                          </span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {job.audience}
                          </span>
                        </div>
                        <p className="mt-2 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                          {job.message}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {(job.status === 'PENDING' || job.status === 'RUNNING') && (
                          <button
                            type="button"
                            onClick={() => void onCancelBroadcast(job.jobCode)}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:bg-red-950/60 dark:text-red-300"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                        )}
                        {(job.failures?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFailureJobCode(showFailures ? null : job.jobCode)
                            }
                            className="ssoma-btn-outline !py-1.5 !text-xs"
                          >
                            Errors ({job.failures?.length})
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="mt-4">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>Completion: {pct}%</span>
                        <span>
                          Started:{' '}
                          {job.startedAt
                            ? new Date(job.startedAt).toLocaleString()
                            : 'Queued'}{' '}
                          {job.completedAt
                            ? `• Finished: ${new Date(job.completedAt).toLocaleString()}`
                            : ''}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-[#4F46E5] transition-all dark:bg-[#818CF8]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    {/* Delivery Counters */}
                    <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                      <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-900/50">
                        <p className="text-[10px] font-semibold uppercase text-slate-400">Total</p>
                        <p className="font-bold text-[#0F172A] dark:text-white">
                          {job.totalRecipients}
                        </p>
                      </div>
                      <div className="rounded-lg bg-emerald-50/70 px-3 py-2 dark:bg-emerald-950/30">
                        <p className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                          Accepted by Telegram
                        </p>
                        <p className="font-bold text-emerald-700 dark:text-emerald-300">
                          {job.acceptedByTelegramCount}
                        </p>
                      </div>
                      <div className="rounded-lg bg-red-50/70 px-3 py-2 dark:bg-red-950/30">
                        <p className="text-[10px] font-semibold uppercase text-red-700 dark:text-red-300">
                          Failed
                        </p>
                        <p className="font-bold text-red-700 dark:text-red-300">
                          {job.failedCount}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-900/50">
                        <p className="text-[10px] font-semibold uppercase text-slate-400">Pending</p>
                        <p className="font-bold text-[#0F172A] dark:text-white">
                          {job.pendingCount}
                        </p>
                      </div>
                    </div>

                    {showFailures && job.failures && job.failures.length > 0 && (
                      <div className="mt-3 max-h-48 overflow-y-auto rounded-xl border border-red-200 bg-red-50/60 p-3 text-xs dark:border-red-900/50 dark:bg-red-950/30">
                        {job.failures.map((f, i) => (
                          <div
                            key={i}
                            className="flex items-start gap-2 border-b border-red-200/50 py-1.5 last:border-b-0 dark:border-red-900/40"
                          >
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                            <span>
                              <code className="font-mono font-bold">tg:{f.tgUserId}</code> —{' '}
                              {f.reason}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal Before Mass Broadcast */}
      <ActionModal
        open={confirmSendOpen}
        title={`Send broadcast to ${selectedAudienceCount} recipient${selectedAudienceCount === 1 ? '' : 's'}?`}
        description="Messages are dispatched cleanly in the background respecting Telegram Bot API rate limits (~25 messages/sec). Duplicate recipients are prevented automatically."
        confirmLabel="Queue & Send Broadcast"
        busy={busy}
        onClose={() => !busy && setConfirmSendOpen(false)}
        onConfirm={() => void handleConfirmSend()}
      />

      {/* Test Message Modal */}
      <ActionModal
        open={testModalOpen}
        title="Send Test Broadcast"
        description="Sends a single preview message via the configured Store Bot. Leave empty to deliver to your own linked Telegram admin account."
        confirmLabel="Send Test"
        inputLabel="Optional Numeric Telegram User ID"
        inputValue={testTgIdInput}
        inputPlaceholder="Leave blank to use your linked Admin Telegram ID"
        onInputChange={setTestTgIdInput}
        busy={busy}
        onClose={() => !busy && setTestModalOpen(false)}
        onConfirm={() => void handleSendTestSubmit()}
      />

      {/* Reuse Previous Message Picker */}
      {reuseModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl dark:border-[#273449] dark:bg-[#111827]">
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
              Reuse Previous Broadcast
            </h3>
            <div className="mt-4 max-h-72 space-y-2 overflow-y-auto">
              {jobs.map((j) => (
                <button
                  key={j.jobCode}
                  type="button"
                  onClick={() => {
                    setFormat(j.format);
                    setMessage(j.message);
                    if (j.mediaType === 'PHOTO' && j.mediaUrl) {
                      setMessageMode('rich');
                      setMediaUrl(j.mediaUrl);
                    }
                    setButtons(j.buttons || []);
                    setReuseModalOpen(false);
                    setTab('compose');
                  }}
                  className="w-full rounded-xl border border-[#E2E8F0] p-3 text-left hover:border-[#4F46E5] dark:border-[#273449] dark:hover:border-[#818CF8]"
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-mono font-bold text-[#4F46E5] dark:text-[#818CF8]">{j.jobCode}</span>
                    <span>
                      <CheckCircle2 className="mr-1 inline h-3 w-3 text-emerald-500" />
                      {j.acceptedByTelegramCount}/{j.totalRecipients}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-700 dark:text-slate-200">
                    {j.message}
                  </p>
                </button>
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setReuseModalOpen(false)}
                className="ssoma-btn-outline !py-2 !text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
