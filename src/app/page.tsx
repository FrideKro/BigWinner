'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useApp } from '@/components/AppShell';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { LogoMark } from '@/components/LogoMark';
import { ErrorState } from '@/components/ErrorState';
import { InlineErrorBanner } from '@/components/InlineErrorBanner';
import { AchievementsStrip } from '@/components/AchievementBadges';
import { PullToRefresh } from '@/components/PullToRefresh';
import { PwaInstallBanner } from '@/components/PwaInstallBanner';
import {
  PeriodFilterBar,
  periodFilterQuery,
  type PeriodFilterValue,
} from '@/components/PeriodFilterBar';
import { formatSignedAmount, getAmountColorClass } from '@/lib/format';
import { apiGet, isAbortError } from '@/lib/apiClient';
import { useRefreshOnVisible } from '@/lib/useRefreshOnVisible';
import { haptic } from '@/lib/haptics';
import type { Achievement, LeaderboardItem } from '@/app/api/_lib/statsAgg';
import { Share2, Sparkles, Coins, ChevronRight } from 'lucide-react';

// 分享弹窗仅在点击后渲染，避免拖慢首屏
const ShareModal = dynamic(() => import('@/components/ShareModal').then((m) => m.ShareModal), {
  ssr: false,
});

interface StatsSummary {
  period: string;
  totalGames: number;
  totalRoomFee: number;
  avgRoomFee: number;
  allTimeGames: number;
  allTimeRoomFee: number;
  thisYearGames: number;
  thisYearRoomFee: number;
  thisMonthGames: number;
  thisMonthRoomFee: number;
}

interface StatsResponse {
  summary: StatsSummary;
  leaderboard: LeaderboardItem[];
  achievements: Achievement[];
}

export default function HomePage() {
  const router = useRouter();
  // 周期筛选由 AppShell 统一持有（会话内记忆，切页/刷新保持），本页只消费
  const {
    user,
    openGameEditor,
    gameSavedVersion,
    getAvatarImage,
    periodFilter: filter,
    setPeriodFilter: setFilter,
  } = useApp();

  const [summary, setSummary] = useState<StatsSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardItem[]>([]);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [shareModalOpen, setShareModalOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const hasDataRef = useRef(false);
  const fetchedFilterRef = useRef<PeriodFilterValue | null>(null);

  const fetchStats = useCallback(
    async (force = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // 周期变化时旧数据不再适用，显示骨架；同周期后台刷新则保留旧数据
      if (fetchedFilterRef.current !== filter) {
        fetchedFilterRef.current = filter;
        hasDataRef.current = false;
        setSummary(null);
        setLeaderboard([]);
        // 周期变化后旧错误不再适用，清掉避免 ErrorState 抢占新请求的骨架
        setError('');
      }
      if (!hasDataRef.current) setLoading(true);
      try {
        // scope=board：首页只需要概览与总榜，跳过个人明细查询并减小响应体积
        const data = await apiGet<StatsResponse>(
          `/api/stats?${periodFilterQuery(filter)}&scope=board`,
          { force, signal: controller.signal },
        );
        if (abortRef.current !== controller) return;
        setSummary(data.summary);
        // 时间段内 0 记录的玩家不上榜（后端把它们排在有记录玩家之后，过滤不影响其余排名）
        setLeaderboard((data.leaderboard || []).filter((p) => p.gamesPlayed > 0));
        setAchievements(data.achievements || []);
        hasDataRef.current = true;
        setError('');
      } catch (err) {
        if (abortRef.current !== controller || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
      } finally {
        if (abortRef.current === controller) setLoading(false);
      }
    },
    [filter],
  );

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  // 记账成功后强制刷新，绕过客户端缓存
  const lastVersionRef = useRef(gameSavedVersion);
  useEffect(() => {
    if (lastVersionRef.current === gameSavedVersion) return;
    lastVersionRef.current = gameSavedVersion;
    void fetchStats(true);
  }, [gameSavedVersion, fetchStats]);

  useRefreshOnVisible(() => {
    void fetchStats(true);
  });

  useEffect(() => () => abortRef.current?.abort(), []);

  const periodLabel =
    filter.kind === 'all'
      ? '历史总榜'
      : filter.kind === 'year'
        ? '本年度'
        : filter.kind === 'month'
          ? '本月份'
          : `${filter.from} ~ ${filter.to}`;

  const topWinner = leaderboard.find((p) => p.gamesPlayed > 0 && p.netAmount > 0);
  const showSkeleton = loading;

  return (
    <PullToRefresh onRefresh={() => fetchStats(true)}>
      <div className="space-y-4 px-4 pt-4">
        {/* 顶部标题栏 */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <LogoMark size={44} className="h-11 w-11 shrink-0 drop-shadow-sm" />
            <div className="min-w-0">
              <h1 className="text-lg font-medium text-slate-900 tracking-tight truncate">
                大赢家 · 战绩榜
              </h1>
              <p className="text-xs text-slate-500 truncate">好友娱乐战绩 · 房费记账</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              haptic('light');
              setShareModalOpen(true);
            }}
            disabled={!summary}
            aria-label="打开分享战报弹窗"
            className="flex shrink-0 min-h-10 items-center gap-1.5 px-3.5 rounded-full bg-[#07C160] hover:bg-[#06ad56] text-sm font-medium text-white shadow-sm active:scale-95 transition disabled:opacity-50 cursor-pointer"
          >
            <Share2 size={15} />
            <span>分享战报</span>
          </button>
        </div>

        {/* PWA 主屏安装引导（仅移动端非独立模式显示，可关闭） */}
        <PwaInstallBanner variant="compact" />

        {/* 时间周期筛选器 */}
        <PeriodFilterBar value={filter} onChange={setFilter} />

        {error && !summary ? (
          <ErrorState message={error} onRetry={() => fetchStats(true)} />
        ) : showSkeleton ? (
          <div className="space-y-4" aria-busy="true" aria-label="加载中">
            <div className="h-44 rounded-3xl skeleton-shimmer" />
            <div className="grid grid-cols-2 gap-2.5">
              <div className="h-20 rounded-2xl skeleton-shimmer" />
              <div className="h-20 rounded-2xl skeleton-shimmer" />
            </div>
            <div className="space-y-2.5">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-[72px] rounded-2xl bg-white border border-slate-200/60 skeleton-shimmer"
                />
              ))}
            </div>
          </div>
        ) : (
          <>
            {error && <InlineErrorBanner onRetry={() => fetchStats(true)} />}

            {/* 黑金核心概览卡片：头号赢家为主视觉 */}
            <div className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#0b101d] via-[#151c2e] to-[#2c1d0e] p-4 xs:p-5 md:p-6 text-white shadow-gold-glow ring-1 ring-inset ring-amber-400/25">
              <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-amber-500/20 blur-3xl pointer-events-none" />
              <div className="absolute -bottom-10 -left-10 w-36 h-36 rounded-full bg-rose-500/10 blur-3xl pointer-events-none" />

              {topWinner ? (
                <button
                  type="button"
                  onClick={() => {
                    haptic('light');
                    router.push(`/stats?userId=${topWinner.userId}`);
                  }}
                  className="relative flex w-full items-center gap-3.5 text-left cursor-pointer active:opacity-90 transition group"
                >
                  <div className="p-0.5 rounded-full bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600 shadow-lg shrink-0">
                    <PlayerAvatar
                      nickname={topWinner.nickname}
                      color={topWinner.avatarColor}
                      size="lg"
                      isBigWinner
                      src={getAvatarImage(topWinner.userId)}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/25 text-xs font-medium text-amber-200">
                      <Sparkles size={11} className="text-amber-300 shrink-0" />
                      <span className="truncate">{periodLabel}头号赢家</span>
                    </div>
                    <div className="text-xl font-medium text-amber-50 mt-1 truncate">
                      {topWinner.nickname}
                    </div>
                    <div className="text-xs text-slate-300/80 mt-0.5">
                      胜率 <span className="font-bold tabular-nums">{topWinner.winRate}%</span> ｜
                      👑 大赢家{' '}
                      <span className="font-bold tabular-nums">{topWinner.bigWinnerCount}</span> 次
                    </div>
                  </div>
                  <div className="shrink-0 flex items-center gap-1">
                    <span className="text-2xl xs:text-[26px] md:text-3xl font-black tracking-tight tabular-nums text-rose-400">
                      {formatSignedAmount(topWinner.netAmount)}
                    </span>
                    <ChevronRight
                      size={16}
                      className="text-amber-200/50 group-hover:translate-x-0.5 transition-transform"
                    />
                  </div>
                </button>
              ) : (
                <div className="relative flex items-center gap-3.5 py-1.5">
                  <div className="w-12 h-12 shrink-0 rounded-full bg-white/5 border border-dashed border-amber-300/30 flex items-center justify-center text-xl">
                    👑
                  </div>
                  <div className="min-w-0">
                    <div className="text-base text-slate-200 truncate">
                      {periodLabel}头号赢家虚位以待
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">赢分最高者将荣登此位</div>
                  </div>
                </div>
              )}

              {/* 辅助数据行：场次数与房费弱化为玻璃脚注 */}
              <div className="relative flex items-center justify-between mt-4 pt-3 border-t border-white/10 text-xs text-slate-300/90">
                <span>
                  {periodLabel}共{' '}
                  <span className="text-sm font-bold text-white tabular-nums">
                    {summary?.totalGames ?? 0}
                  </span>{' '}
                  场
                </span>
                <span className="inline-flex items-center gap-1">
                  <Coins size={13} className="text-amber-400 shrink-0" />
                  <span>房费池</span>
                  <span className="text-sm font-bold text-amber-300 tabular-nums">
                    +{summary?.totalRoomFee ?? 0}
                  </span>
                </span>
              </div>
            </div>

            {/* 成就条：单场最高与最长连胜的全群纪录保持者 */}
            {achievements.length > 0 && (
              <AchievementsStrip
                achievements={achievements}
                getAvatarImage={getAvatarImage}
                onSelectUser={(uid) => {
                  haptic('light');
                  router.push(`/stats?userId=${uid}`);
                }}
              />
            )}

            {/* 排行榜列表 */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 pb-6">
              <div className="flex items-center justify-between px-1 md:col-span-2">
                <h2 className="text-sm font-medium text-slate-600 tracking-wide">
                  玩家战绩排行榜（<span className="tabular-nums">{leaderboard.length}</span>）
                </h2>
              </div>

              {leaderboard.length === 0 ? (
                <div className="h-36 rounded-3xl bg-white border border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-500 text-sm md:col-span-2">
                  <span>暂无战绩记录</span>
                  <button
                    type="button"
                    onClick={openGameEditor}
                    className="mt-2 min-h-10 px-4 rounded-full bg-slate-900 text-amber-200 text-sm font-medium active:scale-95 transition cursor-pointer"
                  >
                    点此记第一局
                  </button>
                </div>
              ) : (
                leaderboard.map((player) => {
                  const isMe = user?.id === player.userId;
                  const isTop1 = player.rank === 1;
                  const rankBadgeClass =
                    player.rank === 1
                      ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-slate-950 shadow-sm'
                      : player.rank === 2
                        ? 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-900 shadow-sm'
                        : player.rank === 3
                          ? 'bg-gradient-to-br from-orange-200 to-amber-600 text-white shadow-sm'
                          : 'bg-slate-100 text-slate-500';

                  return (
                    <button
                      type="button"
                      key={player.userId}
                      onClick={() => {
                        haptic('light');
                        router.push(`/stats?userId=${player.userId}`);
                      }}
                      className={`flex w-full items-center justify-between p-3.5 rounded-2xl border transition active:scale-[0.985] cursor-pointer text-left shadow-card ${
                        isMe
                          ? 'bg-amber-50/40 border-amber-300 ring-2 ring-amber-200/60'
                          : isTop1
                            ? 'bg-gradient-to-r from-amber-50/70 via-white to-white border-amber-200/80'
                            : 'bg-white border-slate-200/60 hover:border-slate-300/80'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* 排名勋章 */}
                        <div
                          className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-xs ${rankBadgeClass}`}
                        >
                          {player.rank === 1 ? (
                            '🥇'
                          ) : player.rank === 2 ? (
                            '🥈'
                          ) : player.rank === 3 ? (
                            '🥉'
                          ) : (
                            <span className="font-bold tabular-nums">{player.rank}</span>
                          )}
                        </div>

                        <PlayerAvatar
                          nickname={player.nickname}
                          color={player.avatarColor}
                          size="md"
                          isBigWinner={player.bigWinnerCount > 0 && player.rank === 1}
                          src={getAvatarImage(player.userId)}
                        />

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-base font-medium text-slate-900 truncate">
                              {player.nickname}
                            </span>
                            {isMe && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-slate-900 text-amber-300 text-xs font-medium">
                                我
                              </span>
                            )}
                            {player.bigWinnerCount > 0 && (
                              <span className="shrink-0 text-xs text-amber-600 font-medium flex items-center">
                                👑
                                <span className="tabular-nums">x{player.bigWinnerCount}</span>
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            <span className="inline-block min-w-5 text-right tabular-nums">
                              {player.gamesPlayed}
                            </span>
                            场｜胜率
                            <span className="inline-block min-w-7 text-right tabular-nums">
                              {player.winRate}
                            </span>
                            %｜场均
                            <span className="inline-block min-w-8 text-right tabular-nums">
                              {formatSignedAmount(player.avgAmount)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 输赢总金额 */}
                      <div className="shrink-0 pl-2 flex items-center">
                        <span
                          className={`text-lg font-black tracking-tight tabular-nums ${getAmountColorClass(
                            player.netAmount,
                          )}`}
                        >
                          {formatSignedAmount(player.netAmount)}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}

        {shareModalOpen && (
          <ShareModal open={shareModalOpen} onClose={() => setShareModalOpen(false)} />
        )}
      </div>
    </PullToRefresh>
  );
}
