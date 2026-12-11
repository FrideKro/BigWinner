// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  query: vi.fn(),
  getSystemSettings: vi.fn(),
  invalidateSystemSettingsCache: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock('@/lib/db', () => ({
  query: mocks.query,
  withTransaction: (fn: (client: { query: typeof mocks.query }) => Promise<unknown>) =>
    fn({ query: mocks.query }),
}));
vi.mock('../_lib/shared', () => ({
  getSystemSettings: mocks.getSystemSettings,
  invalidateSystemSettingsCache: mocks.invalidateSystemSettingsCache,
}));

import { GET, PUT } from './route';

const adminUser = {
  id: 1,
  username: 'admin',
  nickname: '管理员',
  role: 'ADMIN' as const,
  avatarColor: 'amber',
  isActive: true,
  deviceToken: 't'.repeat(64),
};

function settingsReq() {
  return new NextRequest('http://localhost/api/settings');
}

function putReq(body: unknown) {
  return new NextRequest('http://localhost/api/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function callPut(body: unknown) {
  return PUT(putReq(body), { params: Promise.resolve({}) });
}

describe('/api/settings', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset();
    mocks.query.mockReset();
    mocks.getSystemSettings.mockReset();
    mocks.invalidateSystemSettingsCache.mockReset();
    mocks.getCurrentUser.mockResolvedValue(adminUser);
    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });
    mocks.getSystemSettings.mockResolvedValue({
      defaultRoomFee: 100,
      hideSite: false,
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('GET 返回默认房费与隐藏站点状态', async () => {
    const res = await GET(settingsReq(), { params: Promise.resolve({}) });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ defaultRoomFee: 100, hideSite: false });
  });

  it('PUT 更新默认房费并使系统设置缓存失效', async () => {
    const res = await callPut({ defaultRoomFee: 50 });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ defaultRoomFee: 50, hideSite: false });
    expect(mocks.invalidateSystemSettingsCache).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('default_room_fee'), ['50']);
  });

  it('PUT 支持单独切换隐藏站点开关', async () => {
    const res = await callPut({ hideSite: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ defaultRoomFee: 100, hideSite: true });
    expect(mocks.invalidateSystemSettingsCache).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('hide_site'), ['true']);
  });

  it('PUT 拒绝非布尔类型的 hideSite', async () => {
    const res = await callPut({ hideSite: 'true' });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '隐藏站点设置必须为布尔值' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('PUT 拒绝负数房费', async () => {
    const res = await callPut({ defaultRoomFee: -1 });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '默认每场房费必须为非负整数' });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('PUT 拒绝空更新', async () => {
    const res = await callPut({});

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: '没有需要保存的设置' });
  });

  it('非管理员不能修改设置', async () => {
    mocks.getCurrentUser.mockResolvedValue({ ...adminUser, role: 'PLAYER' });

    const res = await callPut({ defaultRoomFee: 50 });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: '仅管理员可修改系统设置' });
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
