import { serveGuardedSiteAsset } from '@/lib/siteAssets';

export const dynamic = 'force-dynamic';

export async function GET() {
  return serveGuardedSiteAsset('apple-touch-icon.png');
}
