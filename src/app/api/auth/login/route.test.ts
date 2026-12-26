// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  compare: vi.fn(),
  hash: vi.fn(),
  createDeviceSession: vi.fn(),
  setDeviceCookie: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ query: mocks.query }));
vi.mock('bcryptjs', () => ({ default: { compare: mocks.compare, hash: mocks.hash } }));
vi.mock('@/lib/auth', () => ({
  createDeviceSession: mocks.createDeviceSession,
  setDeviceCookie: mocks.setDeviceCookie,
}));

import { clearFailures } from '@/lib/rateLimit';
import { POST } from './route';

function loginReq(username: string, password: string) {
  return new NextRequest('http://localhost/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    rows: [
      {
        id: 1,
        username: 'fride',
        nickname: '花非花',
        password_hash: '$2a$10$hash',
        role: 'ADMIN',
        avatar_color: 'red',
        is_active: true,
        bind_token: 'bind-token',
        ...overrides,
      },
    ],
    rowCount: 1,
  };
}

describe('POST /api/auth/login', () => {
  const prevTrustProxy = process.env.TRUST_PROXY;

  beforeEach(() => {
    process.env.TRUST_PROXY = 'true';
    mocks.query.mockReset();
    mocks.compare.mockReset();
    mocks.createDeviceSession.mockReset();
    mocks.setDeviceCookie.mockReset();
    mocks.createDeviceSession.mockResolvedValue('d'.repeat(64));
    clearFailures('login:ip:lockeduser:');
    clearFailures('login:user:lockeduser');
    clearFailures('login:ip:fride:');
    clearFailures('login:user:fride');
    clearFailures('login:ip:player1:');
    clearFailures('login:user:player1');
    clearFailures('login:ipmap:203.0.113.9');
    clearFailures('login:ipmap:203.0.113.11');
  });

  afterEach(() => {
    if (prevTrustProxy === undefined) {
      delete process.env.TRUST_PROXY;
    } else {
      process.env.TRUST_PROXY = prevTrustProxy;
    }
  });

  it('缺账号或密码返回 400', async () => {
    const res = await POST(loginReq('', 'x'));
    expect(res.status).toBe(400);
  });

  it('非法 JSON 请求体返回 400', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/auth/login', { method: 'POST', body: '{not-json' }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '请求体格式无效' });
  });

  it('用户不存在返回 401 且文案不暴露存在性', async () => {
    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });

    const res = await POST(loginReq('nouser', 'pw'));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: '用户名或密码错误' });
  });

  it('密码错误返回 401 并计入限流', async () => {
    mocks.query.mockResolvedValue(userRow());
    mocks.compare.mockResolvedValue(false);

    const res = await POST(loginReq('badpw', 'wrong'));

    expect(res.status).toBe(401);
    expect(mocks.createDeviceSession).not.toHaveBeenCalled();
  });

  it('超长账号或密码直接返回 401，不进数据库与 bcrypt', async () => {
    const resLongPw = await POST(loginReq('fride', 'p'.repeat(73)));
    expect(resLongPw.status).toBe(401);
    expect(await resLongPw.json()).toEqual({ error: '用户名或密码错误' });

    const resLongUser = await POST(loginReq('u'.repeat(65), '123456'));
    expect(resLongUser.status).toBe(401);

    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.compare).not.toHaveBeenCalled();
  });

  it('管理员登录成功：仅写 HttpOnly Cookie，不在响应体返回 deviceToken', async () => {
    mocks.query.mockResolvedValue(userRow());
    mocks.compare.mockResolvedValue(true);

    const res = await POST(loginReq('fride', 'correct'));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deviceToken).toBeUndefined();
    expect(body.user.nickname).toBe('花非花');
    expect(body.user.bindToken).toBeUndefined();
    expect(mocks.createDeviceSession).toHaveBeenCalledWith(1, '');
    expect(mocks.setDeviceCookie).toHaveBeenCalledTimes(1);
  });

  it('支持中文用户名登录成功', async () => {
    clearFailures('login:ip:老张:');
    clearFailures('login:user:老张');
    mocks.query.mockResolvedValue(userRow({ username: '老张', nickname: '老张' }));
    mocks.compare.mockResolvedValue(true);

    const res = await POST(loginReq('老张', 'correct'));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.username).toBe('老张');
    expect(body.user.nickname).toBe('老张');
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('LOWER(username)'), ['老张']);
  });

  it('非管理员账号禁止登录：比对假哈希后统一返回 401，防角色枚举', async () => {
    mocks.query.mockResolvedValue(userRow({ role: 'PLAYER' }));
    mocks.compare.mockClear();

    const res = await POST(loginReq('player1', 'correct'));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: '用户名或密码错误' });
    expect(mocks.compare).toHaveBeenCalledTimes(1);
    expect(mocks.createDeviceSession).not.toHaveBeenCalled();
  });

  it('已停用账号（密码正确）返回 401 停用提示且不创建会话', async () => {
    mocks.query.mockResolvedValue(userRow({ is_active: false }));
    mocks.compare.mockResolvedValue(true);

    const res = await POST(loginReq('suspended', 'correct'));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: '该账号已停用，请联系管理员' });
    expect(mocks.createDeviceSession).not.toHaveBeenCalled();
  });

  it('未设密码账号任何密码都 401，比对假哈希抹平耗时差', async () => {
    mocks.query.mockResolvedValue(userRow({ role: 'ADMIN', password_hash: '' }));
    mocks.compare.mockClear();

    const res = await POST(loginReq('nopassuser', 'anypassword'));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: '用户名或密码错误' });
    // 不与真实密码哈希比对，但与账号不存在路径一样比对假哈希，防计时侧信道
    expect(mocks.compare).toHaveBeenCalledTimes(1);
    expect(mocks.createDeviceSession).not.toHaveBeenCalled();
  });

  it('同一账号连续失败 5 次后触发 429 限流', async () => {
    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });

    for (let i = 0; i < 5; i += 1) {
      const res = await POST(loginReq('lockeduser', 'wrong'));
      expect(res.status).toBe(401);
    }

    const res = await POST(loginReq('lockeduser', 'wrong'));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toContain('尝试次数过多');
  });

  it('同 IP 跨账号喷洒 30 次后触发纯 IP 限流', async () => {
    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });

    const sprayReq = (username: string) =>
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.9' },
        body: JSON.stringify({ username, password: 'wrong' }),
      });

    // 每个账号各自未达「账号+IP 5 次 / 账号全局 10 次」阈值，唯纯 IP 键累计 30 次锁定
    for (let i = 0; i < 30; i += 1) {
      const res = await POST(sprayReq(`spray${i}`));
      expect(res.status).toBe(401);
    }

    const res = await POST(sprayReq('spray-other'));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error).toContain('尝试次数过多');
  });

  it('同一 IP 上使用合法账号登录成功，不会清零纯 IP 喷洒计数', async () => {
    const reqWithIp = (username: string, password: string) =>
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.11' },
        body: JSON.stringify({ username, password }),
      });

    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });
    for (let i = 0; i < 29; i += 1) {
      expect((await POST(reqWithIp(`spray-keep-${i}`, 'wrong'))).status).toBe(401);
    }

    // 中途用合法账号登录成功一次
    mocks.query.mockResolvedValueOnce(userRow());
    mocks.compare.mockResolvedValueOnce(true);
    expect((await POST(reqWithIp('fride', 'correct'))).status).toBe(200);

    // 第 30 次失败仍按累计触发纯 IP 锁定，不能被清零
    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });
    expect((await POST(reqWithIp('spray-keep-last', 'wrong'))).status).toBe(401);
    expect((await POST(reqWithIp('spray-keep-blocked', 'wrong'))).status).toBe(429);
  });
});
