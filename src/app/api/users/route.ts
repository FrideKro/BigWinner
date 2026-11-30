import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { query, generateToken } from '@/lib/db';
import { validatePassword, validateProfileLengths } from '@/lib/profileValidation';
import { parseUserRole, type UserRole } from '@/lib/roles';
import { withAuth, parseJsonBody } from '../_lib/handler';
import { listPlayers } from '../_lib/shared';

export const GET = withAuth(
  async () => {
    const users = await listPlayers();
    return NextResponse.json({ users });
  },
  { error: '获取玩家列表失败' },
);

export const POST = withAuth(
  async (req) => {
    const body = await parseJsonBody(req);
    const rawUsername = String(body.username || '').trim();
    const nickname = String(body.nickname || '').trim();
    const password = String(body.password || '');
    // 角色三选一：ADMIN / PLAYER / TEMP_PLAYER，非法值一律 400
    const parsedRole = parseUserRole(body.role);
    if (body.role !== undefined && !parsedRole) {
      return NextResponse.json({ error: 'role 参数无效' }, { status: 400 });
    }
    const role = parsedRole ?? 'PLAYER';
    const avatarColor = String(body.avatarColor || 'red').trim();
    // isActive 仅接受布尔：Boolean("false") === true 的强转会让停用静默变成启用
    let isActive = true;
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== 'boolean') {
        return NextResponse.json({ error: 'isActive 参数无效' }, { status: 400 });
      }
      isActive = body.isActive;
    }

    if (!nickname) {
      return NextResponse.json({ error: '显示昵称不能为空' }, { status: 400 });
    }
    if (role === 'ADMIN' && !rawUsername) {
      return NextResponse.json({ error: '管理员账号必须填写登录用户名' }, { status: 400 });
    }

    // 非管理员玩家无法登录系统，未填用户名时生成内部唯一标识，保持表约束兼容
    const username = rawUsername || `player_${generateToken(6)}`;

    const lengthError = validateProfileLengths({
      username: rawUsername ? username : undefined,
      nickname,
      avatarColor,
    });
    if (lengthError) {
      return NextResponse.json({ error: lengthError }, { status: 400 });
    }

    // 仅管理员支持设置初始密码；非管理员账号 password_hash 恒为空串
    let passwordHash = '';
    if (role === 'ADMIN' && password) {
      const passwordError = validatePassword(password, '初始密码');
      if (passwordError) {
        return NextResponse.json({ error: passwordError }, { status: 400 });
      }
      passwordHash = await bcrypt.hash(password, 10);
    }

    const existing = await query(`SELECT id FROM users WHERE LOWER(username) = LOWER($1)`, [
      username,
    ]);
    if ((existing.rowCount ?? 0) > 0) {
      return NextResponse.json({ error: `登录账号 "${username}" 已存在` }, { status: 409 });
    }

    let insertRes;
    try {
      insertRes = await query<{
        id: number;
        username: string;
        nickname: string;
        role: UserRole;
        avatar_color: string;
        is_active: boolean;
        created_at: string;
      }>(
        `INSERT INTO users (username, nickname, password_hash, role, avatar_color, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, username, nickname, role, avatar_color, is_active, created_at`,
        [username, nickname, passwordHash, role, avatarColor, isActive],
      );
    } catch (error) {
      // 应用层查重与插入之间的并发窗口由 LOWER(username) 唯一索引兜底，转换为友好 409
      if ((error as { code?: string }).code === '23505') {
        return NextResponse.json({ error: `登录账号 "${username}" 已存在` }, { status: 409 });
      }
      throw error;
    }

    const u = insertRes.rows[0];
    return NextResponse.json(
      {
        user: {
          id: u.id,
          username: u.username,
          nickname: u.nickname,
          role: u.role,
          avatarColor: u.avatar_color,
          isActive: u.is_active,
          deviceCount: 0,
          createdAt: u.created_at,
        },
      },
      { status: 201 },
    );
  },
  { admin: '仅管理员可创建玩家账号', error: '创建玩家账号失败' },
);
