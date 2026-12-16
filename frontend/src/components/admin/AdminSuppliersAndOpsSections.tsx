'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  EyeOff,
  Globe,
  KeyRound,
  Layers,
  PlugZap,
  Plus,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Terminal,
  Upload,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  EmptyStateCard,
  PageHeader,
  PulseStatCard,
} from '@/components/dashboard/DashboardPrimitives';
import { FilterToolbar } from '@/components/dashboard/FilterToolbar';
import { formatDateTime, formatUsd } from '@/lib/format';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';
import type {
  AdminStockSyncData,
  AdminSupplierApiLogItem,
  AdminSupplierItem,
  AdminSuppliersResponse,
  AdminSupplierWalletsData,
} from './types';

export interface SupplierFormPayload {
  name: string;
  code: string;
  logo: string;
  type: 'API' | 'MANUAL';
  adapterKey: 'GG_SOMA' | 'CUSTOM_API' | 'MANUAL';
  baseUrl: string;
  apiKey: string;
  authHeader: string;
  clearCredentials?: boolean;
  isEnabled: boolean;
  notes: string;
}

const DEFAULT_SUPPLIER_FORM: SupplierFormPayload = {
  name: '',
  code: '',
  logo: '',
  type: 'API',
  adapterKey: 'CUSTOM_API',
  baseUrl: '',
  apiKey: '',
  authHeader: '',
  clearCredentials: false,
  isEnabled: true,
  notes: '',
};

function supplierStatusBadge(status: AdminSupplierItem['status']) {
  if (status === 'ACTIVE') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300';
  }
  if (status === 'DEGRADED') {
    return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300';
  }
  if (status === 'DISABLED') {
    return 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400';
  }
  return 'border-indigo-200 bg-[#EEF2FF] text-[#4338CA] dark:border-indigo-800/70 dark:bg-[#4F46E5]/15 dark:text-[#818CF8]';
}

export function AdminSuppliersSection({
  data,
  testingId,
  syncingId,
  onSaveSupplier,
  onToggleEnabled,
  onTestConnection,
  onSyncSupplier,
  onViewApiLogs,
  onUploadImage,
  onNavigateHome,
}: {
  data: AdminSuppliersResponse | null;
  testingId: string | null;
  syncingId: string | null;
  onSaveSupplier: (editingId: string | null, payload: SupplierFormPayload) => Promise<void>;
  onToggleEnabled: (supplier: AdminSupplierItem) => Promise<void>;
  onTestConnection: (supplier: AdminSupplierItem) => Promise<void>;
  onSyncSupplier: (supplier: AdminSupplierItem) => Promise<void>;
  onViewApiLogs: (supplierCode: string) => void;
  onUploadImage?: (dataUrl: string, filename: string) => Promise<string>;
  onNavigateHome: () => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<AdminSupplierItem | null>(null);
  const [form, setForm] = useState<SupplierFormPayload>(DEFAULT_SUPPLIER_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const items = data?.items ?? [];
  const summary = data?.summary;

  function openCreate() {
    setEditingSupplier(null);
    setForm(DEFAULT_SUPPLIER_FORM);
    setModalOpen(true);
  }

  function openEdit(s: AdminSupplierItem) {
    setEditingSupplier(s);
    setForm({
      name: s.name,
      code: s.code,
      logo: s.logo || '',
      type: s.type,
      adapterKey: s.adapterKey,
      baseUrl: s.baseUrl || '',
      apiKey: '',
      authHeader: '',
      clearCredentials: false,
      isEnabled: s.isEnabled,
      notes: s.notes || '',
    });
    setModalOpen(true);
  }

  async function handleLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadImage) return;
    setUploadingLogo(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      const urlPath = await onUploadImage(dataUrl, file.name);
      setForm((prev) => ({ ...prev, logo: urlPath }));
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSupplier(editingSupplier?.id ?? null, form);
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Suppliers' },
        ]}
        title="Supplier Management"
        subtitle="Manage API and manual fulfillment suppliers, AES-256-GCM encrypted credentials, live balances, and sync health."
        badge={{ label: `${items.length} registered`, tone: 'purple' }}
        actions={
          <button type="button" onClick={openCreate} className="ssoma-btn-primary !py-2 !text-xs">
            <Plus className="h-4 w-4" />
            Add Supplier
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PulseStatCard
          label="Active Suppliers"
          value={summary?.activeSuppliers ?? items.filter((s) => s.status === 'ACTIVE').length}
          sublabel={`${summary?.apiSuppliers ?? 0} API · ${summary?.manualSuppliers ?? 0} Manual`}
          accent="emerald"
          icon={Server}
        />
        <PulseStatCard
          label="Combined API Wallets"
          value={formatUsd(summary?.totalWalletMinor ?? 0, 'USD')}
          sublabel="Live cached wholesale reserve"
          accent="purple"
          icon={Wallet}
        />
        <PulseStatCard
          label="Linked Products"
          value={summary?.totalImportedProducts ?? 0}
          sublabel="Mapped across all suppliers"
          accent="sky"
          icon={Layers}
        />
        <PulseStatCard
          label="Credential Security"
          value="AES-256-GCM"
          sublabel="Encrypted at rest · Never exposed"
          accent="slate"
          icon={ShieldCheck}
        />
      </div>

      {items.length === 0 ? (
        <EmptyStateCard
          icon={Server}
          title="No suppliers configured"
          description="Add your first API or manual fulfillment supplier to connect SSOMA products."
          action={
            <button type="button" onClick={openCreate} className="ssoma-btn-primary !py-2 !text-xs">
              <Plus className="h-4 w-4" />
              Add Supplier
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {items.map((s) => {
            const logoSrc = resolveMediaUrl(s.logo);
            const isTesting = testingId === s.id;
            const isSyncing = syncingId === s.id;
            return (
              <div
                key={s.id}
                className="ssoma-dash-card flex flex-col justify-between gap-4 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#EEF2FF] text-xs font-extrabold text-[#4F46E5] dark:border-[#273449] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                        {logoSrc ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={logoSrc} alt={s.name} className="h-full w-full object-cover" />
                        ) : (
                          s.code.slice(0, 3)
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-sm font-bold text-[#0F172A] dark:text-white">
                            {s.name}
                          </h2>
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {s.type}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {s.type === 'API' ? s.baseUrl || 'No Base URL configured' : `Code: ${s.code}`}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${supplierStatusBadge(s.status)}`}
                    >
                      {s.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs dark:border-[#273449] dark:bg-[#0B1120] sm:grid-cols-3">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Wallet Balance
                      </p>
                      <p className="mt-0.5 font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {s.type === 'API' ? formatUsd(s.cachedBalance, s.cachedCurrency) : 'Local Vault'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Products
                      </p>
                      <p className="mt-0.5 font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {s.productCount}{' '}
                        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                          ({s.inStockProductCount} live)
                        </span>
                      </p>
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Credentials
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        <KeyRound className="h-3 w-3 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                        <span className="truncate">{s.credentialHint}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      Last successful sync:{' '}
                      <strong className="text-[#0F172A] dark:text-slate-200">
                        {s.lastSuccessfulSyncAt ? formatDateTime(s.lastSuccessfulSyncAt) : 'Never'}
                      </strong>
                    </span>
                    <span>Health: {s.lastHealthStatus}</span>
                  </div>

                  {s.lastSyncError && (
                    <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                      {s.lastSyncError}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3 dark:border-[#273449]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => void onTestConnection(s)}
                      className="ssoma-btn-outline !px-3 !py-1.5 !text-xs"
                    >
                      <PlugZap className={`h-3.5 w-3.5 ${isTesting ? 'animate-pulse' : ''}`} />
                      {isTesting ? 'Testing...' : 'Test Connection'}
                    </button>
                    {(s.code === 'GG_SOMA' || s.adapterKey === 'GG_SOMA') && (
                      <button
                        type="button"
                        disabled={!s.isEnabled || !s.hasCredentials || isSyncing}
                        onClick={() => void onSyncSupplier(s)}
                        className="ssoma-btn-primary !px-3 !py-1.5 !text-xs"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                        {isSyncing ? 'Syncing...' : 'Sync Now'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onViewApiLogs(s.code)}
                      className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-[#F1F5F9] dark:border-[#273449] dark:text-slate-300 dark:hover:bg-[#1E293B]"
                    >
                      API Logs
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onToggleEnabled(s)}
                      className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-[#F1F5F9] dark:border-[#273449] dark:text-slate-300 dark:hover:bg-[#1E293B]"
                    >
                      {s.isEnabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(s)}
                      className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-semibold text-[#4F46E5] hover:bg-[#EEF2FF] dark:border-[#273449] dark:text-[#818CF8] dark:hover:bg-[#4F46E5]/15"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Supplier Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white text-[#0F172A] shadow-2xl dark:border-[#273449] dark:bg-[#111827] dark:text-[#F8FAFC]">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4 dark:border-[#273449]">
              <div>
                <h2 className="text-base font-bold dark:text-white">
                  {editingSupplier ? `Edit Supplier — ${editingSupplier.name}` : 'Register Supplier'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Credentials are encrypted server-side with AES-256-GCM and never returned to the browser.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 overflow-y-auto p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="ssoma-label">Supplier Name</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. GG Soma Partner API"
                    className="ssoma-input"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Supplier Code</label>
                  <input
                    disabled={Boolean(editingSupplier)}
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                    placeholder="GG_SOMA"
                    className="ssoma-input font-mono text-xs disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="ssoma-label">Supplier Type</label>
                  <select
                    value={form.type}
                    onChange={(e) => {
                      const nextType = e.target.value as 'API' | 'MANUAL';
                      setForm({
                        ...form,
                        type: nextType,
                        adapterKey: nextType === 'MANUAL' ? 'MANUAL' : form.adapterKey === 'MANUAL' ? 'CUSTOM_API' : form.adapterKey,
                      });
                    }}
                    className="ssoma-input"
                  >
                    <option value="API">API Supplier (Automated)</option>
                    <option value="MANUAL">Manual Supplier (Local Stock)</option>
                  </select>
                </div>
                <div>
                  <label className="ssoma-label">Integration Adapter</label>
                  <select
                    disabled={form.type === 'MANUAL'}
                    value={form.adapterKey}
                    onChange={(e) =>
                      setForm({ ...form, adapterKey: e.target.value as SupplierFormPayload['adapterKey'] })
                    }
                    className="ssoma-input disabled:opacity-60"
                  >
                    <option value="GG_SOMA">GG Soma Partner API v1</option>
                    <option value="CUSTOM_API">Generic REST API</option>
                    <option value="MANUAL">Manual Inventory</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="ssoma-label">Supplier Logo (URL or Upload)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={form.logo}
                    onChange={(e) => setForm({ ...form, logo: e.target.value })}
                    placeholder="https://... or /uploads/products/..."
                    className="ssoma-input flex-1 text-xs"
                  />
                  {onUploadImage && (
                    <label className="ssoma-btn-outline cursor-pointer !py-2 !text-xs">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingLogo ? 'Uploading...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => void handleLogoFile(e)}
                      />
                    </label>
                  )}
                </div>
              </div>

              {form.type === 'API' && (
                <>
                  <div>
                    <label className="ssoma-label">API Base URL</label>
                    <input
                      type="url"
                      value={form.baseUrl}
                      onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                      placeholder="https://ggsoma.store/api/partner/v1"
                      className="ssoma-input font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="ssoma-label">
                      API Key / Token (Encrypted at Rest)
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={form.apiKey}
                      onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                      placeholder={
                        editingSupplier?.hasCredentials
                          ? `Current: ${editingSupplier.credentialHint} — leave blank to keep`
                          : 'Paste supplier API key'
                      }
                      className="ssoma-input font-mono text-xs"
                    />
                    {editingSupplier?.hasCredentials && (
                      <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                        <input
                          type="checkbox"
                          checked={Boolean(form.clearCredentials)}
                          onChange={(e) => setForm({ ...form, clearCredentials: e.target.checked })}
                          className="rounded border-slate-300 text-[#4F46E5]"
                        />
                        Clear stored database credentials (GG Soma falls back to server ENV)
                      </label>
                    )}
                  </div>
                </>
              )}

              <div>
                <label className="ssoma-label">Internal Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Account manager contact, SLA, rate limits..."
                  className="ssoma-input text-xs"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.isEnabled}
                  onChange={(e) => setForm({ ...form, isEnabled: e.target.checked })}
                  className="rounded border-slate-300 text-[#4F46E5]"
                />
                Supplier enabled for catalog synchronization and order fulfillment
              </label>

              <div className="flex justify-end gap-2.5 border-t border-[#E2E8F0] pt-4 dark:border-[#273449]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="ssoma-btn-outline !py-2 !text-xs"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="ssoma-btn-primary !py-2 !text-xs">
                  {saving ? 'Encrypting & Saving...' : editingSupplier ? 'Save Changes' : 'Create Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminStockSyncSection({
  data,
  syncing,
  savingSettings,
  onRunStockOnlySync,
  onRunFullSync,
  onSaveSyncSettings,
  onRefresh,
  onNavigateHome,
}: {
  data: AdminStockSyncData | null;
  syncing: boolean;
  savingSettings: boolean;
  onRunStockOnlySync: () => Promise<void>;
  onRunFullSync: () => Promise<void>;
  onSaveSyncSettings: (patch: {
    ggSomaAutoSyncEnabled: boolean;
    ggSomaSyncIntervalMinutes: number;
    ggSomaPublishNewProducts: boolean;
    ggSomaFetchDetailsOnSync: boolean;
    defaultMarkupPercent: number;
  }) => Promise<void>;
  onRefresh: () => void;
  onNavigateHome: () => void;
}) {
  const [autoEnabled, setAutoEnabled] = useState(data?.settings.autoSyncEnabled ?? true);
  const [intervalMin, setIntervalMin] = useState(String(data?.settings.syncIntervalMinutes ?? 15));
  const [markup, setMarkup] = useState(String(data?.settings.defaultMarkupPercent ?? 20));
  const [pubNew, setPubNew] = useState(data?.settings.publishNewProducts ?? false);
  const [fetchDetails, setFetchDetails] = useState(data?.settings.fetchDetailsOnSync ?? true);

  useEffect(() => {
    if (!data?.settings) return;
    setAutoEnabled(data.settings.autoSyncEnabled);
    setIntervalMin(String(data.settings.syncIntervalMinutes));
    setMarkup(String(data.settings.defaultMarkupPercent));
    setPubNew(data.settings.publishNewProducts);
    setFetchDetails(data.settings.fetchDetailsOnSync);
  }, [data?.settings]);

  const metrics = data?.metrics;
  const hiddenProducts = data?.hiddenOutOfStockProducts ?? [];
  const logs = data?.recentSyncLogs ?? [];

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault();
    await onSaveSyncSettings({
      ggSomaAutoSyncEnabled: autoEnabled,
      ggSomaSyncIntervalMinutes: Math.max(5, Math.min(1440, Number(intervalMin) || 15)),
      ggSomaPublishNewProducts: pubNew,
      ggSomaFetchDetailsOnSync: fetchDetails,
      defaultMarkupPercent: Math.max(0, Math.min(500, Number(markup) || 20)),
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Stock Synchronization' },
        ]}
        title="Automatic Stock Synchronization"
        subtitle="Automatically hides out-of-stock products across Website & Telegram Bot without deleting them, and restores visibility the moment stock returns."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onRefresh} className="ssoma-btn-outline !py-2 !text-xs">
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              disabled={!data?.configured || syncing}
              onClick={() => void onRunStockOnlySync()}
              className="ssoma-btn-outline !py-2 !text-xs"
            >
              <Zap className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
              {syncing ? 'Syncing...' : 'Fast Stock Sync'}
            </button>
            <button
              type="button"
              disabled={!data?.configured || syncing}
              onClick={() => void onRunFullSync()}
              className="ssoma-btn-primary !py-2 !text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Full Catalog Sync
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PulseStatCard
          label="In Stock (Supplier)"
          value={(metrics?.inStockCount ?? 0) + (metrics?.limitedCount ?? 0)}
          sublabel={`${metrics?.limitedCount ?? 0} low stock (≤5 units)`}
          accent="emerald"
          icon={CheckCircle2}
        />
        <PulseStatCard
          label="Auto-Hidden (Out of Stock)"
          value={metrics?.autoHiddenOutOfStockCount ?? 0}
          sublabel="Preserved in DB · Auto-restores on restock"
          accent="amber"
          icon={EyeOff}
        />
        <PulseStatCard
          label="Live on Website"
          value={metrics?.websiteLiveCount ?? 0}
          sublabel="Active + Available + Web visible"
          accent="purple"
          icon={Globe}
        />
        <PulseStatCard
          label="Live on Telegram Bot"
          value={metrics?.telegramLiveCount ?? 0}
          sublabel="Active + Available + Bot visible"
          accent="sky"
          icon={Send}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Safe Sync Policy + Schedule Config */}
        <form
          onSubmit={(e) => void handleSaveForm(e)}
          className="ssoma-dash-card space-y-4 p-5 lg:col-span-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Sync Schedule &amp; Safe Guard
            </h2>
            <span className="rounded-full bg-[#EEF2FF] px-2.5 py-0.5 text-[10px] font-bold text-[#4338CA] dark:bg-[#4F46E5]/20 dark:text-[#818CF8]">
              Safe Sync Enabled
            </span>
          </div>

          <div className="rounded-xl border border-indigo-200 bg-[#EEF2FF]/70 p-3 text-[11px] leading-relaxed text-[#4338CA] dark:border-indigo-800/50 dark:bg-[#4F46E5]/10 dark:text-indigo-200">
            <strong>Outage Protection:</strong> Temporary supplier API errors, empty payloads, or &gt;50% catalog drops automatically abort mass-hiding so active products are never mistakenly wiped out.
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="ssoma-label">Interval (min)</label>
              <input
                type="number"
                min="5"
                max="1440"
                value={intervalMin}
                onChange={(e) => setIntervalMin(e.target.value)}
                className="ssoma-input"
              />
            </div>
            <div>
              <label className="ssoma-label">Default Markup (%)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                max="500"
                value={markup}
                onChange={(e) => setMarkup(e.target.value)}
                className="ssoma-input"
              />
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => setAutoEnabled(e.target.checked)}
                className="rounded border-slate-300 text-[#4F46E5]"
              />
              Enable scheduled background stock &amp; catalog sync
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={pubNew}
                onChange={(e) => setPubNew(e.target.checked)}
                className="rounded border-slate-300 text-[#4F46E5]"
              />
              Auto-publish newly detected supplier products
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={fetchDetails}
                onChange={(e) => setFetchDetails(e.target.checked)}
                className="rounded border-slate-300 text-[#4F46E5]"
              />
              Fetch HTML details &amp; instructions during full sync
            </label>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="ssoma-btn-primary w-full !py-2 !text-xs"
          >
            {savingSettings ? 'Saving Schedule...' : 'Save Sync Schedule'}
          </button>
        </form>

        {/* Auto-Hidden Out-of-Stock Products Monitor */}
        <div className="ssoma-dash-card overflow-hidden lg:col-span-7">
          <div className="border-b border-[#E2E8F0] px-5 py-4 dark:border-[#273449]">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Auto-Hidden Out-of-Stock Products ({hiddenProducts.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Products hidden automatically when supplier stock hits 0 (`inStock=false` or `count=0`). Records remain preserved and auto-restore upon restock.
            </p>
          </div>
          {hiddenProducts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              All synced supplier products are currently in stock and visible.
            </div>
          ) : (
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[#E2E8F0] bg-[#F1F5F9] text-[10px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                  <tr>
                    <th className="px-4 py-2.5">Product</th>
                    <th className="px-4 py-2.5">Stock</th>
                    <th className="px-4 py-2.5">Preserved Settings</th>
                    <th className="px-4 py-2.5 text-right">Last Synced</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                  {hiddenProducts.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-[#0F172A] dark:text-slate-100">{p.name}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {p.providerName} · /{p.slug}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          0 · Hidden
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-[10px] text-slate-500 dark:text-slate-400">
                        {p.isActive ? 'Active' : 'Draft'} · Web:{' '}
                        {p.websiteVisible ? 'On' : 'Off'} · Bot: {p.telegramVisible ? 'On' : 'Off'}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[10px] text-slate-500 dark:text-slate-400">
                        {formatDateTime(p.lastSyncedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Sync Run Log Summary */}
      <div className="ssoma-dash-card overflow-x-auto">
        <div className="border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Recent Stock &amp; Catalog Synchronization Runs
          </h3>
        </div>
        {logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No synchronization runs recorded yet.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
              <tr>
                <th className="px-5 py-3">Run ID &amp; Time</th>
                <th className="px-4 py-3">Trigger / Status</th>
                <th className="px-4 py-3">Fetched</th>
                <th className="px-4 py-3">Created / Updated / Hidden / Restored</th>
                <th className="px-5 py-3 text-right">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
              {logs.map((log) => (
                <tr key={log._id || log.syncId}>
                  <td className="px-5 py-3">
                    <p className="font-mono text-[11px] font-semibold text-[#0F172A] dark:text-slate-100">
                      {log.syncId}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      {formatDateTime(log.startedAt)}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="mr-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {log.status}
                    </span>
                    <span className="text-[10px] text-slate-500">{log.trigger}</span>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                    {log.productsFetched} items
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">+{log.createdCount}</span> ·{' '}
                    <span className="text-indigo-600 dark:text-indigo-400">{log.updatedCount} upd</span> ·{' '}
                    <span className="text-amber-600 dark:text-amber-400">{log.deactivatedCount} hid</span> ·{' '}
                    <span className="text-sky-600 dark:text-sky-400">{log.reactivatedCount} rest</span>
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums text-slate-500">
                    {log.durationMs ? `${(log.durationMs / 1000).toFixed(1)}s` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function AdminSupplierWalletsSection({
  data,
  testingId,
  onRefreshWallet,
  onNavigateSuppliers,
  onNavigateHome,
}: {
  data: AdminSupplierWalletsData | null;
  testingId: string | null;
  onRefreshWallet: (supplier: AdminSupplierItem) => Promise<void>;
  onNavigateSuppliers: () => void;
  onNavigateHome: () => void;
}) {
  const suppliers = data?.suppliers ?? [];
  const charges = data?.recentCharges ?? [];
  const summary = data?.summary;

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Supplier Wallets' },
        ]}
        title="Supplier Wallets & Reserves"
        subtitle="Monitor real-time wholesale balances used for automated order fulfillment and purchase protection checks."
        actions={
          <button
            type="button"
            onClick={onNavigateSuppliers}
            className="ssoma-btn-outline !py-2 !text-xs"
          >
            Manage Suppliers
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PulseStatCard
          label="Total API Balance"
          value={formatUsd(summary?.totalBalanceMinor ?? 0, 'USD')}
          sublabel="Available wholesale purchasing power"
          accent="purple"
          icon={Wallet}
        />
        <PulseStatCard
          label="Total Supplier Spend"
          value={formatUsd(summary?.totalSpendMinor ?? 0, 'USD')}
          sublabel={`${summary?.chargeCount ?? 0} confirmed fulfillments`}
          accent="sky"
          icon={Activity}
        />
        <PulseStatCard
          label="Low Balance Alerts"
          value={summary?.lowBalanceCount ?? 0}
          sublabel="Suppliers below $25.00 reserve"
          accent={summary && summary.lowBalanceCount > 0 ? 'amber' : 'emerald'}
          icon={AlertTriangle}
        />
        <PulseStatCard
          label="Pre-Order Protection"
          value="Enforced"
          sublabel="Blocks orders on insufficient funds"
          accent="emerald"
          icon={ShieldCheck}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {suppliers.map((s) => {
          const isLow = s.isEnabled && s.hasCredentials && s.cachedBalance < 2500;
          return (
            <div key={s.id} className="ssoma-dash-card flex items-center justify-between gap-4 p-5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-bold text-[#0F172A] dark:text-white">
                    {s.name}
                  </p>
                  {isLow && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                      Low Balance
                    </span>
                  )}
                </div>
                <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#4F46E5] dark:text-[#818CF8]">
                  {formatUsd(s.cachedBalance, s.cachedCurrency)}
                </p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Last checked: {formatDateTime(s.cachedBalanceAt)} · Status: {s.status}
                </p>
              </div>
              <button
                type="button"
                disabled={testingId === s.id || !s.isEnabled}
                onClick={() => void onRefreshWallet(s)}
                className="ssoma-btn-outline shrink-0 !py-2 !text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${testingId === s.id ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          );
        })}
      </div>

      <div className="ssoma-dash-card overflow-x-auto">
        <div className="border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#273449]">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Recent Supplier Fulfillment Charges
          </h3>
        </div>
        {charges.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No supplier wallet charges recorded yet.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
              <tr>
                <th className="px-5 py-3">Order Code</th>
                <th className="px-4 py-3">Supplier Ref</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Note</th>
                <th className="px-5 py-3 text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
              {charges.map((ch) => (
                <tr key={ch._id}>
                  <td className="px-5 py-3 font-mono font-semibold text-[#0F172A] dark:text-slate-100">
                    {ch.orderCode}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400">
                    {ch.reference || '—'}
                  </td>
                  <td className="px-4 py-3 font-bold tabular-nums text-[#0F172A] dark:text-white">
                    {formatUsd(ch.amount, ch.currency)}
                  </td>
                  <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{ch.note || '—'}</td>
                  <td className="px-5 py-3 text-right text-slate-500 dark:text-slate-400">
                    {formatDateTime(ch.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function AdminSupplierApiLogsSection({
  logs,
  suppliers,
  supplierFilter,
  statusFilter,
  search,
  loading,
  onSupplierFilterChange,
  onStatusFilterChange,
  onSearchChange,
  onRefresh,
  onNavigateHome,
}: {
  logs: AdminSupplierApiLogItem[];
  suppliers: AdminSupplierItem[];
  supplierFilter: string;
  statusFilter: string;
  search: string;
  loading: boolean;
  onSupplierFilterChange: (v: string) => void;
  onStatusFilterChange: (v: string) => void;
  onSearchChange: (v: string) => void;
  onRefresh: () => void;
  onNavigateHome: () => void;
}) {
  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'API Logs' },
        ]}
        title="Supplier API Logs"
        subtitle="Real-time request telemetry across external supplier API calls. Secrets and customer delivery payloads are never logged."
        actions={
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="ssoma-btn-outline !py-2 !text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Logs
          </button>
        }
      />

      <FilterToolbar
        searchValue={search}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search endpoint, action, requestId, error..."
        selects={[
          {
            id: 'api-log-supplier',
            label: 'Supplier',
            value: supplierFilter,
            onChange: onSupplierFilterChange,
            options: [
              { value: '', label: 'All suppliers' },
              ...suppliers.map((s) => ({ value: s.code, label: s.name })),
            ],
          },
          {
            id: 'api-log-status',
            label: 'Outcome',
            value: statusFilter,
            onChange: onStatusFilterChange,
            options: [
              { value: '', label: 'All requests' },
              { value: 'true', label: 'Successful' },
              { value: 'false', label: 'Failed / Errors' },
            ],
          },
        ]}
        resultSummary={`${logs.length} log entries`}
      />

      {logs.length === 0 ? (
        <EmptyStateCard
          icon={Terminal}
          title="No supplier API logs matching filter"
          description="Supplier API calls (health checks, catalog syncs, balance checks, and fulfillment orders) will appear here automatically."
        />
      ) : (
        <div className="ssoma-dash-card overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] font-semibold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
              <tr>
                <th className="px-5 py-3">Time</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Method &amp; Endpoint</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Latency</th>
                <th className="px-5 py-3">Request ID / Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
              {logs.map((row) => (
                <tr key={row._id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3 whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDateTime(row.createdAt)}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-[#0F172A] dark:text-slate-100">
                    {row.supplierName || row.supplierCode}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {row.method}
                    </span>
                    <span className="text-slate-700 dark:text-slate-300">{row.endpoint}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        row.success
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
                      }`}
                    >
                      {row.statusCode || 'ERR'} {row.success ? 'OK' : 'FAIL'}
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                    {row.durationMs}ms
                  </td>
                  <td className="px-5 py-3 text-[11px]">
                    {row.errorMessage ? (
                      <span className="text-red-600 dark:text-red-400">{row.errorMessage}</span>
                    ) : row.requestId ? (
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {row.requestId}
                      </span>
                    ) : (
                      <span className="text-slate-400">{row.action}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
