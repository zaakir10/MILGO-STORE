'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Info,
  Lock,
  Plus,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ActionModal,
  PageHeader,
  UnderlineTabs,
} from '@/components/dashboard/DashboardPrimitives';
import { BotLivePhonePreview, type PreviewMode } from './BotLivePhonePreview';
import {
  BUTTON_ACTION_OPTIONS,
  type AvailableCatalogPreviewData,
  type BotButtonActionType,
  type BotConfigPayload,
  type BotLocale,
  type BotMenuButtonConfig,
} from './botTypes';

type DesignTabId =
  | 'menu_layout'
  | 'button_styles'
  | 'product_browsing'
  | 'welcome_message'
  | 'bot_commands';

interface BotDesignStudioSectionProps {
  savedConfig: BotConfigPayload;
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
  saving: boolean;
  onApplyChanges: (draft: BotConfigPayload) => Promise<void>;
  onNavigateHome: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const EMOJI_PRESETS = ['🛍️', '🗂️', '🔎', '📦', '👤', '💳', '🛟', '🛡️', '🌐', '⭐', '⚡', '🎁'];

function cloneConfig(c: BotConfigPayload): BotConfigPayload {
  return JSON.parse(JSON.stringify(c)) as BotConfigPayload;
}

function normalizeClientRows(buttons: BotMenuButtonConfig[]): BotMenuButtonConfig[] {
  const sorted = [...buttons].sort((a, b) => (a.row !== b.row ? a.row - b.row : a.order - b.order));
  const rowMap = new Map<number, number>();
  const rowOrder = new Map<number, number>();
  let nextRow = 0;

  return sorted.map((b) => {
    if (!rowMap.has(b.row)) rowMap.set(b.row, nextRow++);
    const r = rowMap.get(b.row)!;
    const ord = rowOrder.get(r) ?? 0;
    rowOrder.set(r, ord + 1);
    return { ...b, row: r, order: ord };
  });
}

function stableDesignFingerprint(c: BotConfigPayload): string {
  return JSON.stringify({
    menuLayout: c.menuLayout,
    productBrowsing: c.productBrowsing,
    welcomeMessage: c.welcomeMessage,
    botCommands: c.botCommands,
  });
}

export function BotDesignStudioSection({
  savedConfig,
  categories,
  productsSample = [],
  catalogPreview = null,
  saving,
  onApplyChanges,
  onNavigateHome,
  onDirtyChange,
}: BotDesignStudioSectionProps) {
  const [activeTab, setActiveTab] = useState<DesignTabId>('menu_layout');
  const [draft, setDraft] = useState<BotConfigPayload>(() => cloneConfig(savedConfig));
  const [previewLang, setPreviewLang] = useState<BotLocale>(
    savedConfig.welcomeMessage.defaultLanguage || 'en',
  );
  const [previewMode, setPreviewMode] = useState<PreviewMode>('main_menu');
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  // Menu layout editor state
  const [editingBtnId, setEditingBtnId] = useState<string | null>(null);
  const [draggedBtnId, setDraggedBtnId] = useState<string | null>(null);
  const [draggedCatSlug, setDraggedCatSlug] = useState<string | null>(null);

  // Button styles filter state
  const [styleSearch, setStyleSearch] = useState('');
  const [styleSectionFilter, setStyleSectionFilter] = useState<'all' | 'main_menu' | 'quick_actions'>(
    'all',
  );

  // Welcome message editor state
  const [welcomeLangTab, setWelcomeLangTab] = useState<BotLocale>('en');
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  // Sync draft cleanly when savedConfig version advances from server
  useEffect(() => {
    setDraft(cloneConfig(savedConfig));
  }, [savedConfig]);

  const isDirty = useMemo(
    () => stableDesignFingerprint(draft) !== stableDesignFingerprint(savedConfig),
    [draft, savedConfig],
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Warn browser tab close / reload when unsaved edits exist
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  // Follow edited tab in Live Preview automatically
  useEffect(() => {
    if (activeTab === 'product_browsing') setPreviewMode('product_browsing');
    else if (activeTab === 'bot_commands') setPreviewMode('commands');
    else setPreviewMode('main_menu');
  }, [activeTab]);

  // Group buttons into rows 0..N
  const rowsList = useMemo(() => {
    const map = new Map<number, BotMenuButtonConfig[]>();
    for (const btn of draft.menuLayout.buttons) {
      const list = map.get(btn.row) ?? [];
      list.push(btn);
      map.set(btn.row, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([rowIdx, list]) => ({
        rowIdx,
        buttons: list.sort((a, b) => a.order - b.order),
      }));
  }, [draft.menuLayout.buttons]);

  const editingButton = useMemo(
    () => draft.menuLayout.buttons.find((b) => b.id === editingBtnId) ?? null,
    [draft.menuLayout.buttons, editingBtnId],
  );

  const orderedCategorySlugs = useMemo(() => {
    const existingSlugs = categories.map((c) => c.slug);
    const preferred = draft.productBrowsing.categoryOrder.filter((s) => existingSlugs.includes(s));
    const missing = existingSlugs.filter((s) => !preferred.includes(s));
    return [...preferred, ...missing];
  }, [categories, draft.productBrowsing.categoryOrder]);

  function updateButtonById(id: string, patch: Partial<BotMenuButtonConfig>) {
    setDraft((prev) => ({
      ...prev,
      menuLayout: {
        ...prev.menuLayout,
        buttons: prev.menuLayout.buttons.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      },
    }));
  }

  function handleMoveButtonToRow(sourceId: string, targetRow: number, insertOrder?: number) {
    setDraft((prev) => {
      const moving = prev.menuLayout.buttons.find((b) => b.id === sourceId);
      if (!moving) return prev;
      const targetRowButtons = prev.menuLayout.buttons.filter(
        (b) => b.row === targetRow && b.id !== sourceId,
      );
      if (targetRowButtons.length >= 3) {
        // Keep clean max 3 buttons per row in Telegram UX
        return prev;
      }
      const next = prev.menuLayout.buttons.map((b) =>
        b.id === sourceId ? { ...b, row: targetRow, order: insertOrder ?? targetRowButtons.length } : b,
      );
      return {
        ...prev,
        menuLayout: {
          ...prev.menuLayout,
          buttons: normalizeClientRows(next),
        },
      };
    });
  }

  function handleSplitToNewRow(id: string) {
    setDraft((prev) => {
      const maxRow = prev.menuLayout.buttons.reduce((m, b) => Math.max(m, b.row), -1);
      const next = prev.menuLayout.buttons.map((b) =>
        b.id === id ? { ...b, row: maxRow + 1, order: 0 } : b,
      );
      return {
        ...prev,
        menuLayout: {
          ...prev.menuLayout,
          buttons: normalizeClientRows(next),
        },
      };
    });
  }

  function handleMoveRow(rowIdx: number, direction: -1 | 1) {
    const targetRow = rowIdx + direction;
    if (targetRow < 0 || targetRow >= rowsList.length) return;
    setDraft((prev) => {
      const swapped = prev.menuLayout.buttons.map((b) => {
        if (b.row === rowIdx) return { ...b, row: targetRow };
        if (b.row === targetRow) return { ...b, row: rowIdx };
        return b;
      });
      return {
        ...prev,
        menuLayout: { ...prev.menuLayout, buttons: normalizeClientRows(swapped) },
      };
    });
  }

  function handleAddButton() {
    const newId = `btn_custom_${Date.now().toString(36)}`;
    const maxRow = draft.menuLayout.buttons.reduce((m, b) => Math.max(m, b.row), -1);
    const nextBtn: BotMenuButtonConfig = {
      id: newId,
      label: 'New Action',
      labelSo: '',
      labelAr: '',
      emoji: '✨',
      actionType: 'PRODUCTS',
      actionValue: '',
      row: maxRow + 1,
      order: 0,
      visible: true,
      section: 'main_menu',
    };
    setDraft((prev) => ({
      ...prev,
      menuLayout: {
        ...prev.menuLayout,
        buttons: normalizeClientRows([...prev.menuLayout.buttons, nextBtn]),
      },
    }));
    setEditingBtnId(newId);
  }

  function handleDeleteButton(id: string) {
    if (draft.menuLayout.buttons.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      menuLayout: {
        ...prev.menuLayout,
        buttons: normalizeClientRows(prev.menuLayout.buttons.filter((b) => b.id !== id)),
      },
    }));
    if (editingBtnId === id) setEditingBtnId(null);
  }

  function handleApplyCleanStoreMenuPreset() {
    const cleanButtons: BotMenuButtonConfig[] = [
      {
        id: 'btn_products',
        label: 'Products',
        labelSo: 'Alaabta',
        labelAr: 'المنتجات',
        emoji: '🛍',
        actionType: 'PRODUCTS',
        row: 0,
        order: 0,
        visible: true,
        section: 'main_menu',
      },
      {
        id: 'btn_orders',
        label: 'My Orders',
        labelSo: 'Dalabyadayda',
        labelAr: 'طلباتي',
        emoji: '📦',
        actionType: 'ORDERS',
        row: 0,
        order: 1,
        visible: true,
        section: 'main_menu',
      },
      {
        id: 'btn_account',
        label: 'My Account',
        labelSo: 'Akoonkayga',
        labelAr: 'حسابي',
        emoji: '👤',
        actionType: 'ACCOUNT',
        row: 1,
        order: 0,
        visible: true,
        section: 'main_menu',
      },
      {
        id: 'btn_support',
        label: 'Support',
        labelSo: 'Caawimo',
        labelAr: 'الدعم',
        emoji: '💬',
        actionType: 'HELP',
        row: 1,
        order: 1,
        visible: true,
        section: 'main_menu',
      },
    ];
    setDraft((prev) => ({
      ...prev,
      menuLayout: {
        ...prev.menuLayout,
        buttons: cleanButtons,
      },
    }));
    setEditingBtnId(null);
  }

  function handleMoveCategory(slug: string, direction: -1 | 1) {
    const idx = orderedCategorySlugs.indexOf(slug);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= orderedCategorySlugs.length) return;
    const copy = [...orderedCategorySlugs];
    const [removed] = copy.splice(idx, 1);
    copy.splice(swapIdx, 0, removed!);
    setDraft((prev) => ({
      ...prev,
      productBrowsing: { ...prev.productBrowsing, categoryOrder: copy },
    }));
  }

  function handleDropCategory(targetSlug: string) {
    if (!draggedCatSlug || draggedCatSlug === targetSlug) return;
    const copy = [...orderedCategorySlugs];
    const fromIdx = copy.indexOf(draggedCatSlug);
    const toIdx = copy.indexOf(targetSlug);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved!);
    setDraggedCatSlug(null);
    setDraft((prev) => ({
      ...prev,
      productBrowsing: { ...prev.productBrowsing, categoryOrder: copy },
    }));
  }

  function handleMoveCommand(idx: number, direction: -1 | 1) {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= draft.botCommands.length) return;
    setDraft((prev) => {
      const copy = [...prev.botCommands];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved!);
      return { ...prev, botCommands: copy };
    });
  }

  function handleInsertVariable(token: string) {
    setDraft((prev) => ({
      ...prev,
      welcomeMessage: {
        ...prev.welcomeMessage,
        messages: {
          ...prev.welcomeMessage.messages,
          [welcomeLangTab]: `${prev.welcomeMessage.messages[welcomeLangTab] || ''}${token}`,
        },
      },
    }));
  }

  const filteredStyleButtons = useMemo(() => {
    const q = styleSearch.trim().toLowerCase();
    return draft.menuLayout.buttons.filter((b) => {
      if (styleSectionFilter !== 'all' && b.section !== styleSectionFilter) return false;
      if (!q) return true;
      return (
        b.label.toLowerCase().includes(q) ||
        b.actionType.toLowerCase().includes(q) ||
        (b.labelSo ?? '').toLowerCase().includes(q)
      );
    });
  }, [draft.menuLayout.buttons, styleSearch, styleSectionFilter]);

  return (
    <div>
      <PageHeader
        breadcrumbs={[
          { label: 'Dashboard', onClick: onNavigateHome },
          { label: 'Bot Design' },
        ]}
        title="Bot Design"
        subtitle="Customize menu keyboards, product browsing, multi-language welcome messages, and Telegram slash commands."
        badge={{
          label: isDirty
            ? 'Unsaved changes'
            : `Up to date • v${savedConfig.configVersion}`,
          tone: isDirty ? 'amber' : 'green',
        }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMobilePreviewOpen((o) => !o)}
              className="ssoma-btn-outline !py-2 !text-xs xl:hidden"
            >
              <Smartphone className="h-3.5 w-3.5" />
              {mobilePreviewOpen ? 'Hide Preview' : 'Live Preview'}
            </button>
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => setDiscardConfirmOpen(true)}
              className="ssoma-btn-outline !py-2 !text-xs disabled:opacity-45"
            >
              Discard changes
            </button>
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => void onApplyChanges(draft)}
              className="ssoma-btn-primary !py-2 !text-xs disabled:opacity-45"
            >
              {saving ? 'Applying...' : 'Apply changes'}
            </button>
          </div>
        }
      />

      <UnderlineTabs
        tabs={[
          { id: 'menu_layout', label: 'Menu layout' },
          { id: 'button_styles', label: 'Button styles' },
          { id: 'product_browsing', label: 'Product browsing' },
          { id: 'welcome_message', label: 'Welcome message' },
          { id: 'bot_commands', label: 'Bot commands' },
        ]}
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as DesignTabId)}
      />

      {/* Mobile Drawer Preview */}
      {mobilePreviewOpen && (
        <div className="mb-6 xl:hidden">
          <BotLivePhonePreview
            config={draft}
            categories={categories}
            productsSample={productsSample}
            catalogPreview={catalogPreview}
            previewMode={previewMode}
            onChangePreviewMode={setPreviewMode}
            previewLang={previewLang}
            onChangePreviewLang={setPreviewLang}
            isDirty={isDirty}
          />
        </div>
      )}

      {/* Main Split Studio Grid: Active Editor + Persistent Sticky Phone Preview */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_350px]">
        {/* Left Editor Canvas */}
        <div className="min-w-0 space-y-5">
          {/* TAB 1: MENU LAYOUT */}
          {activeTab === 'menu_layout' && (
            <div className="ssoma-card space-y-5 p-6">
              <div className="flex flex-col gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#273449] sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                    Arrange your menu
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Drag buttons between rows or reorder rows. Your phone preview updates instantly.
                  </p>
                </div>

                {/* Inline vs Reply Keyboard Segmented Control */}
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/80">
                  {(['INLINE', 'REPLY'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          menuLayout: { ...prev.menuLayout, keyboardType: mode },
                        }))
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        draft.menuLayout.keyboardType === mode
                          ? 'bg-white text-[#4F46E5] shadow-xs dark:bg-[#111827] dark:text-[#818CF8]'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {mode === 'INLINE' ? 'Inline' : 'Reply keyboard'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row Container */}
              <div className="space-y-3">
                {rowsList.map((rowObj, idx) => (
                  <div
                    key={rowObj.rowIdx}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (draggedBtnId) {
                        handleMoveButtonToRow(draggedBtnId, rowObj.rowIdx);
                        setDraggedBtnId(null);
                      }
                    }}
                    className="flex flex-col gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9]/70 p-3 dark:border-[#273449] dark:bg-[#0B1120] sm:flex-row sm:items-center"
                  >
                    {/* Row number + Up/Down row controls */}
                    <div className="flex items-center gap-1.5 sm:w-14 sm:shrink-0">
                      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-white text-[11px] font-bold text-slate-500 shadow-xs dark:bg-slate-800 dark:text-slate-300">
                        {idx + 1}
                      </span>
                      <div className="flex flex-row sm:flex-col">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveRow(rowObj.rowIdx, -1)}
                          aria-label={`Move row ${idx + 1} up`}
                          className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === rowsList.length - 1}
                          onClick={() => handleMoveRow(rowObj.rowIdx, 1)}
                          aria-label={`Move row ${idx + 1} down`}
                          className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Buttons inside this row */}
                    <div
                      className="grid flex-1 gap-2"
                      style={{
                        gridTemplateColumns: `repeat(${rowObj.buttons.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {rowObj.buttons.map((btn) => {
                        const selected = editingBtnId === btn.id;
                        return (
                          <div
                            key={btn.id}
                            draggable
                            onDragStart={() => setDraggedBtnId(btn.id)}
                            onDragEnd={() => setDraggedBtnId(null)}
                            onClick={() => setEditingBtnId(selected ? null : btn.id)}
                            className={`group flex cursor-grab items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2.5 text-left transition-all active:cursor-grabbing dark:bg-[#111827] ${
                              selected
                                ? 'border-[#4F46E5] ring-2 ring-[#4F46E5]/15 dark:border-[#818CF8]'
                                : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
                            } ${!btn.visible ? 'opacity-50' : ''}`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <GripVertical className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                              <span className="truncate text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                                {btn.emoji ? `${btn.emoji} ` : ''}
                                {btn.label}
                              </span>
                            </div>
                            <span className="hidden shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400 sm:inline">
                              {btn.actionType === 'CUSTOM_URL' ? 'URL' : btn.actionType}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddButton}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Menu Button
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyCleanStoreMenuPreset}
                      className="ssoma-btn-outline !py-2 !text-xs"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" /> Use Clean 4-Button Store Menu
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500">
                    Tip: Click any button to edit its action, emoji, row grouping, or remove it.
                  </p>
                </div>
              </div>

              {/* Selected Button Inspector Panel */}
              {editingButton && (
                <div className="rounded-2xl border border-[#4F46E5]/25 bg-[#EEF2FF]/70 p-4 dark:border-[#818CF8]/30 dark:bg-[#4F46E5]/10">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4338CA] dark:text-[#818CF8]">
                      Configure Button — {editingButton.label}
                    </h3>
                    <div className="flex items-center gap-2">
                      {rowsList.some((r) => r.rowIdx === editingButton.row && r.buttons.length > 1) && (
                        <button
                          type="button"
                          onClick={() => handleSplitToNewRow(editingButton.id)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Move to own row
                        </button>
                      )}
                      {draft.menuLayout.buttons.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteButton(editingButton.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-100 dark:bg-red-950/60 dark:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Label (English)
                      </label>
                      <input
                        value={editingButton.label}
                        maxLength={64}
                        onChange={(e) => updateButtonById(editingButton.id, { label: e.target.value })}
                        className="ssoma-input h-9 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        SSoma Action
                      </label>
                      <select
                        value={editingButton.actionType}
                        onChange={(e) =>
                          updateButtonById(editingButton.id, {
                            actionType: e.target.value as BotButtonActionType,
                          })
                        }
                        className="ssoma-input h-9 text-xs"
                      >
                        {BUTTON_ACTION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Row Assignment
                      </label>
                      <select
                        value={editingButton.row}
                        onChange={(e) =>
                          handleMoveButtonToRow(editingButton.id, Number(e.target.value))
                        }
                        className="ssoma-input h-9 text-xs"
                      >
                        {rowsList.map((r, i) => (
                          <option
                            key={r.rowIdx}
                            value={r.rowIdx}
                            disabled={r.rowIdx !== editingButton.row && r.buttons.length >= 3}
                          >
                            Row {i + 1} ({r.buttons.length}/3 buttons)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Emoji Icon
                      </label>
                      <input
                        value={editingButton.emoji ?? ''}
                        maxLength={12}
                        placeholder="e.g. 🛍️"
                        onChange={(e) => updateButtonById(editingButton.id, { emoji: e.target.value })}
                        className="ssoma-input h-9 text-xs"
                      />
                    </div>
                  </div>

                  {editingButton.actionType === 'CUSTOM_URL' && (
                    <div className="mt-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Destination URL (HTTPS required)
                      </label>
                      <input
                        type="url"
                        placeholder="https://ssoma.store/products"
                        value={editingButton.actionValue ?? ''}
                        onChange={(e) =>
                          updateButtonById(editingButton.id, { actionValue: e.target.value })
                        }
                        className="ssoma-input h-9 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: BUTTON STYLES */}
          {activeTab === 'button_styles' && (
            <div className="ssoma-card space-y-4 p-6">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  Style your buttons
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Customize button text across languages, choose Unicode emojis, and control visibility.
                </p>
              </div>

              {/* Honest Telegram Bot API Note */}
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#818CF8]" />
                <span>
                  Telegram Bot API renders buttons using the customer&apos;s Telegram client theme
                  and does not support custom CSS background colors. Use clear labels and Unicode
                  emojis to give every menu action visual distinction.
                </span>
              </div>

              {/* Search & Filter Toolbar */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={styleSearch}
                    onChange={(e) => setStyleSearch(e.target.value)}
                    placeholder="Search buttons..."
                    className="ssoma-input h-9 pl-9 text-xs"
                  />
                </div>
                <select
                  value={styleSectionFilter}
                  onChange={(e) =>
                    setStyleSectionFilter(e.target.value as 'all' | 'main_menu' | 'quick_actions')
                  }
                  className="ssoma-input h-9 w-full text-xs sm:w-44"
                >
                  <option value="all">All sections</option>
                  <option value="main_menu">Main menu</option>
                  <option value="quick_actions">Quick actions</option>
                </select>
              </div>

              {/* Responsive Table */}
              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] dark:border-[#273449]">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F1F5F9] text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#94A3B8]">
                    <tr>
                      <th className="px-4 py-3">Button (EN)</th>
                      <th className="px-4 py-3">Somali (SO)</th>
                      <th className="px-4 py-3">Emoji</th>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-4 py-3 text-right">Visible</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#273449]">
                    {filteredStyleButtons.map((btn) => (
                      <tr key={btn.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5">
                          <input
                            value={btn.label}
                            maxLength={64}
                            onChange={(e) => updateButtonById(btn.id, { label: e.target.value })}
                            className="ssoma-input h-8 max-w-[170px] text-xs"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            value={btn.labelSo ?? ''}
                            maxLength={64}
                            placeholder="Optional Somali label"
                            onChange={(e) => updateButtonById(btn.id, { labelSo: e.target.value })}
                            className="ssoma-input h-8 max-w-[160px] text-xs"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              value={btn.emoji ?? ''}
                              maxLength={12}
                              onChange={(e) => updateButtonById(btn.id, { emoji: e.target.value })}
                              className="ssoma-input h-8 w-14 text-center text-sm"
                            />
                            <select
                              aria-label={`Quick emoji for ${btn.label}`}
                              value=""
                              onChange={(e) => {
                                if (e.target.value) {
                                  updateButtonById(btn.id, { emoji: e.target.value });
                                }
                              }}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                            >
                              <option value="">Pick</option>
                              {EMOJI_PRESETS.map((em) => (
                                <option key={em} value={em}>
                                  {em}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="rounded-full bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-medium text-[#4338CA] dark:bg-[#4F46E5]/15 dark:text-[#818CF8]">
                            {btn.actionType}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={btn.visible}
                            onClick={() => updateButtonById(btn.id, { visible: !btn.visible })}
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                              btn.visible ? 'bg-[#4F46E5]' : 'bg-slate-300 dark:bg-slate-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                btn.visible ? 'translate-x-4.5' : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: PRODUCT BROWSING */}
          {activeTab === 'product_browsing' && (
            <div className="ssoma-card space-y-6 p-6">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  Shape the browsing experience
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Choose how customers explore real published SSoma products and categories inside
                  Telegram.
                </p>
              </div>

              {/* Browse Method Segmented Toggle */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Browse method
                </label>
                <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/80">
                  {(
                    [
                      { id: 'CATEGORIES_FIRST', label: 'Categories first' },
                      { id: 'ALL_PRODUCTS', label: 'All products' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          productBrowsing: { ...prev.productBrowsing, browseMethod: opt.id },
                        }))
                      }
                      className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                        draft.productBrowsing.browseMethod === opt.id
                          ? 'bg-[#EEF2FF] text-[#4338CA] shadow-xs dark:bg-[#4F46E5]/20 dark:text-[#818CF8]'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Grid Settings */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Categories per row
                  </label>
                  <select
                    value={draft.productBrowsing.categoriesPerRow}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        productBrowsing: {
                          ...prev.productBrowsing,
                          categoriesPerRow: Number(e.target.value),
                        },
                      }))
                    }
                    className="ssoma-input h-9 text-xs"
                  >
                    <option value={1}>1 per row</option>
                    <option value={2}>2 per row</option>
                    <option value={3}>3 per row</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Products per page
                  </label>
                  <select
                    value={draft.productBrowsing.productsPerPage}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        productBrowsing: {
                          ...prev.productBrowsing,
                          productsPerPage: Number(e.target.value),
                        },
                      }))
                    }
                    className="ssoma-input h-9 text-xs"
                  >
                    <option value={4}>4 products</option>
                    <option value={6}>6 products</option>
                    <option value={8}>8 products</option>
                    <option value={10}>10 products</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Purchase button prefix
                  </label>
                  <input
                    value={draft.productBrowsing.purchaseButtonLabel}
                    maxLength={48}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        productBrowsing: {
                          ...prev.productBrowsing,
                          purchaseButtonLabel: e.target.value,
                        },
                      }))
                    }
                    className="ssoma-input h-9 text-xs"
                  />
                </div>
              </div>

              {/* Product Card Info Toggles */}
              <div className="flex flex-wrap gap-5 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9]/70 px-4 py-3 dark:border-[#273449] dark:bg-[#0B1120]">
                {(
                  [
                    { key: 'showDescription', label: 'Show product descriptions' },
                    { key: 'showStockStatus', label: 'Show live stock status' },
                    { key: 'showDeliveryType', label: 'Show delivery method' },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(draft.productBrowsing[item.key])}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          productBrowsing: {
                            ...prev.productBrowsing,
                            [item.key]: e.target.checked,
                          },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                    />
                    {item.label}
                  </label>
                ))}
              </div>

              {/* Category Order List */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Category order (real SSoma categories)
                </label>
                {orderedCategorySlugs.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-700">
                    No active categories exist yet. Create categories under Catalog &rarr; Categories.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {orderedCategorySlugs.map((slug, idx) => {
                      const cat = categories.find((c) => c.slug === slug);
                      if (!cat) return null;
                      return (
                        <div
                          key={slug}
                          draggable
                          onDragStart={() => setDraggedCatSlug(slug)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropCategory(slug)}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 dark:border-[#273449] dark:bg-[#111827]"
                        >
                          <div className="flex items-center gap-2.5">
                            <GripVertical className="h-4 w-4 cursor-grab text-slate-300 dark:text-slate-600" />
                            <span className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                              {cat.icon ? `${cat.icon} ` : ''}
                              {cat.name}
                            </span>
                            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                              {cat.slug}
                            </code>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveCategory(slug, -1)}
                              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === orderedCategorySlugs.length - 1}
                              onClick={() => handleMoveCategory(slug, 1)}
                              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: WELCOME MESSAGE */}
          {activeTab === 'welcome_message' && (
            <div className="ssoma-card space-y-5 p-6">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  Welcome message &amp; formatting
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Craft personalized onboarding greetings for every supported language.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Telegram Parse Mode
                  </label>
                  <select
                    value={draft.welcomeMessage.parseMode}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        welcomeMessage: {
                          ...prev.welcomeMessage,
                          parseMode: e.target.value as 'HTML' | 'Markdown',
                        },
                      }))
                    }
                    className="ssoma-input h-9 text-xs"
                  >
                    <option value="HTML">HTML (&lt;b&gt;, &lt;i&gt;, &lt;code&gt;)</option>
                    <option value="Markdown">Markdown (**bold**, _italic_)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Default Customer Language
                  </label>
                  <select
                    value={draft.welcomeMessage.defaultLanguage}
                    onChange={(e) => {
                      const nextLang = e.target.value as BotLocale;
                      setDraft((prev) => ({
                        ...prev,
                        welcomeMessage: {
                          ...prev.welcomeMessage,
                          defaultLanguage: nextLang,
                        },
                      }));
                    }}
                    className="ssoma-input h-9 text-xs"
                  >
                    <option value="en">English (en)</option>
                    <option value="so">Af-Soomaali (so)</option>
                    <option value="ar">Arabic (ar)</option>
                  </select>
                </div>
              </div>

              {/* Language selector tabs + sync preview */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3 dark:border-[#273449]">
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
                      onClick={() => {
                        setWelcomeLangTab(l.id);
                        setPreviewLang(l.id);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        welcomeLangTab === l.id
                          ? 'bg-[#4F46E5] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>

                {/* Variable helper chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">Insert variable:</span>
                  {['{first_name}', '{username}', '{store_name}', '{telegram_id}'].map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      onClick={() => handleInsertVariable(tok)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#4F46E5] hover:border-[#4F46E5] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#818CF8]"
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      {tok}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                rows={7}
                dir={welcomeLangTab === 'ar' ? 'rtl' : 'ltr'}
                value={draft.welcomeMessage.messages[welcomeLangTab] ?? ''}
                maxLength={3500}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    welcomeMessage: {
                      ...prev.welcomeMessage,
                      messages: {
                        ...prev.welcomeMessage.messages,
                        [welcomeLangTab]: e.target.value,
                      },
                    },
                  }))
                }
                placeholder="Write personalized Telegram welcome message..."
                className="ssoma-input font-mono text-xs leading-relaxed"
              />
            </div>
          )}

          {/* TAB 5: BOT COMMANDS */}
          {activeTab === 'bot_commands' && (
            <div className="ssoma-card space-y-5 p-6">
              <div>
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  Bot commands
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Choose which slash shortcuts appear in Telegram&apos;s command menu and reorder
                  them. Applying changes pushes directly to Telegram&apos;s{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800">
                    setMyCommands
                  </code>{' '}
                  API.
                </p>
              </div>

              <div className="space-y-2.5">
                {draft.botCommands.map((cmd, idx) => (
                  <div
                    key={cmd.command}
                    className={`flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center ${
                      cmd.enabled
                        ? 'border-[#E2E8F0] bg-white dark:border-[#273449] dark:bg-[#111827]'
                        : 'border-[#E2E8F0]/60 bg-[#F1F5F9]/70 opacity-65 dark:border-[#273449]/60 dark:bg-[#0B1120]/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveCommand(idx, -1)}
                        aria-label={`Move /${cmd.command} up`}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === draft.botCommands.length - 1}
                        onClick={() => handleMoveCommand(idx, 1)}
                        aria-label={`Move /${cmd.command} down`}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#4F46E5] dark:text-[#818CF8]">
                          /{cmd.command}
                        </span>
                        {cmd.locked && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                            <Lock className="h-2.5 w-2.5" /> Always available
                          </span>
                        )}
                      </div>
                      <input
                        value={cmd.description}
                        maxLength={256}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            botCommands: prev.botCommands.map((c) =>
                              c.command === cmd.command
                                ? { ...c, description: e.target.value }
                                : c,
                            ),
                          }))
                        }
                        className="ssoma-input h-8 text-xs"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-4 sm:shrink-0">
                      <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          disabled={cmd.locked}
                          checked={cmd.visibleInMenu}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              botCommands: prev.botCommands.map((c) =>
                                c.command === cmd.command
                                  ? { ...c, visibleInMenu: e.target.checked }
                                  : c,
                              ),
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-[#4F46E5]"
                        />
                        Menu
                      </label>
                      <input
                        type="checkbox"
                        aria-label={`Enable /${cmd.command}`}
                        disabled={cmd.locked}
                        checked={cmd.enabled}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            botCommands: prev.botCommands.map((c) =>
                              c.command === cmd.command
                                ? { ...c, enabled: e.target.checked }
                                : c,
                            ),
                          }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-[#4F46E5]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Sticky Phone Live Preview (Desktop xl+) */}
        <div className="hidden xl:sticky xl:top-20 xl:block">
          <BotLivePhonePreview
            config={draft}
            categories={categories}
            productsSample={productsSample}
            catalogPreview={catalogPreview}
            previewMode={previewMode}
            onChangePreviewMode={setPreviewMode}
            previewLang={previewLang}
            onChangePreviewLang={setPreviewLang}
            isDirty={isDirty}
          />
        </div>
      </div>

      {/* Confirm Discard Unsaved Changes Modal */}
      <ActionModal
        open={discardConfirmOpen}
        title="Discard unsaved Bot Design changes?"
        description="Your local menu, welcome message, browsing, and command edits will revert to the last applied SSoma bot configuration."
        confirmLabel="Discard Changes"
        tone="danger"
        onClose={() => setDiscardConfirmOpen(false)}
        onConfirm={() => {
          setDraft(cloneConfig(savedConfig));
          setEditingBtnId(null);
          setDiscardConfirmOpen(false);
        }}
      />
    </div>
  );
}
