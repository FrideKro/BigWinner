// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isSiteHidden: vi.fn(),
}));

vi.mock('@/app/api/_lib/shared', () => ({
  isSiteHidden: mocks.isSiteHidden,
}));

import { GET } from './route';

describe('GET /robots.txt', () => {
  beforeEach(() => {
    mocks.isSiteHidden.mockReset();
  });

  it('未开启隐藏站点时返回 404', async () => {
    mocks.isSiteHidden.mockResolvedValue(false);

    const res = await GET();
    expect(res.status).toBe(404);
  });

  it('开启隐藏站点时返回禁止所有爬虫索引的 robots.txt', async () => {
    mocks.isSiteHidden.mockResolvedValue(true);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(await res.text()).toBe('User-agent: *\nDisallow: /\n');
  });
});
