'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Trash2, Link2, Trophy, ListOrdered, BarChart3 } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { CopyFallbackModal } from './CopyFallbackModal';
import { BottomSheet } from './BottomSheet';
import { SegmentedControl } from './SegmentedControl';
import { useApp } from './AppShell';
import { ErrorState } from './ErrorState';
import { defaultCustomRange } from './PeriodFilterBar';
import { apiGet, apiMutate } from '@/lib/apiClient';
import { useCopyText } from '@/lib/useCopyText';
import { useTimeout } from '@/lib/useTimeout';
import { formatDateTime, shareExpiryEndDay } from '@/lib/format';
import { currentShanghaiDate } from '@/lib/gameLogic';
import { haptic } from '@/lib/haptics';

const SCOPE_OPTIONS = [
  { key: 'board', label: '总榜', icon: Trophy },
  { key: 'games', label: '流水', icon: ListOrdered },
  { key: 'stats', label: '看板', icon: BarChart3 },
] as const;

const PERIOD_SEGMENT_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'year', label: '本年' },
  { value: 'custom', label: '自定义' },
] as const;

const EXPIRY_SEGMENT_OPTIONS = [
  { value: 'today', label: '今天' },
  { value: 'custom', label: '自定义' },
  { value: 'never', label: '永久' },
] as const;

// 自定义有效期上限（与服务端 MAX_SHARE_EXPIRY_DAYS 一致），用于日期控件 max
const MAX_EXPIRY_DAYS = 365;

interface ShareListItem {
  id: number;
  code: string;
  contentScope: string[];
  periodType: 'period' | 'range';
  period: string;
  rangeStart: string | null;
  rangeEnd: string | null;
  periodLabel: string;
  expiresAt: string | null;
  createdAt: string;
}

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
}

// 上海「今天」+ N 天的日历日（Date.UTC 自动进位）
function shanghaiDateAfterDays(days: number): string {
  const [year, month, day] = currentShanghaiDate().split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function shareUrl(code: string): string {
  return `${window.location.origin}/s/${code}`;
}

// 有效期按上海自然日计：剩余天数 = 末自然日 − 今天（日历日差，不看时分）
function expiryText(item: ShareListItem): string {
  if (!item.expiresAt) return '永久有效';
  if (new Date(item.expiresAt).getTime() <= Date.now()) return '已过期';
  const endDay = shareExpiryEndDay(item.expiresAt);
  const days = Math.round(
    (Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${currentShanghaiDate()}T00:00:00Z`)) /
      (24 * 60 * 60 * 1000),
  );
  if (days <= 0) return '今天到期';
  if (days === 1) return '明天到期';
  return `剩 ${days} 天有效`;
}

function scopeLabel(keys: string[]): string {
  return keys.map((k) => SCOPE_OPTIONS.find((o) => o.key === k)?.label || k).join(' · ');
}

export function ShareModal({ open, onClose }: ShareModalProps) {
  const { showToast } = useApp();

  // 创建表单：内容默认「总榜 + 流水」，时间段默认「自定义」
  const [scopes, setScopes] = useState<string[]>(['board', 'games']);
  const [periodKind, setPeriodKind] = useState<'all' | 'year' | 'custom'>('all');
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [expiryKind, setExpiryKind] = useState<'today' | 'custom' | 'never'>('today');
  const [expiryDate, setExpiryDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // 创建成功横幅
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copiedNew, setCopiedNew] = useState(false);

  // 已创建分享列表
  const [shares, setShares] = useState<ShareListItem[]>([]);
  const [sharesLoading, setSharesLoading] = useState(false);
  const [sharesError, setSharesError] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ShareListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { copy, fallback, clearFallback } = useCopyText();
  const scheduleCopiedNewClear = useTimeout();
  const scheduleCopiedIdClear = useTimeout();
  const prevOpenRef = useRef(false);

  // 打开弹窗时重置表单（预填当前周期）
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;

    setError('');
    setSaving(false);
    setCreatedUrl(null);
    setCopiedNew(false);
    setDirty(false);
    setConfirmDiscard(false);
    setScopes(['board', 'games']);

    // 时间段默认「自定义」：前天 ~ 上海今天
    setPeriodKind('custom');
    const defaultRange = defaultCustomRange();
    setRangeStart(defaultRange.from);
    setRangeEnd(defaultRange.to);
    setExpiryKind('today');
    setExpiryDate(shanghaiDateAfterDays(7));
  }, [open]);

  // 已创建分享列表：每次 open 变为 true 都重新拉取
  useEffect(() => {
    if (!open) return;
    let active = true;
    setSharesLoading(true);
    setSharesError('');
    apiGet<{ shares: ShareListItem[] }>('/api/shares', { force: true })
      .then((data) => {
        if (active) setShares(data.shares || []);
      })
      .catch((err) => {
        if (active) setSharesError(err instanceof Error ? err.message : '加载失败，请稍后重试');
      })
      .finally(() => {
        if (active) setSharesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  function toggleScope(key: string) {
    haptic('light');
    setDirty(true);
    setScopes((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  function requestClose() {
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function refreshShares() {
    const data = await apiGet<{ shares: ShareListItem[] }>('/api/shares', { force: true });
    setShares(data.shares || []);
  }

  async function handleCreate() {
    setError('');
    if (scopes.length === 0) {
      setError('请至少选择一个分享内容');
      return;
    }
    if (periodKind === 'custom') {
      if (!rangeStart || !rangeEnd) {
        setError('请选择自定义时间段的起止日期');
        return;
      }
      if (rangeEnd < rangeStart) {
        setError('结束日期不能早于开始日期');
        return;
      }
    }
    if (expiryKind === 'custom' && !expiryDate) {
      setError('请选择有效期日期');
      return;
    }
    if (expiryKind === 'custom' && expiryDate < currentShanghaiDate()) {
      setError('有效期不能早于今天');
      return;
    }

    const expiresOn =
      expiryKind === 'today' ? currentShanghaiDate() : expiryKind === 'custom' ? expiryDate : null;

    setSaving(true);
    try {
      const created =
        periodKind === 'custom'
          ? await apiMutate<{ code: string }>('/api/shares', 'POST', {
              contentScope: scopes,
              periodType: 'range',
              rangeStart,
              rangeEnd,
              expiresOn,
            })
          : await apiMutate<{ code: string }>('/api/shares', 'POST', {
              contentScope: scopes,
              periodType: 'period',
              period: periodKind,
              expiresOn,
            });
      haptic('success');
      setCreatedUrl(shareUrl(created.code));
      setDirty(false);
      try {
        await refreshShares();
      } catch {
        /* 列表刷新失败不影响创建结果 */
      }
    } catch (err) {
      haptic('warning');
      setError(err instanceof Error ? err.message : '创建失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyUrl(url: string, itemId?: number) {
    const ok = await copy(url);
    if (!ok) return;
    haptic('success');
    if (itemId !== undefined) {
      setCopiedId(itemId);
      scheduleCopiedIdClear(() => setCopiedId((cur) => (cur === itemId ? null : cur)), 2000);
    } else {
      setCopiedNew(true);
      scheduleCopiedNewClear(() => setCopiedNew(false), 2000);
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiMutate(`/api/shares/${deleteTarget.id}`, 'DELETE');
      setShares((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      showToast('分享已删除');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败，请稍后重试');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <BottomSheet
        open={open}
        onClose={requestClose}
        title={
          <span className="flex items-center gap-1.5">
            <Link2 size={18} className="text-amber-500 shrink-0" />
            <span>分享战报</span>
          </span>
        }
        titleId="share-modal-title"
        closeLabel="关闭分享弹窗"
        dismissible={!saving}
        maxWidthClass="max-w-lg"
        trapActive={!confirmDiscard && !deleteTarget && fallback === null}
        disableEscape={confirmDiscard || deleteTarget !== null}
        footer={
          <div className="space-y-2.5">
            {error && (
              <div
                role="alert"
                className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2"
              >
                {error}
              </div>
            )}
            <button
              type="button"
              onClick={handleCreate}
              disabled={saving}
              className={`w-full min-h-12 rounded-2xl text-base font-medium transition cursor-pointer ${
                saving
                  ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  : 'bg-slate-900 text-amber-200 shadow-sm active:scale-[0.98]'
              }`}
            >
              {saving ? '生成中…' : '生成分享链接'}
            </button>
          </div>
        }
      >
        {/* 创建成功横幅 */}
        {createdUrl && (
          <div
            className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2.5 animate-pop-in"
            role="status"
          >
            <div className="flex items-center gap-1.5 text-sm font-medium text-emerald-700">
              <Check size={15} className="shrink-0" />
              <span>分享链接已生成，复制发到群里即可</span>
            </div>
            <div className="text-xs text-slate-600 bg-white rounded-xl px-3 py-2 break-all border border-emerald-100">
              {createdUrl}
            </div>
            <button
              type="button"
              onClick={() => handleCopyUrl(createdUrl)}
              className="w-full min-h-11 rounded-xl bg-slate-900 text-white text-sm font-medium active:scale-[0.98] transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedNew ? (
                <>
                  <Check size={15} className="text-emerald-400" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy size={15} />
                  <span>复制链接</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* 分享内容 */}
        <div>
          <span className="text-sm font-medium text-slate-600 mb-2 block">分享内容</span>
          <div className="grid grid-cols-3 gap-2">
            {SCOPE_OPTIONS.map((o) => {
              const selected = scopes.includes(o.key);
              return (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => toggleScope(o.key)}
                  aria-pressed={selected}
                  className={`flex flex-col items-center gap-1 py-3 min-h-[60px] rounded-2xl border text-sm font-medium transition active:scale-95 cursor-pointer ${
                    selected
                      ? 'bg-slate-900 border-slate-900 text-amber-200 shadow-sm'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <o.icon size={17} />
                  <span>{o.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 时间段 */}
        <div>
          <span className="text-sm font-medium text-slate-600 mb-2 block">时间段</span>
          <SegmentedControl
            options={PERIOD_SEGMENT_OPTIONS}
            value={periodKind}
            size="sm"
            ariaLabel="分享时间段"
            onChange={(val) => {
              setDirty(true);
              setPeriodKind(val);
            }}
          />
          {periodKind === 'custom' && (
            <>
              <div className="grid grid-cols-2 gap-2 mt-2.5">
                <input
                  type="date"
                  value={rangeStart}
                  max={rangeEnd || undefined}
                  onChange={(e) => {
                    setDirty(true);
                    setRangeStart(e.target.value);
                  }}
                  aria-label="开始日期"
                  className="w-full px-3 py-2.5 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
                <input
                  type="date"
                  value={rangeEnd}
                  min={rangeStart || undefined}
                  onChange={(e) => {
                    setDirty(true);
                    setRangeEnd(e.target.value);
                  }}
                  aria-label="结束日期"
                  className="w-full px-3 py-2.5 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
              <p className="text-xs text-slate-500 mt-1.5">按上海时区自然日，含结束当天</p>
            </>
          )}
        </div>

        {/* 有效期 */}
        <div>
          <span className="text-sm font-medium text-slate-600 mb-2 block">有效期</span>
          <SegmentedControl
            options={EXPIRY_SEGMENT_OPTIONS}
            value={expiryKind}
            size="sm"
            ariaLabel="分享有效期"
            onChange={(val) => {
              setDirty(true);
              setExpiryKind(val);
            }}
          />
          {expiryKind === 'custom' && (
            <input
              type="date"
              value={expiryDate}
              min={currentShanghaiDate()}
              max={shanghaiDateAfterDays(MAX_EXPIRY_DAYS)}
              onChange={(e) => {
                setDirty(true);
                setExpiryDate(e.target.value);
              }}
              aria-label="有效期至"
              className="w-full mt-2.5 px-3 py-2.5 rounded-2xl border border-slate-200 text-base bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          )}
          <p className="text-xs text-slate-500 mt-1.5">按自然日计算，至所选当天 24:00 失效</p>
        </div>

        {/* 已创建的分享 */}
        <div className="pt-1">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-medium text-slate-600">已创建的分享</h3>
            <span className="text-xs text-slate-400">全部有效分享</span>
          </div>
          {sharesError ? (
            <ErrorState
              message={sharesError}
              onRetry={() => refreshShares().catch(() => undefined)}
              compact
            />
          ) : sharesLoading ? (
            <div className="space-y-2" aria-busy="true" aria-label="加载分享列表中">
              {[1, 2].map((i) => (
                <div key={i} className="h-16 rounded-2xl skeleton-shimmer" />
              ))}
            </div>
          ) : shares.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-5 text-center text-sm text-slate-500">
              暂无分享链接
            </div>
          ) : (
            <div className="space-y-2">
              {shares.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-2xl border border-slate-200/70 bg-white px-3.5 py-2.5 shadow-card"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-800 truncate">
                      {item.periodLabel} · {scopeLabel(item.contentScope)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {expiryText(item)} · 创建于 {formatDateTime(item.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyUrl(shareUrl(item.code), item.id)}
                    aria-label="复制分享链接"
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer ${
                      copiedId === item.id
                        ? 'bg-emerald-50 text-emerald-600'
                        : 'text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    {copiedId === item.id ? <Check size={17} /> : <Copy size={17} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(item)}
                    aria-label="删除分享"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-rose-50 hover:text-rose-600 transition active:scale-95 cursor-pointer"
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </BottomSheet>

      <CopyFallbackModal text={fallback} onClose={clearFallback} />
      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除该分享链接？"
        message={
          deleteTarget
            ? `「${deleteTarget.periodLabel}」的分享删除后立即失效，已打开的页面将无法再查看。`
            : ''
        }
        confirmText="删除"
        danger
        busy={deleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmDialog
        open={confirmDiscard}
        title="放弃当前分享设置？"
        message="关闭后本次填写的分享内容与时间段将不会保留。"
        confirmText="放弃并关闭"
        busy={saving}
        onConfirm={() => {
          setConfirmDiscard(false);
          setDirty(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
}
