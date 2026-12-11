import { NextResponse } from 'next/server';
import { isSiteHidden } from '@/app/api/_lib/shared';

export const dynamic = 'force-dynamic';

export async function GET() {
  const hidden = await isSiteHidden();
  if (!hidden) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  }

  return new NextResponse('User-agent: *\nDisallow: /\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}
