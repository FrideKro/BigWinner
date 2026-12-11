// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isSiteHidden: vi.fn(),
  getCurrentUser: vi.fn(),
}));

vi.mock('@/app/api/_lib/shared', () => ({
  isSiteHidden: mocks.isSiteHidden,
}));
vi.mock('@/lib/auth', () => ({
  getCurrentUser: mocks.getCurrentUser,
}));

import { serveGuardedSiteAsset } from './siteAssets';

const adminUser = {
  id: 1,
  username: 'admin',
  nickname: '管理员',
  role: 'ADMIN' as const,
  avatarColor: 'amber',
  isActive: true,
  deviceToken: 't'.repeat(64),
};

describe('serveGuardedSiteAsset', () => {
  beforeEach(() => {
    mocks.isSiteHidden.mockReset();
    mocks.getCurrentUser.mockReset();
  });

  it('未开启隐藏站点时公开返回 manifest.json 与图标', async () => {
    mocks.isSiteHidden.mockResolvedValue(false);

    const manifestRes = await serveGuardedSiteAsset('manifest.json');
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');
    expect(manifestRes.headers.get('cache-control')).toBe('no-cache');
    expect(manifestRes.headers.get('vary')).toBe('Cookie');
    const manifestBody = await manifestRes.text();
    expect(manifestBody).toContain('大赢家');
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();

    const iconRes = await serveGuardedSiteAsset('icon.svg');
    expect(iconRes.status).toBe(200);
    expect(iconRes.headers.get('content-type')).toContain('image/svg+xml');
  });

  it('开启隐藏站点后未登录访客访问清单与图标一律返回 404', async () => {
    mocks.isSiteHidden.mockResolvedValue(true);
    mocks.getCurrentUser.mockResolvedValue(null);

    for (const key of [
      'manifest.json',
      'icon.svg',
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-512.png',
    ] as const) {
      const res = await serveGuardedSiteAsset(key);
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('vary')).toBe('Cookie');
    }
  });

  it('开启隐藏站点后已登录管理员可正常读取清单与图标且响应标记为 private, no-store', async () => {
    mocks.isSiteHidden.mockResolvedValue(true);
    mocks.getCurrentUser.mockResolvedValue(adminUser);

    const res = await serveGuardedSiteAsset('manifest.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('vary')).toBe('Cookie');
    expect(await res.text()).toContain('大赢家');
  });
});
