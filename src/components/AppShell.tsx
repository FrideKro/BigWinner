'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Trophy, ListOrdered, BarChart3, User, Plus } from 'lucide-react';
import { LogoMark } from './LogoMark';
import { Toast } from './Toast';
import {
  parseStoredPeriodFilter,
  PERIOD_FILTER_STORAGE_KEY,
  type PeriodFilterValue,
} from './PeriodFilterBar';
import { apiGet, invalidateApiCache, isAbortError } from '@/lib/apiClient';
import { haptic } from '@/lib/haptics';
import type { UserRole } from '@/lib/roles';
import {
  avatarMapFromCache,
  diffAvatarVersions,
  loadAvatarCache,
  putAvatar,
  saveAvatarCache,
} from '@/lib/avatarCache';

const GameEditorModal = dynamic(() => import('./GameEditorModal').then((m) => m.GameEditorModal), {
  ssr: false,
});

export interface CurrentUser {
  id: number;
  username: string;
  nickname: string;
  role: UserRole;
  avatarColor: string;
  isActive: boolean;
}

export interface PlayerListItem {
  id: number;
  nickname: string;
  avatarColor: string;
  isActive: boolean;
  /** 头像版本号：设置/清除头像时 +1，客户端据此判断本地缓存头像是否失效 */
  avatarVersion?: number;
  username?: string;
  role?: UserRole;
  deviceCount?: number;
  createdAt?: string;
}

interface BootstrapPayload {
  user: CurrentUser;
  players: PlayerListItem[];
  defaultRoomFee: number;
  hideSite?: boolean;
}

interface AppContextValue {
  user: CurrentUser | null;
  loading: boolean;
  refreshUser: () => Promise<CurrentUser | null>;
  logout: () => Promise<void>;
  openGameEditor: () => void;
  gameSavedVersion: number;
  /** 全量玩家列表（含隐藏），供看板选人条、记账弹窗等复用 */
  players: PlayerListItem[];
  /** 按 userId 解析自定义头像图片（未设置返回 null） */
  getAvatarImage: (userId: number) => string | null;
  defaultRoomFee: number;
  hideSite: boolean;
  setHideSite: (value: boolean) => void;
  /** 当前是否处于未登录隐身态（开启隐藏站点且未登录管理员） */
  stealth: boolean;
  /** 时间周期筛选（总榜/流水/看板共享，会话内记忆：切页与刷新均保持） */
  periodFilter: PeriodFilterValue;
  setPeriodFilter: (value: PeriodFilterValue) => void;
  showToast: (message: string) => void;
}

const AppContext = createContext<AppContextValue>({
  user: null,
  loading: true,
  refreshUser: async () => null,
  logout: async () => {},
  openGameEditor: () => {},
  gameSavedVersion: 0,
  players: [],
  getAvatarImage: () => null,
  defaultRoomFee: 100,
  hideSite: false,
  setHideSite: () => {},
  stealth: false,
  periodFilter: { kind: 'all' },
  setPeriodFilter: () => {},
  showToast: () => {},
});

export function useApp() {
  return useContext(AppContext);
}

const SESSION_EXPIRED_KEY = 'bw_session_expired';
const AVATAR_BATCH_SIZE = 50;

function avatarMapsEqual(a: Map<number, string>, b: Map<number, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (b.get(k) !== v) return false;
  }
  return true;
}

const DEFAULT_DOCUMENT_TITLE = '大赢家 - 好友娱乐战绩与房费记账';
const STEALTH_HEAD_SELECTOR =
  'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="manifest"], meta[name="apple-mobile-web-app-title"], meta[name="apple-mobile-web-app-capable"], meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-status-bar-style"]';

export function AppShell({
  children,
  initialHideSite = false,
  initialStealth = false,
}: {
  children: React.ReactNode;
  initialHideSite?: boolean;
  initialStealth?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  // 网络异常 / 服务端不可用标记：此时不清空登录态、不误跳登录页
  const [offline, setOffline] = useState(false);

  // 时间周期筛选：总榜/流水/看板共享同一份，切换页面与刷新后保持（会话级 sessionStorage），默认「本年」
  const [periodFilter, setPeriodFilterState] = useState<PeriodFilterValue>(() => {
    try {
      if (typeof window === 'undefined') return { kind: 'year' };
      return parseStoredPeriodFilter(sessionStorage.getItem(PERIOD_FILTER_STORAGE_KEY));
    } catch {
      return { kind: 'year' };
    }
  });

  const setPeriodFilter = useCallback((value: PeriodFilterValue) => {
    setPeriodFilterState(value);
    try {
      sessionStorage.setItem(PERIOD_FILTER_STORAGE_KEY, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }, []);

  // 全局记账弹窗控制
  const [editorOpen, setEditorOpen] = useState(false);
  const [gameSavedVersion, setGameSavedVersion] = useState(0);
  const [players, setPlayers] = useState<PlayerListItem[]>([]);
  const [defaultRoomFee, setDefaultRoomFee] = useState(100);
  const [hideSite, setHideSite] = useState(initialHideSite);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 公开页：管理员登录页、免登录分享页（/s/{code}）
  const isPublicPage = pathname === '/login' || pathname.startsWith('/s/');
  const stealth = loading ? initialStealth : !user && hideSite;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const applyBootstrap = useCallback((data: BootstrapPayload) => {
    setUser(data.user);
    setPlayers(data.players || []);
    setDefaultRoomFee(data.defaultRoomFee ?? 100);
    if (typeof data.hideSite === 'boolean') {
      setHideSite(data.hideSite);
    }
  }, []);

  /**
   * 冷启动聚合加载：一次请求拿到管理员信息 + 玩家列表 + 默认房费；网络异常保留当前登录态。
   */
  const loadBootstrap = useCallback(
    async (options: { force?: boolean; silent?: boolean } = {}): Promise<CurrentUser | null> => {
      const { silent = false } = options;
      if (!silent) setLoading(true);

      try {
        const res = await fetch('/api/bootstrap', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as BootstrapPayload;
          applyBootstrap(data);
          setOffline(false);
          return data.user;
        }

        if (res.status !== 401) {
          setOffline(true);
          return null;
        }

        setUser(null);
        setPlayers([]);
        setDefaultRoomFee(100);
        setOffline(false);
        return null;
      } catch (err) {
        if (isAbortError(err)) return null;
        // 网络异常：不清空用户、不触发跳转登录页
        setOffline(true);
        return null;
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applyBootstrap],
  );

  // 公开页（登录/分享）不消费登录态，跳过冷启动聚合，省一次必 401 的请求；
  // 导航回受保护页时本 effect 因 pathname 变化重跑、正常加载
  useEffect(() => {
    if (isPublicPage) {
      setLoading(false);
      return;
    }
    void loadBootstrap();
  }, [loadBootstrap, isPublicPage]);

  // 受保护页面未登录 → 跳登录（网络异常时除外，展示重连提示）
  useEffect(() => {
    if (!loading && !user && !isPublicPage && !offline) {
      router.replace('/login');
    }
    if (!loading && user && pathname === '/login') {
      router.replace('/');
    }
  }, [loading, user, isPublicPage, offline, pathname, router]);

  // 任意页面接口返回 401 → 统一清理登录态并回登录页
  useEffect(() => {
    const onUnauthorized = () => {
      try {
        sessionStorage.setItem(SESSION_EXPIRED_KEY, '1');
      } catch {
        /* ignore */
      }
      invalidateApiCache();
      setUser(null);
      setPlayers([]);
      setAvatarImageMap(new Map());
      setDefaultRoomFee(100);
      if (pathname !== '/login' && !pathname.startsWith('/s/')) {
        router.replace('/login');
      }
    };
    window.addEventListener('bw:unauthorized', onUnauthorized);
    return () => window.removeEventListener('bw:unauthorized', onUnauthorized);
  }, [pathname, router]);

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations?.()
        .then((regs) => regs.forEach((r) => void r.unregister()))
        .catch(() => {});
    }
    invalidateApiCache();
    setUser(null);
    setPlayers([]);
    setAvatarImageMap(new Map());
    router.replace('/login');
  }, [router]);

  const refreshUser = useCallback(
    () => loadBootstrap({ force: true, silent: true }),
    [loadBootstrap],
  );

  // userId → 自定义头像 data URL，供各页面按 id 解析。players 只带 avatar_version，
  // 与 localStorage 缓存版本一致时零请求；不一致才按需拉取 /api/users/[id]/avatar 并回写缓存，
  // 避免记一局等高频 bootstrap 重拉时重复传输全部头像字节
  const [avatarImageMap, setAvatarImageMap] = useState<Map<number, string>>(new Map());

  useEffect(() => {
    if (players.length === 0) return;
    let cancelled = false;
    const cache = loadAvatarCache();
    const needList = diffAvatarVersions(players, cache);
    if (needList.length === 0) {
      const targetMap = avatarMapFromCache(players, cache);
      setAvatarImageMap((prev) => (avatarMapsEqual(prev, targetMap) ? prev : targetMap));
      return;
    }
    void (async () => {
      // 按每批最多 50 个 ID 批量拉取；URL 携带期望版本号作缓存键，版本变化自动失效
      const chunks: Array<typeof needList> = [];
      for (let i = 0; i < needList.length; i += AVATAR_BATCH_SIZE) {
        chunks.push(needList.slice(i, i + AVATAR_BATCH_SIZE));
      }
      const results = await Promise.allSettled(
        chunks.map((chunk) => {
          const idsParam = chunk.map((item) => item.id).join(',');
          const versionsParam = chunk.map((item) => item.version).join(',');
          return apiGet<{
            avatars: Record<string, { avatar: string | null; version: number }>;
          }>(`/api/users/avatars?ids=${idsParam}&v=${versionsParam}`);
        }),
      );
      if (cancelled) return;
      let next = cache;
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const [idStr, item] of Object.entries(r.value.avatars || {})) {
            const uid = Number(idStr);
            if (Number.isInteger(uid) && uid > 0) {
              next = putAvatar(next, uid, item.version, item.avatar);
            }
          }
        }
      }
      saveAvatarCache(next);
      const targetMap = avatarMapFromCache(players, next);
      setAvatarImageMap((prev) => (avatarMapsEqual(prev, targetMap) ? prev : targetMap));
    })();
    return () => {
      cancelled = true;
    };
  }, [players]);

  const getAvatarImage = useCallback(
    (userId: number) => avatarImageMap.get(userId) ?? null,
    [avatarImageMap],
  );

  const openGameEditor = useCallback(() => {
    if (user?.role !== 'ADMIN') {
      showToast('仅管理员可以录入战绩');
      return;
    }
    setEditorOpen(true);
    // 后台刷新玩家列表，弹窗通过 context 自动同步，不再单独发请求
    void loadBootstrap({ force: true, silent: true });
  }, [user, loadBootstrap, showToast]);

  const handleGameSaved = useCallback(() => {
    setEditorOpen(false);
    invalidateApiCache();
    setGameSavedVersion((v) => v + 1);
    showToast('已记账');
  }, [showToast]);

  // 管理员空闲时预取记账弹窗代码，首次点“记一局”无需等待 chunk
  useEffect(() => {
    if (user?.role === 'ADMIN') {
      void import('./GameEditorModal');
    }
  }, [user]);

  // 响应 PWA 桌面长按快捷方式「记一局」(/?action=record)
  useEffect(() => {
    if (loading || user?.role !== 'ADMIN' || pathname !== '/') return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('action') === 'record') {
      setEditorOpen(true);
      void loadBootstrap({ force: true, silent: true });
      window.history.replaceState(null, '', '/');
    }
  }, [loading, user, pathname, loadBootstrap]);

  // 生产环境静默注册轻量静态资源 Service Worker（仅加速 /_next/static/*，不拦截业务与隐身资源）
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !user) return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, [user]);

  // 客户端 <head> 隐身与状态栏色同步：登录/登出或切换隐藏站点后立即同步标题、图标、清单与 theme-color
  useEffect(() => {
    const themeColor = stealth || pathname === '/login' ? '#020617' : '#f6f5f2';
    let themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!themeMeta) {
      themeMeta = document.createElement('meta');
      themeMeta.name = 'theme-color';
      document.head.appendChild(themeMeta);
    }
    themeMeta.content = themeColor;

    if (stealth) {
      if (!pathname.startsWith('/s/')) {
        document.title = '';
      }
      document.querySelectorAll(STEALTH_HEAD_SELECTOR).forEach((el) => el.remove());
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistrations?.()
          .then((regs) => regs.forEach((r) => void r.unregister()))
          .catch(() => {});
      }
      return;
    }

    if (!user || isPublicPage) return;

    document.title = DEFAULT_DOCUMENT_TITLE;
    if (!document.querySelector('link[rel="icon"]')) {
      const iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      iconLink.type = 'image/svg+xml';
      iconLink.href = '/icon.svg';
      document.head.appendChild(iconLink);
    }
    if (!document.querySelector('link[rel="apple-touch-icon"]')) {
      const appleIconLink = document.createElement('link');
      appleIconLink.rel = 'apple-touch-icon';
      appleIconLink.href = '/apple-touch-icon.png';
      document.head.appendChild(appleIconLink);
    }
    if (!document.querySelector('link[rel="manifest"]')) {
      const manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      manifestLink.href = '/manifest.json';
      document.head.appendChild(manifestLink);
    }
    if (!document.querySelector('meta[name="apple-mobile-web-app-title"]')) {
      const appTitleMeta = document.createElement('meta');
      appTitleMeta.name = 'apple-mobile-web-app-title';
      appTitleMeta.content = '大赢家';
      document.head.appendChild(appTitleMeta);
    }
  }, [stealth, user, isPublicPage, pathname]);

  const contextValue = useMemo<AppContextValue>(
    () => ({
      user,
      loading,
      refreshUser,
      logout,
      openGameEditor,
      gameSavedVersion,
      players,
      getAvatarImage,
      defaultRoomFee,
      hideSite,
      setHideSite,
      stealth,
      periodFilter,
      setPeriodFilter,
      showToast,
    }),
    [
      user,
      loading,
      refreshUser,
      logout,
      openGameEditor,
      gameSavedVersion,
      players,
      getAvatarImage,
      defaultRoomFee,
      hideSite,
      stealth,
      periodFilter,
      setPeriodFilter,
      showToast,
    ],
  );

  return (
    <AppContext.Provider value={contextValue}>
      <div className="min-h-dvh bg-[#f6f5f2] max-w-lg sm:max-w-xl md:max-w-2xl lg:max-w-4xl mx-auto relative md:shadow-2xl md:border-x md:border-slate-200/70">
        {loading && !isPublicPage ? (
          stealth ? (
            <div className="min-h-dvh bg-slate-950" />
          ) : (
            <div className="h-dvh flex flex-col items-center justify-center gap-3">
              <LogoMark size={56} className="animate-pulse drop-shadow-lg" />
              <span className="text-slate-500 text-sm">加载中…</span>
            </div>
          )
        ) : offline && !user && !isPublicPage ? (
          <div className="h-dvh flex flex-col items-center justify-center gap-4 px-6 text-center">
            {!stealth && <LogoMark size={48} className="opacity-40" />}
            <div className="text-sm text-slate-600">网络连接失败，请检查网络后重试</div>
            <button
              onClick={() => {
                setOffline(false);
                setLoading(true);
                void loadBootstrap();
              }}
              className="min-h-11 px-6 rounded-xl bg-slate-900 text-white text-sm font-medium active:scale-[0.98] transition cursor-pointer"
            >
              重新连接
            </button>
          </div>
        ) : user && !isPublicPage ? (
          <>
            {offline && (
              <div
                role="status"
                className="sticky top-0 z-30 border-b border-amber-200 bg-amber-50/95 backdrop-blur px-4 py-2 text-center text-sm text-amber-800 pt-[max(0.5rem,env(safe-area-inset-top))]"
              >
                网络连接异常，当前显示上次数据
              </div>
            )}
            <main className="pt-[env(safe-area-inset-top)] pb-[calc(5.75rem+env(safe-area-inset-bottom))] md:pb-28">
              {children}
            </main>
            <BottomNav
              pathname={pathname}
              isAdmin={user.role === 'ADMIN'}
              onRecordClick={() => {
                haptic('medium');
                openGameEditor();
              }}
            />
            {user.role === 'ADMIN' && editorOpen && (
              <GameEditorModal
                open
                players={players}
                defaultRoomFee={defaultRoomFee}
                getAvatarImage={getAvatarImage}
                onClose={() => setEditorOpen(false)}
                onSaved={handleGameSaved}
              />
            )}
          </>
        ) : !isPublicPage ? (
          // 未登录的受保护页面：等待重定向到登录页，避免先挂载页面再发 401 请求
          stealth ? (
            <div className="min-h-dvh bg-slate-950" />
          ) : (
            <div className="h-dvh flex flex-col items-center justify-center gap-3">
              <LogoMark size={48} className="opacity-40" />
              <span className="text-slate-500 text-sm">正在跳转登录…</span>
            </div>
          )
        ) : (
          <>{children}</>
        )}
      </div>
      {toast && <Toast message={toast} />}
    </AppContext.Provider>
  );
}

function NavLink({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      onClick={() => {
        if (!active) haptic('light');
      }}
      className={`flex-1 flex flex-col items-center justify-center min-h-11 py-1 gap-0.5 rounded-2xl transition-all duration-150 active:scale-95 ${
        active ? 'text-red-600' : 'text-slate-500 hover:text-slate-800'
      }`}
    >
      <div
        className={`flex items-center justify-center px-3 py-1 rounded-full transition-all duration-200 ${
          active ? 'bg-red-500/10 -translate-y-0.5' : ''
        }`}
      >
        <Icon size={19} strokeWidth={active ? 2.4 : 1.9} />
      </div>
      <span className="text-xs font-medium leading-none">{label}</span>
    </Link>
  );
}

function BottomNav({
  pathname,
  isAdmin,
  onRecordClick,
}: {
  pathname: string;
  isAdmin: boolean;
  onRecordClick: () => void;
}) {
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 pointer-events-none px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:pb-5">
      <div className="pointer-events-auto mx-auto w-full max-w-md md:max-w-xl rounded-[26px] bg-white/90 backdrop-blur-xl border border-slate-200/80 shadow-float px-2 h-[60px] md:h-16 flex items-center justify-between gap-0.5">
        <NavLink href="/" label="总榜" icon={Trophy} active={pathname === '/'} />
        <NavLink
          href="/games"
          label="流水"
          icon={ListOrdered}
          active={pathname.startsWith('/games')}
        />

        {isAdmin && (
          <div className="flex-1 flex flex-col items-center justify-center relative -mt-5">
            <button
              type="button"
              onClick={onRecordClick}
              aria-label="记一局"
              className="h-[50px] w-[50px] rounded-full bg-gradient-to-br from-amber-500 via-red-600 to-rose-700 text-white flex items-center justify-center shadow-[0_8px_20px_-4px_rgba(220,38,38,0.5)] ring-[3px] ring-white active:scale-90 transition-transform cursor-pointer"
            >
              <Plus size={24} strokeWidth={2.75} />
            </button>
            <span className="text-xs font-medium text-red-600 mt-0.5 leading-none">记一局</span>
          </div>
        )}

        <NavLink
          href="/stats"
          label="看板"
          icon={BarChart3}
          active={pathname.startsWith('/stats')}
        />
        <NavLink
          href="/profile"
          label="我的"
          icon={User}
          active={pathname.startsWith('/profile')}
        />
      </div>
    </nav>
  );
}
