import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppShell } from '@/components/AppShell';
import { getCurrentUser } from '@/lib/auth';
import { isSiteHidden } from '@/app/api/_lib/shared';

export const dynamic = 'force-dynamic';

const FULL_METADATA: Metadata = {
  title: '大赢家 - 好友娱乐战绩与房费记账',
  description: '好友娱乐战绩与房费记账系统，红赢绿输，智能配平与战报分享',
  manifest: '/manifest.json',
  icons: {
    icon: '/icon.svg',
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '大赢家',
  },
};

const STEALTH_METADATA: Metadata = {
  title: '',
  description: null,
  manifest: null,
  icons: null,
  appleWebApp: null,
  robots: { index: false, follow: false },
};

async function resolveStealthState(): Promise<{ hideSite: boolean; stealth: boolean }> {
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return { hideSite: false, stealth: false };
  }
  try {
    const hideSite = await isSiteHidden();
    if (!hideSite) {
      return { hideSite: false, stealth: false };
    }
    const user = await getCurrentUser();
    return { hideSite: true, stealth: !user };
  } catch {
    return { hideSite: false, stealth: false };
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const { stealth } = await resolveStealthState();
  return stealth ? STEALTH_METADATA : FULL_METADATA;
}

export async function generateViewport(): Promise<Viewport> {
  const { stealth } = await resolveStealthState();
  return {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    themeColor: stealth ? '#020617' : '#f6f5f2',
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { hideSite, stealth } = await resolveStealthState();

  return (
    <html lang="zh-CN">
      <head>{!stealth && <meta name="mobile-web-app-capable" content="yes" />}</head>
      <body className="antialiased min-h-dvh bg-[#e8ebf0] selection:bg-amber-200/60">
        <AppShell initialHideSite={hideSite} initialStealth={stealth}>
          {children}
        </AppShell>
      </body>
    </html>
  );
}
