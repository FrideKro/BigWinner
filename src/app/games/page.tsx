'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useApp } from '@/components/AppShell';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import type { GameEditorInitial } from '@/components/GameEditorModal';
import { ErrorState } from '@/components/ErrorState';
import { InlineErrorBanner } from '@/components/InlineErrorBanner';
import { CopyFallbackModal } from '@/components/CopyFallbackModal';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PullToRefresh } from '@/components/PullToRefresh';
import {
  PeriodFilterBar,
  periodFilterQuery,
  type PeriodFilterValue,
} from '@/components/PeriodFilterBar';
import {
  formatDateTime,
  formatSignedAmount,
  getAmountColorClass,
  buildGameShareText,
} from '@/lib/format';
import { apiGet, apiMutate, isAbortError } from '@/lib/apiClient';
import { useCopyText } from '@/lib/useCopyText';
import { useRefreshOnVisible } from '@/lib/useRefreshOnVisible';
import { useTimeout } from '@/lib/useTimeout';
import { haptic } from '@/lib/haptics';
import { Share2, Edit2, Trash2, Check, Coins } from 'lucide-react';

const GameEditorModal = dynamic(
  () => import('@/components/GameEditorModal').then((m) => m.GameEditorModal),
  { ssr: false },
);

const PAGE_SIZE = 50;

interface GameItem {
  id: number;
  playedAt: string;
  roomFee: number;
  note: string;
  createdBy: number | null;
  creatorNickname: string | null;
  createdAt: string;
  records: Array<{
    userId: number;
    nickname: string;
    avatarColor: string;
    amount: number;
    isBigWinner: boolean;
  }>;
}

interface GamesResponse {
  games: GameItem[];
  hasMore: boolean;
  allTimeTotalGames?: number;
  allTimeTotalRoomFee?: number;
}

export default function GamesPage() {
  // 玩家列表与默认房费由 AppShell 统一拉取并经 context 共享，本页不再重复请求
  const {
    user,
    openGameEditor,
    gameSavedVersion,
    players,
    defaultRoomFee,
    showToast,
    getAvatarImage,
    // 周期筛选由 AppShell 统一持有（会话内记忆，切页/刷新保持），本页只消费
    periodFilter: filter,
    setPeriodFilter: setFilter,
  } = useApp();

  const [games, setGames] = useState<GameItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [allTimeTotalGames, setAllTimeTotalGames] = useState(0);
  const [allTimeRoomFee, setAllTimeRoomFee] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // 单独编辑历史某场战绩
  const [editingGame, setEditingGame] = useState<GameEditorInitial | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  // 删除确认
  const [confirmGame, setConfirmGame] = useState<GameItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const offsetRef = useRef(0);
  const fetchedFilterRef = useRef<PeriodFilterValue | null>(null);
  const lastVersionRef = useRef(gameSavedVersion);
  const { copy, fallback, clearFallback } = useCopyText();
  // 复制成功后的点亮状态定时复位（卸载自动清理）
  const scheduleTimeout = useTimeout();

  const fetchGames = useCallback(
    async (reset: boolean, force = false, showSkeleton = reset) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (showSkeleton) setLoading(true);
      if (!reset) setLoadingMore(true);

      if (reset && fetchedFilterRef.current !== filter) {
        fetchedFilterRef.current = filter;
        offsetRef.current = 0;
        setGames([]);
        setHasMore(false);
        // 周期变化后旧错误不再适用，清掉避免 ErrorState 抢占新请求的骨架
        setError('');
      }

      const offset = reset ? 0 : offsetRef.current;

      try {
        const data = await apiGet<GamesResponse>(
          `/api/games?${periodFilterQuery(filter)}&limit=${PAGE_SIZE}&offset=${offset}`,
          { force, signal: controller.signal },
        );
        if (abortRef.current !== controller) return;
        setGames((prev) => (reset ? data.games : [...prev, ...data.games]));
        offsetRef.current = offset + data.games.length;
        setHasMore(Boolean(data.hasMore));
        if (typeof data.allTimeTotalGames === 'number') {
          setAllTimeTotalGames(data.allTimeTotalGames);
        }
        if (typeof data.allTimeTotalRoomFee === 'number') {
          setAllTimeRoomFee(data.allTimeTotalRoomFee);
        }
        setError('');
      } catch (err) {
        if (abortRef.current !== controller || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [filter],
  );

  useEffect(() => {
    void fetchGames(true);
  }, [fetchGames]);

  // 记账成功后强制刷新
  useEffect(() => {
    if (lastVersionRef.current === gameSavedVersion) return;
    lastVersionRef.current = gameSavedVersion;
    void fetchGames(true, true, false);
  }, [gameSavedVersion, fetchGames]);

  // 回到前台时刷新；已加载多页时跳过，避免丢失“加载更多”的进度
  useRefreshOnVisible(() => {
    if (games.length <= PAGE_SIZE) {
      void fetchGames(true, true, false);
    }
  });

  useEffect(() => () => abortRef.current?.abort(), []);

  async function handleShareGame(game: GameItem) {
    const text = buildGameShareText(game, allTimeRoomFee);
    const ok = await copy(text);
    if (ok) {
      haptic('success');
      setCopiedId(game.id);
      scheduleTimeout(() => setCopiedId(null), 2000);
    } else {
      showToast('复制失败，请长按选择文本');
    }
  }

  async function handleDeleteGame() {
    if (!confirmGame) return;
    setDeleting(true);
    try {
      await apiMutate(`/api/games/${confirmGame.id}`, 'DELETE');
      setConfirmGame(null);
      showToast('已删除该场战绩');
      await fetchGames(true, true, false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  }

  function handleOpenEdit(game: GameItem) {
    setEditingGame({
      id: game.id,
      playedAt: game.playedAt,
      roomFee: game.roomFee,
      note: game.note,
      records: game.records.map((r) => ({
        userId: r.userId,
        amount: r.amount,
      })),
    });
    setEditOpen(true);
  }

  return (
    <PullToRefresh onRefresh={() => fetchGames(true, true, false)}>
      <div className="space-y-4 px-4 pt-4">
        {/* 头部标题与筛选 */}
        <div className="space-y-3">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h1 className="text-lg font-medium text-slate-900 tracking-tight">场次流水</h1>
              <p className="text-xs text-slate-500 mt-0.5">每场零和配平 · 战报一键复制</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-xs font-medium">
                <span className="font-bold tabular-nums">{allTimeTotalGames}</span> 场
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 text-xs font-medium">
                <Coins size={12} className="text-amber-600" />
                <span className="font-bold tabular-nums">+{allTimeRoomFee}</span>
              </span>
            </div>
          </div>

          {/* 周期切换 */}
          <PeriodFilterBar value={filter} onChange={setFilter} />
        </div>

        {/* 场次列表 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start pb-8">
          {error && games.length === 0 ? (
            <div className="lg:col-span-2">
              <ErrorState message={error} onRetry={() => fetchGames(true, true)} />
            </div>
          ) : loading ? (
            <div className="space-y-3 lg:col-span-2" aria-busy="true" aria-label="加载中">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-36 rounded-3xl bg-white border border-slate-200/60 skeleton-shimmer"
                />
              ))}
            </div>
          ) : games.length === 0 ? (
            <div className="h-44 rounded-3xl bg-white border border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-500 text-sm lg:col-span-2">
              <span>当前筛选暂无场次流水</span>
              <button
                type="button"
                onClick={openGameEditor}
                className="mt-2 min-h-10 px-4 rounded-full bg-slate-900 text-amber-200 text-sm font-medium active:scale-95 transition cursor-pointer"
              >
                点此记一局
              </button>
            </div>
          ) : (
            <>
              {error && (
                <InlineErrorBanner
                  onRetry={() => fetchGames(true, true, false)}
                  className="lg:col-span-2"
                />
              )}

              {games.map((game) => {
                const isCopied = copiedId === game.id;
                return (
                  <div
                    key={game.id}
                    className="overflow-hidden rounded-3xl bg-white border border-slate-200/70 shadow-card"
                  >
                    {/* 单场头部：票据质感浅暖顶栏 */}
                    <div className="px-4 py-3 bg-[#faf8f4] border-b border-slate-100 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900 whitespace-nowrap tabular-nums">
                          {formatDateTime(game.playedAt)}
                        </span>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleShareGame(game)}
                            aria-label="复制本场微信群战报"
                            title="复制本场微信群战报"
                            className={`flex h-11 w-11 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${
                              isCopied
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                                : 'bg-white border-slate-200/80 hover:bg-slate-100 text-slate-600'
                            }`}
                          >
                            {isCopied ? <Check size={16} /> : <Share2 size={16} />}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              haptic('light');
                              handleOpenEdit(game);
                            }}
                            aria-label="编辑战绩"
                            title="编辑战绩"
                            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white border border-slate-200/80 hover:bg-slate-100 text-slate-600 transition active:scale-95 cursor-pointer"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              haptic('warning');
                              setConfirmGame(game);
                            }}
                            aria-label="删除战绩"
                            title="删除战绩"
                            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white border border-slate-200/80 hover:bg-rose-50 hover:border-rose-200 text-rose-600 transition active:scale-95 cursor-pointer"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 font-medium text-xs border border-amber-200/80">
                          <Coins size={12} className="text-amber-600" />
                          <span>房费</span>
                          <span className="font-bold tabular-nums">+{game.roomFee}</span>
                        </span>
                        {game.note && (
                          <span className="min-w-0 truncate px-2.5 py-0.5 rounded-full bg-white border border-slate-200/70 text-slate-600 text-xs">
                            {game.note}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 本场玩家网格 */}
                    <div className="p-3.5 grid grid-cols-1 xs:grid-cols-2 gap-2">
                      {game.records.map((r) => {
                        const isMe = user?.id === r.userId;
                        return (
                          <div
                            key={r.userId}
                            className={`flex items-center justify-between gap-2 p-2.5 rounded-2xl border ${
                              r.isBigWinner
                                ? 'bg-gradient-to-r from-amber-50/90 to-amber-50/40 border-amber-300/80'
                                : 'bg-slate-50/80 border-slate-100'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <PlayerAvatar
                                nickname={r.nickname}
                                color={r.avatarColor}
                                size="sm"
                                isBigWinner={r.isBigWinner}
                                src={getAvatarImage(r.userId)}
                              />
                              <span
                                className={`text-sm truncate font-medium ${
                                  isMe ? 'text-amber-800' : 'text-slate-800'
                                }`}
                              >
                                {r.nickname}
                              </span>
                            </div>
                            <span
                              className={`text-base font-black tracking-tight tabular-nums shrink-0 ${getAmountColorClass(
                                r.amount,
                              )}`}
                            >
                              {formatSignedAmount(r.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {hasMore && (
                <button
                  type="button"
                  onClick={() => fetchGames(false, true, false)}
                  disabled={loadingMore || loading}
                  className="lg:col-span-2 min-h-11 rounded-2xl bg-white border border-slate-200/80 shadow-card text-sm font-medium text-slate-700 active:scale-[0.99] transition disabled:opacity-50 cursor-pointer"
                >
                  {loadingMore ? '加载中…' : `加载更多（已显示 ${games.length} 场）`}
                </button>
              )}
            </>
          )}
        </div>

        {/* 仅用于编辑历史特定场次的弹窗 */}
        {editOpen && editingGame && (
          <GameEditorModal
            open
            players={players}
            defaultRoomFee={defaultRoomFee}
            initial={editingGame}
            getAvatarImage={getAvatarImage}
            onClose={() => {
              setEditOpen(false);
              setEditingGame(null);
            }}
            onSaved={() => {
              setEditOpen(false);
              setEditingGame(null);
              showToast('已保存修改');
              void fetchGames(true, true, false);
            }}
          />
        )}

        <ConfirmDialog
          open={confirmGame !== null}
          title="删除这场战绩？"
          message={
            confirmGame
              ? `${formatDateTime(confirmGame.playedAt)} · ${confirmGame.records
                  .map((r) => r.nickname)
                  .join('、')}；房费 +${confirmGame.roomFee}。删除后不可恢复。`
              : ''
          }
          confirmText="删除"
          danger
          busy={deleting}
          onConfirm={handleDeleteGame}
          onCancel={() => !deleting && setConfirmGame(null)}
        />

        <CopyFallbackModal text={fallback} onClose={clearFallback} />
      </div>
    </PullToRefresh>
  );
}
