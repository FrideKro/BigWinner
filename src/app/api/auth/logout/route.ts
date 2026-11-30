import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { query } from '@/lib/db';
import { clearDeviceCookie, DEVICE_COOKIE_NAME, hashToken } from '@/lib/auth';

export async function POST() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(DEVICE_COOKIE_NAME)?.value;

    if (token) {
      // 库中存的是 Token 哈希，删除前先做同样哈希
      await query(`DELETE FROM user_devices WHERE device_token = $1`, [hashToken(token)]);
    }

    const res = NextResponse.json({ ok: true });
    clearDeviceCookie(res);
    return res;
  } catch (error) {
    console.error('Logout error:', error);
    return NextResponse.json({ error: '退出失败' }, { status: 500 });
  }
}
