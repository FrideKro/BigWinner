// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  query: vi.fn(),
  generateToken: vi.fn(),
  hash: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock('@/lib/db', () => ({ query: mocks.query, generateToken: mocks.generateToken }));
vi.mock('bcryptjs', () => ({ default: { hash: mocks.hash, compare: vi.fn() } }));

import { POST } from './route';

const adminUser = {
  id: 1,
  username: 'admin',
  nickname: '管理员',
  role: 'ADMIN' as const,
  avatarColor: 'amber',
  isActive: true,
  deviceToken: 't'.repeat(64),
};

function postReq(body: unknown) {
  return new NextRequest('http://localhost/api/users', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/users', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset();
    mocks.query.mockReset();
    mocks.generateToken.mockReset();
    mocks.hash.mockReset();
    mocks.getCurrentUser.mockResolvedValue(adminUser);
    mocks.generateToken.mockReturnValue('genhex123456');
    mocks.hash.mockResolvedValue('$2a$10$newhash');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('非管理员不能创建玩家账号', async () => {
    mocks.getCurrentUser.mockResolvedValue({ ...adminUser, role: 'PLAYER' });

    const res = await POST(postReq({ nickname: '玩家一' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('isActive 传非布尔值返回 400，不进入查重', async () => {
    const res = await POST(postReq({ nickname: '玩家一', isActive: 'false' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'isActive 参数无效' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('普通玩家仅填名称即可创建：同步写入 username 与 nickname、哈希落空串且不调 bcrypt', async () => {
    mocks.hash.mockClear();
    mocks.query.mockImplementation((sql: string) => {
      if (sql.includes('LOWER(username)')) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      return Promise.resolve({
        rows: [
          {
            id: 5,
            username: '玩家一',
            nickname: '玩家一',
            role: 'PLAYER',
            avatar_color: 'red',
            is_active: true,
            created_at: '2026-10-31T00:00:00Z',
          },
        ],
        rowCount: 1,
      });
    });

    const res = await POST(postReq({ nickname: '玩家一' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.user.bindToken).toBeUndefined();
    expect(body.user.username).toBe('玩家一');
    expect(body.user.nickname).toBe('玩家一');
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'), [
      '玩家一',
      '玩家一',
      '',
      'PLAYER',
      'red',
      true,
    ]);
  });

  it('未填玩家名称返回 400', async () => {
    const res = await POST(postReq({ nickname: '   ', role: 'ADMIN' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '玩家名称不能为空' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('玩家名称已存在返回 409', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

    const res = await POST(postReq({ nickname: '老张' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: '玩家名称 "老张" 已存在' });
  });

  it('管理员初始密码过短返回 400，不进入查重', async () => {
    const res = await POST(postReq({ nickname: '副管', role: 'ADMIN', password: 'abc' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '初始密码长度至少为 4 位' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('role 传非法值返回 400，不进入查重', async () => {
    const res = await POST(postReq({ nickname: '玩家二', role: 'GUEST' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'role 参数无效' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('不传 role 时默认按普通玩家创建', async () => {
    mocks.query.mockImplementation((sql: string) => {
      if (sql.includes('LOWER(username)')) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      return Promise.resolve({
        rows: [
          {
            id: 6,
            username: '玩家二',
            nickname: '玩家二',
            role: 'PLAYER',
            avatar_color: 'red',
            is_active: true,
            created_at: '2026-10-31T00:00:00Z',
          },
        ],
        rowCount: 1,
      });
    });

    const res = await POST(postReq({ nickname: '玩家二' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(201);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'), [
      '玩家二',
      '玩家二',
      '',
      'PLAYER',
      'red',
      true,
    ]);
  });

  it('创建临时玩家：role=TEMP_PLAYER 原样入库，不设密码哈希', async () => {
    mocks.hash.mockClear();
    mocks.query.mockImplementation((sql: string) => {
      if (sql.includes('LOWER(username)')) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      return Promise.resolve({
        rows: [
          {
            id: 7,
            username: '临时玩家',
            nickname: '临时玩家',
            role: 'TEMP_PLAYER',
            avatar_color: 'red',
            is_active: true,
            created_at: '2026-10-31T00:00:00Z',
          },
        ],
        rowCount: 1,
      });
    });

    const res = await POST(
      postReq({
        nickname: '临时玩家',
        password: 'abc12345',
        role: 'TEMP_PLAYER',
      }),
      { params: Promise.resolve({}) },
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.user.role).toBe('TEMP_PLAYER');
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'), [
      '临时玩家',
      '临时玩家',
      '',
      'TEMP_PLAYER',
      'red',
      true,
    ]);
  });

  it('创建管理员账号：中文名称同步写入 username/nickname，对初始密码哈希并成功入库', async () => {
    mocks.query.mockImplementation((sql: string) => {
      if (sql.includes('LOWER(username)')) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      return Promise.resolve({
        rows: [
          {
            id: 9,
            username: '副管理员',
            nickname: '副管理员',
            role: 'ADMIN',
            avatar_color: 'amber',
            is_active: true,
            created_at: '2026-10-31T00:00:00Z',
          },
        ],
        rowCount: 1,
      });
    });

    const res = await POST(postReq({ nickname: '副管理员', password: 'abc12345', role: 'ADMIN' }), {
      params: Promise.resolve({}),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.user.bindToken).toBeUndefined();
    expect(body.user.isActive).toBe(true);
    expect(body.user.username).toBe('副管理员');
    expect(body.user.nickname).toBe('副管理员');
    expect(mocks.hash).toHaveBeenCalledWith('abc12345', 10);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'), [
      '副管理员',
      '副管理员',
      '$2a$10$newhash',
      'ADMIN',
      'red',
      true,
    ]);
  });
});
