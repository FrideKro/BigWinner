import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { isSiteHidden } from '@/app/api/_lib/shared';

export type GuardedSiteAssetKey =
  'manifest.json' | 'icon.svg' | 'apple-touch-icon.png' | 'icon-192.png' | 'icon-512.png';

const ASSET_CONTENT_TYPES: Record<GuardedSiteAssetKey, string> = {
  'manifest.json': 'application/manifest+json; charset=utf-8',
  'icon.svg': 'image/svg+xml; charset=utf-8',
  'apple-touch-icon.png': 'image/png',
  'icon-192.png': 'image/png',
  'icon-512.png': 'image/png',
};

const assetBufferCache = new Map<GuardedSiteAssetKey, Buffer>();

// 显式字面量路径便于 Next.js standalone 文件追踪（@vercel/nft）完整打包 src/assets/*
function resolveAssetPath(key: GuardedSiteAssetKey): string {
  switch (key) {
    case 'manifest.json':
      return path.join(process.cwd(), 'src', 'assets', 'manifest.json');
    case 'icon.svg':
      return path.join(process.cwd(), 'src', 'assets', 'icon.svg');
    case 'apple-touch-icon.png':
      return path.join(process.cwd(), 'src', 'assets', 'apple-touch-icon.png');
    case 'icon-192.png':
      return path.join(process.cwd(), 'src', 'assets', 'icon-192.png');
    case 'icon-512.png':
      return path.join(process.cwd(), 'src', 'assets', 'icon-512.png');
  }
}

async function readAssetBuffer(key: GuardedSiteAssetKey): Promise<Buffer> {
  const cached = assetBufferCache.get(key);
  if (cached) return cached;
  const buf = await readFile(resolveAssetPath(key));
  assetBufferCache.set(key, buf);
  return buf;
}

/**
 * 站点品牌静态资源（清单与图标）隐身守卫：
 * - 开启「隐藏站点」且未登录：返回 404 + no-store，不暴露站点名称与图标
 * - 开启「隐藏站点」且已登录管理员：返回 200 + private, no-store
 * - 未开启「隐藏站点」：返回 200 + no-cache
 */
export async function serveGuardedSiteAsset(key: GuardedSiteAssetKey): Promise<NextResponse> {
  const hidden = await isSiteHidden();
  const user = hidden ? await getCurrentUser() : null;

  if (hidden && !user) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        Vary: 'Cookie',
      },
    });
  }

  const buf = await readAssetBuffer(key);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': ASSET_CONTENT_TYPES[key],
      'Cache-Control': hidden ? 'private, no-store' : 'no-cache',
      Vary: 'Cookie',
    },
  });
}
