'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApp } from '@/components/AppShell';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { TrendChart, TrendPoint } from '@/components/TrendChart';
import { ErrorState } from '@/components/ErrorState';
import { InlineErrorBanner } from '@/components/InlineErrorBanner';
import { PeriodFilterBar, periodFilterQuery } from '@/components/PeriodFilterBar';
import { PlayerAchievementBadges } from '@/components/AchievementBadges';
import { PullToRefresh } from '@/components/PullToRefresh';
import { SegmentedControl } from '@/components/SegmentedControl';
import { formatSignedAmount, getAmountColorClass, formatDateTime } from '@/lib/format';
import { apiGet, isAbortError } from '@/lib/apiClient';
import { useRefreshOnVisible } from '@/lib/useRefreshOnVisible';
import { haptic } from '@/lib/haptics';
import { TEMP_PLAYER_ROLE } from '@/lib/roles';
import type { Achievement, LeaderboardItem, StreakSummary } from '@/app/api/_lib/statsAgg';
import { Flame, Award, TrendingUp, TrendingDown, Coins, Calendar } from 'lucide-react';

const STATS_TAB_OPTIONS = [
  { value: 'personal', label: '个人战绩走势', icon: Award },
  { value: 'roomFee', label: '房费专项统计', icon: Coins },
] as const;

// 个人面板 = 总榜汇总字段（不含 rank/isActive）+ 明细计算字段，服务端 /api/stats 同此结构
type PersonalStats = Omit<LeaderboardItem, 'rank' | 'isActive'> & {
  maxWinRecord: {
    amount: number;
    gameId: number;
    playedAt: string;
    note: string;
  } | null;
  maxLossRecord: {
    amount: number;
    gameId: number;
    playedAt: string;
    note: string;
  } | null;
  currentStreak: StreakSummary;
  longestWinStreak: number;
  longestLossStreak: number;
  trend: TrendPoint[];
};

interface MonthlyRoomFeeItem {
  month: string;
  gamesCount: number;
  totalRoomFee: number;
  avgRoomFee: number;
}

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
  summary?: StatsSummary;
  personalStats?: PersonalStats;
  monthlyRoomFees?: MonthlyRoomFeeItem[];
  achievements?: Achievement[];
}

function StatsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="加载中">
      <div className="rounded-3xl bg-white border border-slate-200/60 p-5 shadow-card space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-full skeleton-shimmer" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-24 rounded skeleton-shimmer" />
            <div className="h-3 w-40 rounded skeleton-shimmer" />
          </div>
          <div className="h-6 w-16 rounded skeleton-shimmer" />
        </div>
        <div className="grid grid-cols-2 xs:grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-2xl skeleton-shimmer" />
          ))}
        </div>
        <div className="h-12 rounded-2xl skeleton-shimmer" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-24 rounded-2xl skeleton-shimmer" />
          <div className="h-24 rounded-2xl skeleton-shimmer" />
        </div>
      </div>
      <div className="h-64 rounded-3xl bg-white border border-slate-200/60 shadow-card skeleton-shimmer" />
    </div>
  );
}

function RoomFeeSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="加载中">
      <div className="h-28 rounded-3xl skeleton-shimmer" />
      <div className="grid grid-cols-2 gap-2.5">
        <div className="h-24 rounded-3xl bg-white border border-slate-200/60 skeleton-shimmer" />
        <div className="h-24 rounded-3xl bg-white border border-slate-200/60 skeleton-shimmer" />
      </div>
      <div className="h-52 rounded-3xl bg-white border border-slate-200/60 shadow-card skeleton-shimmer" />
    </div>
  );
}

function StatsContent() {
  const searchParams = useSearchParams();
  // 玩家列表由 AppShell 统一拉取并经 context 共享，本页不再重复请求
  const {
    user,
    gameSavedVersion,
    players,
    getAvatarImage,
    // 周期筛选由 AppShell 统一持有（会话内记忆，切页/刷新保持），本页只消费
    periodFilter: filter,
    setPeriodFilter: setFilter,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'personal' | 'roomFee'>('personal');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [personalStats, setPersonalStats] = useState<PersonalStats | null>(null);
  const [monthlyRoomFees, setMonthlyRoomFees] = useState<MonthlyRoomFeeItem[]>([]);
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [summary, setSummary] = useState<StatsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const lastVersionRef = useRef(gameSavedVersion);
  // 记录已拉取过全群成就的周期键：同周期切换玩家时传 onlyPersonal=1 省去全库榜单与连胜查询
  const loadedAchievementsQueryRef = useRef<string>('');
  const roomFeeLoadedRef = useRef(false);

  // 隐藏玩家不出现在看板选择条，但保留本人查看自己战绩的入口
  const visiblePlayers = useMemo(
    () => players.filter((p) => p.isActive !== false || p.id === user?.id),
    [players, user],
  );

  // 临时玩家在看板选人条标注「临」，仅本人视角出现（管理台可见全部）
  const isTempPlayer = (role?: string) => role === TEMP_PLAYER_ROLE;

  // 初始选中玩家：URL 指定 > 本人
  useEffect(() => {
    const paramId = searchParams.get('userId');
    if (paramId && !Number.isNaN(parseInt(paramId, 10))) {
      setSelectedUserId(parseInt(paramId, 10));
    } else if (user) {
      setSelectedUserId(user.id);
    }
  }, [searchParams, user]);

  const fetchPersonalStats = useCallback(
    async (force = false, showSkeleton = true) => {
      if (!selectedUserId) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (showSkeleton) {
        setLoading(true);
        // 切换玩家/周期时旧面板不再适用，清空后展示骨架；
        // 顺带清掉旧错误，避免 ErrorState 抢占新请求的骨架
        setPersonalStats(null);
        setError('');
      }

      const periodQuery = periodFilterQuery(filter);
      const canReuseAchievements = !force && loadedAchievementsQueryRef.current === periodQuery;
      const url = `/api/stats?${periodQuery}&userId=${selectedUserId}&scope=personal${
        canReuseAchievements ? '&onlyPersonal=1' : ''
      }`;

      try {
        const data = await apiGet<StatsResponse>(url, { force, signal: controller.signal });
        if (abortRef.current !== controller) return;
        if (data.personalStats) setPersonalStats(data.personalStats);
        if (data.achievements) {
          setAchievements(data.achievements);
          loadedAchievementsQueryRef.current = periodQuery;
        }
        setError('');
      } catch (err) {
        if (abortRef.current !== controller || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
      } finally {
        if (abortRef.current === controller) setLoading(false);
      }
    },
    [filter, selectedUserId],
  );

  const fetchRoomFeeStats = useCallback(async (force = false, showSkeleton = true) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (showSkeleton) {
      setLoading(true);
      setError('');
    }

    try {
      const data = await apiGet<StatsResponse>('/api/stats?period=all&scope=roomFee', {
        force,
        signal: controller.signal,
      });
      if (abortRef.current !== controller) return;
      if (data.summary) setSummary(data.summary);
      if (data.monthlyRoomFees) setMonthlyRoomFees(data.monthlyRoomFees);
      roomFeeLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (abortRef.current !== controller || isAbortError(err)) return;
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      if (abortRef.current === controller) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'personal') {
      void fetchPersonalStats(false, true);
    } else if (!roomFeeLoadedRef.current) {
      void fetchRoomFeeStats(false, true);
    }
  }, [activeTab, fetchPersonalStats, fetchRoomFeeStats]);

  // 记账成功后强制刷新，保留当前面板避免闪烁，并标记另一 Tab 待刷新
  useEffect(() => {
    if (lastVersionRef.current === gameSavedVersion) return;
    lastVersionRef.current = gameSavedVersion;
    loadedAchievementsQueryRef.current = '';
    roomFeeLoadedRef.current = false;
    if (activeTab === 'personal') {
      void fetchPersonalStats(true, false);
    } else {
      void fetchRoomFeeStats(true, false);
    }
  }, [gameSavedVersion, activeTab, fetchPersonalStats, fetchRoomFeeStats]);

  useRefreshOnVisible(() => {
    loadedAchievementsQueryRef.current = '';
    roomFeeLoadedRef.current = false;
    if (activeTab === 'personal') {
      void fetchPersonalStats(true, false);
    } else {
      void fetchRoomFeeStats(true, false);
    }
  });

  useEffect(() => () => abortRef.current?.abort(), []);

  function selectPlayer(id: number, el?: HTMLElement | null) {
    haptic('light');
    setSelectedUserId(id);
    el?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `/stats?userId=${id}`);
    }
  }

  const maxMonthlyRoomFee = useMemo(
    () => monthlyRoomFees.reduce((max, item) => Math.max(max, item.totalRoomFee), 0),
    [monthlyRoomFees],
  );

  const targetPlayer =
    visiblePlayers.find((p) => p.id === selectedUserId) ||
    (personalStats
      ? {
          id: personalStats.userId,
          nickname: personalStats.nickname,
          avatarColor: personalStats.avatarColor,
        }
      : null);

  const showPersonalSkeleton = loading && !personalStats;

  return (
    <PullToRefresh
      onRefresh={() => {
        loadedAchievementsQueryRef.current = '';
        roomFeeLoadedRef.current = false;
        return activeTab === 'personal'
          ? fetchPersonalStats(true, false)
          : fetchRoomFeeStats(true, false);
      }}
    >
      <div className="space-y-4 px-4 pt-4 pb-12">
        {/* 顶部主切换 */}
        <SegmentedControl
          options={STATS_TAB_OPTIONS}
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="看板视图切换"
        />

        {activeTab === 'personal' && (
          <div className="space-y-4">
            {/* 玩家横向滚动选择条 */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              {visiblePlayers.map((p) => {
                const isSelected = p.id === selectedUserId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={(e) => selectPlayer(p.id, e.currentTarget)}
                    aria-pressed={isSelected}
                    className={`flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 min-h-11 rounded-full border shrink-0 transition active:scale-95 cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 border-slate-900 text-amber-100 shadow-sm'
                        : 'bg-white border-slate-200/80 text-slate-700'
                    }`}
                  >
                    <PlayerAvatar
                      nickname={p.nickname}
                      color={p.avatarColor}
                      size="sm"
                      src={getAvatarImage(p.id)}
                    />
                    <span className="text-sm font-medium">{p.nickname}</span>
                    {isTempPlayer(p.role) && (
                      <span
                        title="临时玩家"
                        className={`shrink-0 px-1 py-0.5 rounded text-xs ${
                          isSelected ? 'bg-white/20 text-amber-200' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        临
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* 时间周期筛选 */}
            <PeriodFilterBar value={filter} onChange={setFilter} />

            {error && !personalStats ? (
              <ErrorState message={error} onRetry={() => fetchPersonalStats(true, true)} />
            ) : showPersonalSkeleton ? (
              <StatsSkeleton />
            ) : (
              <>
                {error && <InlineErrorBanner onRetry={() => fetchPersonalStats(true, false)} />}

                {/* 宽屏下面板与走势图并排，窄屏纵向堆叠 */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-5 lg:items-start">
                  {/* 个人核心数据面板 */}
                  {personalStats && targetPlayer && (
                    <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-4 lg:col-span-3">
                      <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                        <div className="flex items-center gap-3 min-w-0">
                          <PlayerAvatar
                            nickname={targetPlayer.nickname}
                            color={targetPlayer.avatarColor}
                            size="lg"
                            isBigWinner={personalStats.bigWinnerCount > 0}
                            src={getAvatarImage(targetPlayer.id)}
                          />
                          <div className="min-w-0">
                            <h2 className="text-base font-medium text-slate-900 truncate">
                              {targetPlayer.nickname}
                            </h2>
                            <p className="text-xs text-slate-500">
                              出勤 {personalStats.gamesPlayed} 场 ｜ 👑大赢家{' '}
                              {personalStats.bigWinnerCount} 次
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="text-xs text-slate-500 block whitespace-nowrap">
                            累计总净额
                          </span>
                          <span
                            className={`text-2xl font-black tracking-tight tabular-nums ${getAmountColorClass(
                              personalStats.netAmount,
                            )}`}
                          >
                            {formatSignedAmount(personalStats.netAmount)}
                          </span>
                        </div>
                      </div>

                      {/* 个人成就徽章：该玩家持有的全群纪录成就 */}
                      <PlayerAchievementBadges
                        achievements={achievements}
                        userId={personalStats.userId}
                      />

                      {/* 关键指标：窄屏 2×2，宽屏四宫格 */}
                      <div className="grid grid-cols-2 xs:grid-cols-4 gap-2 text-center">
                        <div className="p-2 rounded-2xl bg-slate-50">
                          <span className="text-xs text-slate-500 block">胜率</span>
                          <span className="text-sm font-bold text-slate-800 tabular-nums">
                            {personalStats.winRate}%
                          </span>
                        </div>
                        <div className="p-2 rounded-2xl bg-slate-50">
                          <span className="text-xs text-slate-500 block">场均盈亏</span>
                          <span
                            className={`text-sm font-bold tabular-nums ${getAmountColorClass(
                              personalStats.avgAmount,
                            )}`}
                          >
                            {formatSignedAmount(personalStats.avgAmount)}
                          </span>
                        </div>
                        <div className="p-2 rounded-2xl bg-slate-50">
                          <span className="text-xs text-slate-500 block">赢 / 输局</span>
                          <span className="text-sm font-bold text-slate-800 tabular-nums">
                            <b className="text-red-600">{personalStats.winCount}</b>/
                            <b className="text-emerald-600">{personalStats.lossCount}</b>
                          </span>
                        </div>
                        <div className="p-2 rounded-2xl bg-slate-50">
                          <span className="text-xs text-slate-500 block">大赢家率</span>
                          <span className="text-sm font-bold text-amber-600 tabular-nums">
                            {personalStats.bigWinnerRate}%
                          </span>
                        </div>
                      </div>

                      {/* 连红/连黑状态：窄屏上下两行，动态冷暖氛围底色 */}
                      <div
                        className={`flex flex-col gap-1.5 p-3 rounded-2xl border text-sm xs:flex-row xs:items-center xs:justify-between ${
                          personalStats.currentStreak.type === 'WIN'
                            ? 'bg-red-50/70 border-red-100'
                            : personalStats.currentStreak.type === 'LOSS'
                              ? 'bg-emerald-50/70 border-emerald-100'
                              : 'bg-slate-50 border-slate-100'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <Flame size={16} className="text-amber-500" />
                          <span className="text-slate-600">当前状态：</span>
                          <span className="font-medium">
                            {personalStats.currentStreak.type === 'WIN' && (
                              <span className="text-red-600">
                                连红 {personalStats.currentStreak.count} 场 🔥
                              </span>
                            )}
                            {personalStats.currentStreak.type === 'LOSS' && (
                              <span className="text-emerald-600">
                                连黑 {personalStats.currentStreak.count} 场 🍃
                              </span>
                            )}
                            {personalStats.currentStreak.type === 'NONE' && (
                              <span className="text-slate-500">平稳起步</span>
                            )}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 whitespace-nowrap">
                          最长连胜 {personalStats.longestWinStreak} ｜ 最长连败{' '}
                          {personalStats.longestLossStreak}
                        </div>
                      </div>

                      {/* 巅峰与至暗局 */}
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="p-3 rounded-2xl bg-red-50/60 border border-red-100">
                          <div className="flex items-center gap-1 text-red-700 font-medium mb-1">
                            <TrendingUp size={14} />
                            <span>单场最高赢</span>
                          </div>
                          <div className="text-lg font-black text-red-600 tabular-nums">
                            +{personalStats.maxWin}
                          </div>
                          {personalStats.maxWinRecord && (
                            <div className="text-xs text-slate-500 truncate mt-0.5">
                              {formatDateTime(personalStats.maxWinRecord.playedAt)}
                            </div>
                          )}
                        </div>

                        <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-100">
                          <div className="flex items-center gap-1 text-emerald-700 font-medium mb-1">
                            <TrendingDown size={14} />
                            <span>单场最高输</span>
                          </div>
                          <div className="text-lg font-black text-emerald-600 tabular-nums">
                            {personalStats.maxLoss}
                          </div>
                          {personalStats.maxLossRecord && (
                            <div className="text-xs text-slate-500 truncate mt-0.5">
                              {formatDateTime(personalStats.maxLossRecord.playedAt)}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 累计盈亏走势折线图 */}
                  <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-3 lg:col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-medium text-slate-800 flex items-center gap-1.5">
                        <TrendingUp size={15} className="text-amber-500" />
                        <span>资金累计盈亏走势曲线</span>
                      </h3>
                      <span className="shrink-0 text-xs text-slate-500">拖动查看单场</span>
                    </div>
                    {personalStats && <TrendChart data={personalStats.trend} />}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'roomFee' &&
          (error && !summary ? (
            <ErrorState message={error} onRetry={() => fetchRoomFeeStats(true, true)} />
          ) : loading && !summary ? (
            <RoomFeeSkeleton />
          ) : summary ? (
            <div className="space-y-4">
              {/* 黑金房费池主卡 + 本年/本月副卡 */}
              <div className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#0b101d] via-[#151c2e] to-[#2c1d0e] p-5 text-white shadow-gold-glow ring-1 ring-inset ring-amber-400/25">
                <div className="absolute -top-8 -right-8 w-36 h-36 rounded-full bg-amber-500/20 blur-3xl pointer-events-none" />
                <div className="relative flex items-center justify-between gap-2">
                  <div>
                    <div className="inline-flex items-center gap-1 text-xs font-medium text-amber-200/90">
                      <Coins size={13} className="text-amber-400" />
                      <span>历史累计总房费池</span>
                    </div>
                    <div className="text-xs text-slate-300/80 mt-1">
                      累计 <span className="font-bold tabular-nums">{summary.allTimeGames}</span> 场
                    </div>
                  </div>
                  <div className="text-3xl font-black text-amber-300 tabular-nums tracking-tight">
                    +{summary.allTimeRoomFee}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-center">
                <div className="p-4 rounded-3xl bg-white border border-slate-200/70 shadow-card">
                  <span className="text-xs text-slate-500 block mb-1">本年房费</span>
                  <span className="text-xl font-black text-amber-600 tabular-nums">
                    +{summary.thisYearRoomFee}
                  </span>
                  <span className="text-xs text-slate-500 block mt-0.5">
                    <span className="tabular-nums">{summary.thisYearGames}</span> 场
                  </span>
                </div>

                <div className="p-4 rounded-3xl bg-white border border-slate-200/70 shadow-card">
                  <span className="text-xs text-slate-500 block mb-1">本月房费</span>
                  <span className="text-xl font-black text-amber-600 tabular-nums">
                    +{summary.thisMonthRoomFee}
                  </span>
                  <span className="text-xs text-slate-500 block mt-0.5">
                    <span className="tabular-nums">{summary.thisMonthGames}</span> 场
                  </span>
                </div>
              </div>

              {/* 房费规则说明 */}
              <div className="p-4 rounded-3xl bg-amber-50/70 border border-amber-200/70 text-amber-900 space-y-1.5">
                <div className="text-sm font-medium flex items-center gap-1.5 text-amber-800">
                  <Coins size={14} />
                  <span>房费“固定赢家”铁律</span>
                </div>
                <p className="text-sm text-amber-800/80 leading-relaxed">
                  每场房费由房费机器人自动抽取，纳入公共蓄水池（人人有份）。每场严格满足：各玩家最终输赢总和
                  ＋ 本场房费 ＝ 0。
                </p>
              </div>

              {/* 月度房费明细表（含占比进度条背景） */}
              <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-3">
                <h3 className="text-sm font-medium text-slate-800 flex items-center gap-1.5">
                  <Calendar size={15} className="text-amber-500" />
                  <span>按月份房费明细</span>
                </h3>

                {monthlyRoomFees.length === 0 ? (
                  <div className="text-center py-6 text-sm text-slate-500">暂无月度房费数据</div>
                ) : (
                  <div className="space-y-2.5">
                    {monthlyRoomFees.map((m) => {
                      const ratio =
                        maxMonthlyRoomFee > 0
                          ? Math.max(8, Math.round((m.totalRoomFee / maxMonthlyRoomFee) * 100))
                          : 0;
                      return (
                        <div
                          key={m.month}
                          className="relative overflow-hidden flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-100"
                        >
                          <div
                            aria-hidden="true"
                            className="absolute inset-y-0 left-0 bg-amber-200/25 pointer-events-none"
                            style={{ width: `${ratio}%` }}
                          />
                          <div className="relative">
                            <div className="text-sm font-medium text-slate-800 tabular-nums">
                              {m.month}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              共 <span className="tabular-nums">{m.gamesCount}</span> 场 ｜ 场均房费{' '}
                              <span className="tabular-nums">{m.avgRoomFee}</span>
                            </div>
                          </div>
                          <div className="relative text-base font-black text-amber-600 tabular-nums">
                            +{m.totalRoomFee}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : null)}
      </div>
    </PullToRefresh>
  );
}

export default function StatsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-slate-500 text-sm">加载看板中…</div>}>
      <StatsContent />
    </Suspense>
  );
}
