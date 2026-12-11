import { query } from '@/lib/db';
import type { AuthUser } from '@/lib/auth';
import type { UserRole } from '@/lib/roles';
import type { PoolClient } from 'pg';
import { ApiError } from './handler';

export interface PlayerListItem {
  id: number;
  nickname: string;
  avatarColor: string;
  isActive: boolean;
  /** 头像版本号：设置/清除头像时 +1，客户端据此判断本地缓存头像是否失效 */
  avatarVersion?: number;
  username?: string;
  deviceCount?: number;
  createdAt?: string;
  /** 前端据此标注管理员「官」或临时玩家「临」徽章 */
  role?: UserRole;
}

export interface PublicUser {
  id: number;
  username: string;
  nickname: string;
  role: UserRole;
  avatarColor: string;
  isActive: boolean;
}

export function toPublicUser(user: AuthUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    nickname: user.nickname,
    role: user.role,
    avatarColor: user.avatarColor,
    isActive: user.isActive,
  };
}

/**
 * 玩家列表查询（全量玩家 + 管理员活跃设备数，仅管理员接口调用）
 */
export async function listPlayers(): Promise<PlayerListItem[]> {
  const res = await query<{
    id: number;
    username: string;
    nickname: string;
    role: UserRole;
    avatar_color: string;
    avatar_version: number;
    is_active: boolean;
    created_at: string;
    device_count: string;
  }>(
    `SELECT u.id,
            u.username,
            u.nickname,
            u.role,
            u.avatar_color,
            u.avatar_version,
            u.is_active,
            u.created_at,
            COUNT(ud.id) FILTER (WHERE ud.expires_at > NOW())::text AS device_count
     FROM users u
     LEFT JOIN user_devices ud ON ud.user_id = u.id
     GROUP BY u.id
     ORDER BY u.is_active DESC, u.id ASC`,
  );

  return res.rows.map((u) => ({
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    role: u.role,
    avatarColor: u.avatar_color,
    avatarVersion: u.avatar_version,
    isActive: u.is_active,
    deviceCount: u.role === 'ADMIN' ? parseInt(u.device_count || '0', 10) : 0,
    createdAt: u.created_at,
  }));
}

export interface SystemSettings {
  defaultRoomFee: number;
  hideSite: boolean;
}

const SETTINGS_CACHE_TTL_MS = 60_000;

declare global {
  var __bigWinnerSettingsCache: { value: SystemSettings; expiresAt: number } | undefined;
}

export function invalidateSystemSettingsCache(): void {
  globalThis.__bigWinnerSettingsCache = undefined;
}

/** 单条 SQL 读取系统设置并缓存 60s；PUT /api/settings 写库后主动失效 */
export async function getSystemSettings(): Promise<SystemSettings> {
  const cached = globalThis.__bigWinnerSettingsCache;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const res = await query<{ key: string; value: string }>(
    `SELECT key, value
     FROM system_settings
     WHERE key IN ('default_room_fee', 'hide_site')`,
  );

  let defaultRoomFee = 100;
  let hideSite = false;
  for (const row of res.rows) {
    if (row.key === 'default_room_fee') {
      const parsed = parseInt(row.value || '100', 10);
      defaultRoomFee = Number.isNaN(parsed) ? 100 : parsed;
    } else if (row.key === 'hide_site') {
      hideSite = row.value === 'true';
    }
  }

  const value: SystemSettings = { defaultRoomFee, hideSite };
  globalThis.__bigWinnerSettingsCache = {
    value,
    expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS,
  };
  return value;
}

export async function getDefaultRoomFee(): Promise<number> {
  return (await getSystemSettings()).defaultRoomFee;
}

export async function isSiteHidden(): Promise<boolean> {
  return (await getSystemSettings()).hideSite;
}

// 校验本场全部玩家存在，避免命中外键约束后返回不友好的 500。
// 默认要求全部玩家处于启用状态（新建场次口径）；编辑历史场次时通过
// allowInactiveUserIds 放行原对局已有的玩家，避免停用玩家卡死历史对局编辑
export async function assertRecordsUsersExist(
  client: PoolClient,
  userIds: number[],
  options: { allowInactiveUserIds?: number[] } = {},
): Promise<void> {
  const found = await client.query<{ id: number; is_active: boolean }>(
    `SELECT id, is_active FROM users WHERE id = ANY($1)`,
    [userIds],
  );
  if ((found.rowCount ?? 0) !== userIds.length) {
    throw new ApiError(400, '包含无效的玩家，请刷新玩家列表后重试');
  }
  if (options.allowInactiveUserIds) {
    const allowed = new Set(options.allowInactiveUserIds);
    if (found.rows.some((r) => !r.is_active && !allowed.has(r.id))) {
      throw new ApiError(400, '包含不可用的玩家，请刷新玩家列表后重试');
    }
    return;
  }
  if (found.rows.some((r) => !r.is_active)) {
    throw new ApiError(400, '包含不可用的玩家，请刷新玩家列表后重试');
  }
}
