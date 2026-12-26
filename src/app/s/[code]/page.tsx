'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { useApp } from '@/components/AppShell';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { LogoMark } from '@/components/LogoMark';
import { TrendChart, TrendPoint } from '@/components/TrendChart';
import { ErrorState } from '@/components/ErrorState';
import { AchievementsStrip, PlayerAchievementBadges } from '@/components/AchievementBadges';
import { PullToRefresh } from '@/components/PullToRefresh';
import { SegmentedControl } from '@/components/SegmentedControl';
import { ApiError, apiGet, isAbortError } from '@/lib/apiClient';
import {
  formatDateTime,
  formatSignedAmount,
  formatShareExpiryDate,
  getAmountColorClass,
} from '@/lib/format';
import { haptic } from '@/lib/haptics';
import type { Achievement, LeaderboardItem } from '@/app/api/_lib/statsAgg';
import { Sparkles, Trophy, ListOrdered, BarChart3, Coins } from 'lucide-react';

// 免登录分享页：凭 /s/{code} 查看指定时间段的实时数据，只读、无登录态依赖
// 数据来自公开接口 /api/s/[code]，404/410 展示失效态

const TAB_OPTIONS = [
  { key: 'board', label: '总榜', icon: Trophy },
  { key: 'games', label: '流水', icon: ListOrdered },
  { key: 'stats', label: '看板', icon: BarChart3 },
] as const;
type ShareTab = (typeof TAB_OPTIONS)[number]['key'];

interface ShareMeta {
  contentScope: ShareTab[];
  periodLabel: string;
  expiresAt: string | null;
}

interface ShareSummary {
  totalGames: number;
  totalRoomFee: number;
  avgRoomFee: number;
}

interface BoardData {
  summary: ShareSummary;
  leaderboard: LeaderboardItem[];
  achievements: Achievement[];
  /** userId → 自定义头像图片（仅含已设置的玩家），未设置落字母主题色头像 */
  avatars: Record<string, string>;
}

interface GameRecordItem {
  userId: number;
  nickname: string;
  avatarColor: string;
  amount: number;
  isBigWinner: boolean;
}

interface GameItem {
  id: number;
  playedAt: string;
  roomFee: number;
  note: string;
  createdBy: number | null;
  creatorNickname: string | null;
  createdAt: string;
  records: GameRecordItem[];
}

interface GamesData {
  games: GameItem[];
  hasMore: boolean;
  avatars: Record<string, string>;
}

interface MonthlyRoomFeeItem {
  month: string;
  gamesCount: number;
  totalRoomFee: number;
  avgRoomFee: number;
}

interface PersonalStats extends LeaderboardItem {
  maxWinRecord: { amount: number; gameId: number; playedAt: string; note: string } | null;
  maxLossRecord: { amount: number; gameId: number; playedAt: string; note: string } | null;
  currentStreak: { type: 'WIN' | 'LOSS' | 'NONE'; count: number };
  longestWinStreak: number;
  longestLossStreak: number;
  trend: TrendPoint[];
}

interface StatsData {
  summary: ShareSummary;
  monthlyRoomFees: MonthlyRoomFeeItem[];
  players: Array<{ userId: number; nickname: string; avatarColor: string }>;
  personalStats: PersonalStats | null;
  achievements: Achievement[];
  avatars: Record<string, string>;
}

interface ShareViewResponse {
  share: ShareMeta;
  data: BoardData | GamesData | StatsData;
}

function isBoardData(data: ShareViewResponse['data']): data is BoardData {
  return 'leaderboard' in data;
}

function isGamesData(data: ShareViewResponse['data']): data is GamesData {
  return 'games' in data;
}

function isStatsData(data: ShareViewResponse['data']): data is StatsData {
  return 'personalStats' in data;
}

function streakLabel(streak: { type: 'WIN' | 'LOSS' | 'NONE'; count: number }): string {
  if (streak.type === 'WIN') return `${streak.count} 连赢`;
  if (streak.type === 'LOSS') return `${streak.count} 连输`;
  return '—';
}

export default function SharePage() {
  const { code } = useParams() as { code: string };
  const { stealth } = useApp();

  const [meta, setMeta] = useState<ShareMeta | null>(null);
  const [tab, setTab] = useState<ShareTab>('board');
  const [boardData, setBoardData] = useState<BoardData | null>(null);
  const [games, setGames] = useState<GameItem[]>([]);
  const [gamesHasMore, setGamesHasMore] = useState(false);
  const [statsData, setStatsData] = useState<StatsData | null>(null);
  // userId → 自定义头像图片（随各 tab 响应下发；games 追加翻页时增量合并）
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [statsUserId, setStatsUserId] = useState<number | null>(null);
  const [invalid, setInvalid] = useState<{ title: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const gamesOffsetRef = useRef(0);
  // 首屏已拉取总榜/看板全量可见玩家头像后，同页切 Tab 或切玩家跳过重复头像传输
  const fullAvatarsLoadedRef = useRef(false);

  // 404/410/403 属于链接失效或越权访问，展示不可恢复的失效态
  const handleFetchError = useCallback((err: unknown) => {
    if (isAbortError(err)) return;
    if (
      err instanceof ApiError &&
      (err.status === 404 || err.status === 410 || err.status === 403)
    ) {
      setInvalid({
        title: err.status === 410 ? '链接已过期' : '链接已失效',
        message: err.message,
      });
    } else {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    }
  }, []);

  const fetchTabData = useCallback(
    async (
      targetTab: ShareTab | null,
      options: { append?: boolean; userId?: number | null } = {},
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const offset = options.append ? gamesOffsetRef.current : 0;
      const params = new URLSearchParams();
      if (targetTab) params.set('tab', targetTab);
      if (targetTab === 'games') params.set('offset', String(offset));
      if (targetTab === 'stats' && options.userId) params.set('userId', String(options.userId));
      if (fullAvatarsLoadedRef.current && (targetTab === 'board' || targetTab === 'stats')) {
        params.set('includeAvatars', '0');
      }
      const queryStr = params.toString();
      const url = `/api/s/${code}${queryStr ? `?${queryStr}` : ''}`;

      if (!options.append) setLoading(true);
      try {
        const res = await apiGet<ShareViewResponse>(url, { signal: controller.signal });
        if (abortRef.current !== controller) return;
        setMeta(res.share);
        const nextAvatars = res.data.avatars ?? {};
        // 未指定 tab 时服务端返回第一个已分享模块的数据，需同步 tab 状态，
        // 否则首个模块非「总榜」的分享会因渲染条件不命中而白屏
        const actualTab = targetTab || res.share.contentScope[0] || 'board';
        if (actualTab === 'board' || actualTab === 'stats') {
          fullAvatarsLoadedRef.current = true;
        }
        setAvatars((prev) => ({ ...prev, ...nextAvatars }));
        setTab(actualTab);
        if (actualTab === 'board' && isBoardData(res.data)) {
          setBoardData(res.data);
        } else if (actualTab === 'games' && isGamesData(res.data)) {
          const page = res.data.games;
          setGames((prev) => (options.append ? [...prev, ...page] : page));
          gamesOffsetRef.current = offset + page.length;
          setGamesHasMore(res.data.hasMore);
        } else if (actualTab === 'stats' && isStatsData(res.data)) {
          setStatsData(res.data);
          if (!options.userId) {
            setStatsUserId(res.data.personalStats?.userId ?? null);
          }
        }
        setError('');
      } catch (err) {
        if (abortRef.current !== controller) return;
        handleFetchError(err);
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [code, handleFetchError],
  );

  // 首次进入：不带 tab 参数，服务端默认返回第一个已分享模块的数据
  useEffect(() => {
    void fetchTabData(null);
    return () => abortRef.current?.abort();
  }, [fetchTabData]);

  // 告知微信/浏览器当前页面标题（隐身模式下未确认有效链接前不暴露站点名）
  useEffect(() => {
    if (meta) {
      document.title = `${meta.periodLabel} · 大赢家战绩分享`;
    } else if (!stealth) {
      document.title = '大赢家 · 战绩分享';
    }
  }, [meta, stealth]);

  function switchTab(next: ShareTab) {
    if (next === tab) return;
    setTab(next);
    setError('');
    void fetchTabData(next, { userId: next === 'stats' ? statsUserId : undefined });
  }

  function selectStatsPlayer(userId: number) {
    setStatsUserId(userId);
    void fetchTabData('stats', { userId });
  }

  function loadMoreGames() {
    setLoadingMore(true);
    void fetchTabData('games', { append: true });
  }

  // 链接失效态
  if (invalid) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 text-center">
        {!stealth && <LogoMark size={48} className="opacity-40" />}
        <h1 className="mt-3 text-base font-medium text-slate-900">{invalid.title}</h1>
        <p className="mt-1 text-sm text-slate-500">{invalid.message}</p>
      </div>
    );
  }

  const loadingSkeleton = (
    <div className="space-y-4" aria-busy="true" aria-label="加载中">
      <div className="h-44 rounded-3xl skeleton-shimmer" />
      <div className="space-y-2.5">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-[72px] rounded-2xl bg-white border border-slate-200/60 skeleton-shimmer"
          />
        ))}
      </div>
    </div>
  );

  return (
    <PullToRefresh
      onRefresh={() =>
        fetchTabData(meta ? tab : null, { userId: tab === 'stats' ? statsUserId : undefined })
      }
    >
      <div className="px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(3rem,env(safe-area-inset-bottom))] space-y-4">
        {/* 分享头部（隐身模式下待校验通过拿到 meta 后再渲染品牌头，避免探测泄露） */}
        {(!stealth || meta) && (
          <div className="flex items-center gap-2.5">
            <LogoMark size={44} className="h-11 w-11 shrink-0 drop-shadow-sm" />
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-medium text-slate-900 tracking-tight truncate">
                大赢家 · 战绩分享
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {meta
                  ? `${meta.periodLabel} ｜ ${meta.expiresAt ? `有效期至 ${formatShareExpiryDate(meta.expiresAt) ?? ''}` : '永久有效'}`
                  : '加载中…'}
              </p>
            </div>
          </div>
        )}

        {/* 内容模块切换（吸顶毛玻璃，仅多模块时显示） */}
        {meta && meta.contentScope.length > 1 && (
          <div className="sticky top-[env(safe-area-inset-top)] z-20 -mx-1 px-1 py-1 bg-[#f6f5f2]/85 backdrop-blur-md">
            <SegmentedControl
              options={TAB_OPTIONS.filter((o) => meta.contentScope.includes(o.key)).map((o) => ({
                value: o.key,
                label: o.label,
                icon: o.icon,
              }))}
              value={tab}
              onChange={switchTab}
              ariaLabel="分享内容切换"
            />
          </div>
        )}

        {error && !loading ? (
          <ErrorState
            message={error}
            onRetry={() =>
              // meta 为空说明首载就失败（tab 状态不可信），不带 tab 参数走服务端默认模块
              fetchTabData(meta ? tab : null, { userId: tab === 'stats' ? statsUserId : undefined })
            }
          />
        ) : loading ? (
          loadingSkeleton
        ) : (
          <>
            {tab === 'board' && boardData && renderBoard(boardData)}
            {tab === 'games' && renderGames()}
            {tab === 'stats' && statsData && renderStats(statsData)}
          </>
        )}
      </div>
    </PullToRefresh>
  );

  const canJumpToStats = Boolean(meta?.contentScope.includes('stats'));

  function jumpToPlayerStats(userId: number) {
    if (!canJumpToStats) return;
    haptic('light');
    setTab('stats');
    setStatsUserId(userId);
    setError('');
    void fetchTabData('stats', { userId });
  }

  function renderBoard(data: BoardData) {
    const { summary } = data;
    // 与首页总榜口径一致：时间段内 0 记录的玩家不上榜
    const leaderboard = data.leaderboard.filter((p) => p.gamesPlayed > 0);
    const topWinner = leaderboard.find((p) => p.gamesPlayed > 0 && p.netAmount > 0);

    return (
      <div className="space-y-4">
        {/* 黑金核心概览卡片：头号赢家为主视觉 */}
        <div className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#0b101d] via-[#151c2e] to-[#2c1d0e] p-4 xs:p-5 text-white shadow-gold-glow ring-1 ring-inset ring-amber-400/25">
          <div className="absolute -top-8 -right-8 w-36 h-36 rounded-full bg-amber-500/20 blur-3xl pointer-events-none" />

          {topWinner ? (
            canJumpToStats ? (
              <button
                type="button"
                onClick={() => jumpToPlayerStats(topWinner.userId)}
                className="relative flex w-full items-center gap-3.5 text-left active:opacity-90 transition cursor-pointer"
              >
                <div className="p-0.5 rounded-full bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600 shadow-lg shrink-0">
                  <PlayerAvatar
                    nickname={topWinner.nickname}
                    color={topWinner.avatarColor}
                    size="lg"
                    isBigWinner
                    src={avatars[String(topWinner.userId)]}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/25 text-xs font-medium text-amber-200">
                    <Sparkles size={11} className="text-amber-300 shrink-0" />
                    <span className="truncate">{meta?.periodLabel}头号赢家</span>
                  </div>
                  <div className="text-xl font-medium text-amber-50 mt-1 truncate">
                    {topWinner.nickname}
                  </div>
                  <div className="text-xs text-slate-300/80 mt-0.5">
                    胜率 <span className="font-bold tabular-nums">{topWinner.winRate}%</span> ｜ 👑
                    大赢家{' '}
                    <span className="font-bold tabular-nums">{topWinner.bigWinnerCount}</span> 次
                  </div>
                </div>
                <div className="shrink-0">
                  <span className="text-2xl xs:text-[26px] font-black tabular-nums text-rose-400">
                    {formatSignedAmount(topWinner.netAmount)}
                  </span>
                </div>
              </button>
            ) : (
              <div className="relative flex items-center gap-3.5">
                <div className="p-0.5 rounded-full bg-gradient-to-br from-amber-200 via-amber-400 to-amber-600 shadow-lg shrink-0">
                  <PlayerAvatar
                    nickname={topWinner.nickname}
                    color={topWinner.avatarColor}
                    size="lg"
                    isBigWinner
                    src={avatars[String(topWinner.userId)]}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/25 text-xs font-medium text-amber-200">
                    <Sparkles size={11} className="text-amber-300 shrink-0" />
                    <span className="truncate">{meta?.periodLabel}头号赢家</span>
                  </div>
                  <div className="text-xl font-medium text-amber-50 mt-1 truncate">
                    {topWinner.nickname}
                  </div>
                  <div className="text-xs text-slate-300/80 mt-0.5">
                    胜率 <span className="font-bold tabular-nums">{topWinner.winRate}%</span> ｜ 👑
                    大赢家{' '}
                    <span className="font-bold tabular-nums">{topWinner.bigWinnerCount}</span> 次
                  </div>
                </div>
                <div className="shrink-0">
                  <span className="text-2xl xs:text-[26px] font-black tabular-nums text-rose-400">
                    {formatSignedAmount(topWinner.netAmount)}
                  </span>
                </div>
              </div>
            )
          ) : (
            <div className="relative flex items-center gap-3.5 py-1.5">
              <div className="w-12 h-12 shrink-0 rounded-full bg-white/5 border border-dashed border-amber-300/30 flex items-center justify-center text-xl">
                👑
              </div>
              <div className="min-w-0">
                <div className="text-base text-slate-200 truncate">头号赢家虚位以待</div>
                <div className="text-xs text-slate-400 mt-0.5">该时间段暂无胜负记录</div>
              </div>
            </div>
          )}

          <div className="relative flex items-center justify-between mt-4 pt-3 border-t border-white/10 text-xs text-slate-300/90">
            <span>
              共{' '}
              <span className="text-sm font-bold text-white tabular-nums">
                {summary.totalGames}
              </span>{' '}
              场
            </span>
            <span className="inline-flex items-center gap-1">
              <Coins size={13} className="text-amber-400 shrink-0" />
              <span>房费池</span>
              <span className="text-sm font-bold text-amber-300 tabular-nums">
                +{summary.totalRoomFee}
              </span>
            </span>
          </div>
        </div>

        {/* 成就条：单场最高与最长连胜的全群纪录保持者 */}
        {data.achievements.length > 0 && (
          <AchievementsStrip
            achievements={data.achievements}
            getAvatarImage={(userId) => avatars[String(userId)] ?? null}
            onSelectUser={canJumpToStats ? jumpToPlayerStats : undefined}
          />
        )}

        {/* 排行榜列表 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-medium text-slate-600 tracking-wide">
              玩家战绩排行榜（<span className="tabular-nums">{leaderboard.length}</span>）
            </h2>
          </div>

          {leaderboard.length === 0 ? (
            <div className="h-36 rounded-3xl bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-500 text-sm">
              该时间段暂无战绩记录
            </div>
          ) : (
            leaderboard.map((player) => {
              const isTop1 = player.rank === 1;
              const rankBadgeClass =
                player.rank === 1
                  ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-slate-950 shadow-sm'
                  : player.rank === 2
                    ? 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-900 shadow-sm'
                    : player.rank === 3
                      ? 'bg-gradient-to-br from-orange-200 to-amber-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-500';
              const rowContent = (
                <>
                  <div className="flex items-center gap-3 min-w-0">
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
                      src={avatars[String(player.userId)]}
                    />

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-base font-medium text-slate-900 truncate">
                          {player.nickname}
                        </span>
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

                  <div className="text-right shrink-0 pl-2">
                    <span
                      className={`text-lg font-black tracking-tight tabular-nums ${getAmountColorClass(
                        player.netAmount,
                      )}`}
                    >
                      {formatSignedAmount(player.netAmount)}
                    </span>
                  </div>
                </>
              );

              const rowClass = `flex w-full items-center justify-between p-3.5 rounded-2xl border shadow-card text-left ${
                isTop1
                  ? 'bg-gradient-to-r from-amber-50/70 via-white to-white border-amber-200/80'
                  : 'bg-white border-slate-200/60'
              }`;

              return canJumpToStats ? (
                <button
                  type="button"
                  key={player.userId}
                  onClick={() => jumpToPlayerStats(player.userId)}
                  className={`${rowClass} active:scale-[0.985] transition cursor-pointer`}
                >
                  {rowContent}
                </button>
              ) : (
                <div key={player.userId} className={rowClass}>
                  {rowContent}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  function renderGames() {
    return (
      <div className="space-y-3">
        {games.length === 0 ? (
          <div className="h-44 rounded-3xl bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-500 text-sm">
            该时间段暂无场次流水
          </div>
        ) : (
          games.map((game) => (
            <div
              key={game.id}
              className="overflow-hidden rounded-3xl bg-white border border-slate-200/70 shadow-card"
            >
              {/* 单场头部：与主站流水页对齐的票据质感浅暖顶栏 */}
              <div className="px-4 py-3 bg-[#faf8f4] border-b border-slate-100 space-y-1.5">
                <div className="text-sm font-medium text-slate-900 tabular-nums">
                  {formatDateTime(game.playedAt)}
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
                {game.records.map((r) => (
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
                        src={avatars[String(r.userId)]}
                      />
                      <span className="text-sm truncate font-medium text-slate-800">
                        {r.nickname}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 text-base font-black tracking-tight tabular-nums ${getAmountColorClass(r.amount)}`}
                    >
                      {formatSignedAmount(r.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}

        {gamesHasMore && (
          <button
            onClick={loadMoreGames}
            disabled={loadingMore}
            className="w-full min-h-11 rounded-2xl bg-white border border-slate-200 text-sm font-medium text-slate-600 active:scale-[0.99] transition disabled:opacity-50"
          >
            {loadingMore ? '加载中…' : '加载更多场次'}
          </button>
        )}
      </div>
    );
  }

  function renderStats(data: StatsData) {
    const { summary, monthlyRoomFees, players, personalStats } = data;

    return (
      <div className="space-y-4">
        {/* 时间段房费汇总 */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-3 text-center">
            <span className="text-xs text-slate-500 block">场次</span>
            <span className="text-base font-bold text-slate-800 tabular-nums">
              {summary.totalGames}
            </span>
          </div>
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-3 text-center">
            <span className="text-xs text-slate-500 block">总房费</span>
            <span className="text-base font-bold text-amber-600 tabular-nums">
              +{summary.totalRoomFee}
            </span>
          </div>
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-3 text-center">
            <span className="text-xs text-slate-500 block">场均房费</span>
            <span className="text-base font-bold text-slate-800 tabular-nums">
              {summary.avgRoomFee}
            </span>
          </div>
        </div>

        {/* 月度房费明细（跨月时间段才有多行） */}
        {monthlyRoomFees.length > 1 && (
          <div className="rounded-3xl bg-white border border-slate-100 shadow-sm p-4 space-y-2">
            <h3 className="text-sm font-medium text-slate-500">月度房费</h3>
            <div className="space-y-1.5">
              {monthlyRoomFees.map((m) => (
                <div key={m.month} className="flex items-center justify-between text-sm">
                  <span className="text-slate-700 tabular-nums">{m.month}</span>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {m.gamesCount} 场 ｜ 均价 {m.avgRoomFee} ｜{' '}
                    <span className="text-amber-600 font-bold">+{m.totalRoomFee}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 玩家切换条 */}
        {players.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {players.map((p) => {
              const isSelected = p.userId === statsUserId;
              return (
                <button
                  key={p.userId}
                  type="button"
                  onClick={(e) => {
                    haptic('light');
                    e.currentTarget.scrollIntoView?.({
                      inline: 'center',
                      block: 'nearest',
                      behavior: 'smooth',
                    });
                    selectStatsPlayer(p.userId);
                  }}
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
                    src={avatars[String(p.userId)]}
                  />
                  <span className="text-sm font-medium">{p.nickname}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 个人面板 + 走势图 */}
        {personalStats ? (
          <div className="rounded-3xl bg-white border border-slate-200/70 p-5 shadow-card space-y-4">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3 min-w-0">
                <PlayerAvatar
                  nickname={personalStats.nickname}
                  color={personalStats.avatarColor}
                  size="lg"
                  isBigWinner={personalStats.bigWinnerCount > 0}
                  src={avatars[String(personalStats.userId)]}
                />
                <div className="min-w-0">
                  <h2 className="text-base font-medium text-slate-900 truncate">
                    {personalStats.nickname}
                  </h2>
                  <p className="text-xs text-slate-500">
                    出勤 {personalStats.gamesPlayed} 场 ｜ 👑大赢家 {personalStats.bigWinnerCount}{' '}
                    次
                  </p>
                </div>
              </div>
              <div className="shrink-0 text-right">
                <span className="text-xs text-slate-500 block whitespace-nowrap">累计总净额</span>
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
              achievements={data.achievements}
              userId={personalStats.userId}
            />

            {/* 关键指标 2×2 */}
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
                  className={`text-sm font-bold tabular-nums ${getAmountColorClass(personalStats.avgAmount)}`}
                >
                  {formatSignedAmount(personalStats.avgAmount)}
                </span>
              </div>
              <div className="p-2 rounded-2xl bg-slate-50">
                <span className="text-xs text-slate-500 block">最大单赢</span>
                <span className="text-sm font-bold text-red-600 tabular-nums">
                  {personalStats.maxWin > 0 ? `+${personalStats.maxWin}` : '—'}
                </span>
              </div>
              <div className="p-2 rounded-2xl bg-slate-50">
                <span className="text-xs text-slate-500 block">最大单输</span>
                <span className="text-sm font-bold text-emerald-600 tabular-nums">
                  {personalStats.maxLoss < 0 ? personalStats.maxLoss : '—'}
                </span>
              </div>
            </div>

            {/* 连击概览 */}
            <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span>
                当前{' '}
                <span className="font-medium text-slate-800">
                  {streakLabel(personalStats.currentStreak)}
                </span>
              </span>
              <span>最长连赢 {personalStats.longestWinStreak}</span>
              <span>最长连输 {personalStats.longestLossStreak}</span>
            </div>

            {/* 累计盈亏走势 */}
            {personalStats.trend.length > 0 && <TrendChart data={personalStats.trend} />}
          </div>
        ) : (
          <div className="h-36 rounded-2xl bg-white border border-dashed border-slate-200 flex items-center justify-center text-slate-500 text-sm">
            该时间段暂无玩家战绩
          </div>
        )}
      </div>
    );
  }
}
