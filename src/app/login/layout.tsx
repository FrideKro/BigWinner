import type { Metadata, Viewport } from 'next';
import { isSiteHidden } from '@/app/api/_lib/shared';

export const dynamic = 'force-dynamic';

export const viewport: Viewport = {
  themeColor: '#020617',
};

export async function generateMetadata(): Promise<Metadata> {
  let hideSite = false;
  if (process.env.NEXT_PHASE !== 'phase-production-build') {
    try {
      hideSite = await isSiteHidden();
    } catch {
      hideSite = false;
    }
  }

  return {
    title: hideSite ? '' : '登录',
    description: null,
    manifest: null,
    icons: null,
    appleWebApp: null,
    robots: { index: false, follow: false },
  };
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
