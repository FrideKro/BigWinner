// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  query: vi.fn(),
  generateToken: vi.fn(),
  generateRandomPassword: vi.fn(),
  hash: vi.fn(),
  hashToken: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  getCurrentUser: mocks.getCurrentUser,
  hashToken: mocks.hashToken,
  generateRandomPassword: mocks.generateRandomPassword,
}));
vi.mock('@/lib/db', () => ({
  query: mocks.query,
  generateToken: mocks.generateToken,
  withTransaction: (fn: (client: { query: typeof mocks.query }) => Promise<unknown>) =>
    fn({ query: mocks.query }),
}));
vi.mock('bcryptjs', () => ({ default: { hash: mocks.hash, compare: vi.fn() } }));

import { PATCH } from './route';

const adminUser = {
  id: 1,
  username: 'admin',
  nickname: '管理员',
  role: 'ADMIN' as const,
  avatarColor: 'amber',
  isActive: true,
  deviceToken: 't'.repeat(64),
};

function patchReq(id: number, body: unknown) {
  return new NextRequest(`http://localhost/api/users/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function callPatch(id: number, body: unknown) {
  return PATCH(patchReq(id, body), { params: Promise.resolve({ id: String(id) }) });
}

// 按 SQL 片段分发 mock 结果（匹配顺序即优先级， Specific 在前）
function mockSql(routes: Array<{ match: RegExp; result: unknown }>) {
  mocks.query.mockImplementation((sql: string) => {
    const hit = routes.find((r) => r.match.test(sql));
    if (!hit) throw new Error(`未预期的 SQL: ${sql}`);
    return Promise.resolve(
      typeof hit.result === 'function' ? (hit.result as () => unknown)() : hit.result,
    );
  });
}

function currentUserRow(id = 2, role: 'ADMIN' | 'PLAYER' | 'TEMP_PLAYER' = 'PLAYER') {
  return { rows: [{ id, role }], rowCount: 1 };
}

function updatedUserRow(overrides: Record<string, unknown> = {}) {
  return {
    rows: [
      {
        id: 2,
        username: 'player2',
        nickname: '玩家二号',
        role: 'PLAYER',
        avatar_color: 'red',
        avatar_version: 0,
        is_active: true,
        created_at: '2026-01-01T00:00:00Z',
        ...overrides,
      },
    ],
    rowCount: 1,
  };
}

describe('PATCH /api/users/[id]', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset();
    mocks.query.mockReset();
    mocks.generateToken.mockReset();
    mocks.generateRandomPassword.mockReset();
    mocks.hash.mockReset();
    mocks.hashToken.mockReset();
    mocks.getCurrentUser.mockResolvedValue(adminUser);
    mocks.generateRandomPassword.mockReturnValue('Xy7kPq2mNv4R');
    mocks.hashToken.mockReturnValue('hashed-current-token');
    mocks.hash.mockResolvedValue('$2a$10$newhash');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('非管理员不能修改玩家账号', async () => {
    mocks.getCurrentUser.mockResolvedValue({ ...adminUser, role: 'PLAYER' });

    const res = await callPatch(2, { nickname: '改名' });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: '仅管理员可修改玩家账号' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('停用唯一「启用中」的管理员被拒绝（防管理入口全灭）', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(1, 'ADMIN') },
      { match: /WHERE role = 'ADMIN' FOR UPDATE/, result: { rows: [], rowCount: 0 } },
      { match: /is_active = TRUE AND id != \$1/, result: { rows: [{ count: '0' }], rowCount: 1 } },
    ]);

    const res = await callPatch(1, { isActive: false });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '必须保留至少一位启用中的管理员，无法停用' });
  });

  it('存在另一位启用中的管理员时停用成功', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'PLAYER') },
      { match: /WHERE role = 'ADMIN' FOR UPDATE/, result: { rows: [], rowCount: 0 } },
      { match: /is_active = TRUE AND id != \$1/, result: { rows: [{ count: '1' }], rowCount: 1 } },
      { match: /SET username = COALESCE/, result: updatedUserRow({ is_active: false }) },
    ]);

    const res = await callPatch(2, { isActive: false });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.isActive).toBe(false);
  });

  it('降级最后一位管理员仍被拒绝（回归守卫）', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(1, 'ADMIN') },
      { match: /WHERE role = 'ADMIN' FOR UPDATE/, result: { rows: [], rowCount: 0 } },
      {
        match: /role = 'ADMIN' AND is_active = TRUE AND id != \$1/,
        result: { rows: [{ count: '0' }], rowCount: 1 },
      },
    ]);

    const res = await callPatch(1, { role: 'PLAYER' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '系统中必须保留至少一位启用中的管理员，无法降级' });
  });

  it('另一管理员已停用时，降级当前唯一启用管理员返回 400', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(1, 'ADMIN') },
      { match: /WHERE role = 'ADMIN' FOR UPDATE/, result: { rows: [], rowCount: 0 } },
      {
        match: /role = 'ADMIN' AND is_active = TRUE AND id != \$1/,
        result: { rows: [{ count: '0' }], rowCount: 1 },
      },
    ]);

    const res = await callPatch(1, { role: 'PLAYER' });

    expect(res.status).toBe(400);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("role = 'ADMIN' AND is_active = TRUE AND id != $1"),
      [1],
    );
  });

  it('把最后一位管理员改为临时玩家同样被拒绝（TEMP_PLAYER 属降级）', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(1, 'ADMIN') },
      { match: /WHERE role = 'ADMIN' FOR UPDATE/, result: { rows: [], rowCount: 0 } },
      {
        match: /role = 'ADMIN' AND is_active = TRUE AND id != \$1/,
        result: { rows: [{ count: '0' }], rowCount: 1 },
      },
    ]);

    const res = await callPatch(1, { role: 'TEMP_PLAYER' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '系统中必须保留至少一位启用中的管理员，无法降级' });
  });

  it('存在另一位管理员时，降级管理员会清空其密码与设备会话', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'ADMIN') },
      { match: /WHERE role = 'ADMIN' FOR UPDATE/, result: { rows: [], rowCount: 0 } },
      {
        match: /role = 'ADMIN' AND is_active = TRUE AND id != \$1/,
        result: { rows: [{ count: '1' }], rowCount: 1 },
      },
      { match: /SET password_hash = ''/, result: { rows: [], rowCount: 1 } },
      { match: /DELETE FROM user_devices WHERE user_id = \$1$/, result: { rows: [], rowCount: 1 } },
      { match: /SET username = COALESCE/, result: updatedUserRow({ role: 'PLAYER' }) },
    ]);

    const res = await callPatch(2, { role: 'PLAYER' });

    expect(res.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("SET password_hash = ''"),
      [2],
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM user_devices WHERE user_id = \$1$/),
      [2],
    );
  });

  it('role 传非法值返回 400，不进入事务', async () => {
    const res = await callPatch(2, { role: 'GUEST' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'role 参数无效' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('改为临时玩家成功：照常入库且无需管理员数量校验', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'PLAYER') },
      { match: /SET username = COALESCE/, result: updatedUserRow({ role: 'TEMP_PLAYER' }) },
    ]);

    const res = await callPatch(2, { role: 'TEMP_PLAYER' });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: { role: 'TEMP_PLAYER' } });
  });

  it('对非管理员账号请求 resetPassword 返回 400', async () => {
    mockSql([{ match: /SELECT id, role FROM users/, result: currentUserRow(2, 'PLAYER') }]);

    const res = await callPatch(2, { resetPassword: true });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '仅管理员账号支持设置或重置密码' });
  });

  it('管理员重置自己的密码保留当前设备会话，避免自登出', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(1, 'ADMIN') },
      { match: /UPDATE users SET password_hash/, result: { rows: [], rowCount: 1 } },
      {
        match: /device_token <> \$2/,
        result: { rows: [], rowCount: 0 },
      },
      { match: /SET username = COALESCE/, result: updatedUserRow({ id: 1, role: 'ADMIN' }) },
    ]);

    const res = await callPatch(1, { password: 'newpass123' });

    expect(res.status).toBe(200);
    expect((await res.json()).user.bindToken).toBeUndefined();
    // 保留当前设备：仅删除 device_token 不同于当前会话的设备
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('device_token <> $2'), [
      1,
      'hashed-current-token',
    ]);
  });

  it('重置另一位管理员密码则下线其全部设备', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'ADMIN') },
      { match: /UPDATE users SET password_hash/, result: { rows: [], rowCount: 1 } },
      { match: /DELETE FROM user_devices WHERE user_id = \$1$/, result: { rows: [], rowCount: 2 } },
      { match: /SET username = COALESCE/, result: updatedUserRow({ role: 'ADMIN' }) },
    ]);

    const res = await callPatch(2, { password: 'newpass123' });

    expect(res.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM user_devices WHERE user_id = \$1$/),
      [2],
    );
  });

  it('resetPassword=true 时服务端为管理员生成随机密码，仅在响应中返回一次并下线其设备', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'ADMIN') },
      { match: /UPDATE users SET password_hash/, result: { rows: [], rowCount: 1 } },
      { match: /DELETE FROM user_devices WHERE user_id = \$1$/, result: { rows: [], rowCount: 2 } },
      { match: /SET username = COALESCE/, result: updatedUserRow({ role: 'ADMIN' }) },
    ]);

    const res = await callPatch(2, { resetPassword: true });

    expect(res.status).toBe(200);
    const body = await res.json();
    // 随机密码只在重置响应里出现一次，且哈希的是生成值而非任何客户端传值
    expect(body.newPassword).toBe('Xy7kPq2mNv4R');
    expect(mocks.generateRandomPassword).toHaveBeenCalledTimes(1);
    expect(mocks.hash).toHaveBeenCalledWith('Xy7kPq2mNv4R', 10);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM user_devices WHERE user_id = \$1$/),
      [2],
    );
  });

  it('resetPassword 传非布尔值返回 400，不进入事务', async () => {
    const res = await callPatch(2, { resetPassword: 'yes' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'resetPassword 参数无效' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('路径 id 非纯数字返回 400（严格解析，不截断 "2abc"）', async () => {
    const res = await PATCH(patchReq('2abc' as unknown as number, { nickname: '改名' }), {
      params: Promise.resolve({ id: '2abc' }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '无效的玩家 ID' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('管理员为玩家设置头像图片：显式 SET avatar_image 并递增版本号', async () => {
    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQ';
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'PLAYER') },
      { match: /SET avatar_image = \$1/, result: { rows: [], rowCount: 1 } },
      {
        match: /SET username = COALESCE/,
        result: updatedUserRow({ avatar_version: 3 }),
      },
    ]);

    const res = await callPatch(2, { avatarImage: dataUrl });

    expect(res.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('SET avatar_image = $1, avatar_version = avatar_version + 1'),
      [dataUrl, 2],
    );
    // 响应只回传版本号，data URL 由客户端按需拉取
    const body = await res.json();
    expect(body.user.avatarVersion).toBe(3);
  });

  it('管理员清除玩家头像图片（avatarImage 传 null）', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'PLAYER') },
      { match: /SET avatar_image = \$1/, result: { rows: [], rowCount: 1 } },
      { match: /SET username = COALESCE/, result: updatedUserRow() },
    ]);

    const res = await callPatch(2, { avatarImage: null });

    expect(res.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('SET avatar_image = $1, avatar_version = avatar_version + 1'),
      [null, 2],
    );
  });

  it('头像图片非法返回 400，不进入事务', async () => {
    const res = await callPatch(2, { avatarImage: 'data:image/svg+xml;base64,QQ==' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '头像图片无效或过大，请重新选择' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('目标玩家不存在返回 404', async () => {
    mockSql([{ match: /SELECT id, role FROM users/, result: { rows: [], rowCount: 0 } }]);

    const res = await callPatch(999, { nickname: '不存在' });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: '玩家不存在' });
  });

  it('用户名被占用返回 409', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'ADMIN') },
      {
        match: /LOWER\(username\) = LOWER\(\$1\) AND id != \$2/,
        result: { rows: [{ id: 3 }], rowCount: 1 },
      },
    ]);

    const res = await callPatch(2, { username: 'taken' });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: '登录账号 "taken" 已被占用' });
  });

  it('并发改名撞唯一索引（23505）转换为 409 而非 500', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'ADMIN') },
      {
        match: /LOWER\(username\) = LOWER\(\$1\) AND id != \$2/,
        result: { rows: [], rowCount: 0 },
      },
      {
        match: /SET username = COALESCE/,
        result: () => {
          const error = new Error('duplicate key value violates unique constraint');
          (error as { code?: string }).code = '23505';
          throw error;
        },
      },
    ]);

    const res = await callPatch(2, { username: 'race' });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: '登录账号 "race" 已被占用' });
  });

  it('isActive 传非布尔值返回 400，不进入事务', async () => {
    const res = await callPatch(2, { isActive: 'false' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'isActive 参数无效' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('单独传 revokeDevices 也下线目标账号全部设备', async () => {
    mockSql([
      { match: /SELECT id, role FROM users/, result: currentUserRow(2, 'ADMIN') },
      { match: /DELETE FROM user_devices WHERE user_id = \$1$/, result: { rows: [], rowCount: 1 } },
      { match: /SET username = COALESCE/, result: updatedUserRow({ role: 'ADMIN' }) },
    ]);

    const res = await callPatch(2, { revokeDevices: true });

    expect(res.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM user_devices WHERE user_id = \$1$/),
      [2],
    );
  });
});
