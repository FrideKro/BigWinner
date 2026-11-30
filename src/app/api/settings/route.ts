import { NextResponse } from 'next/server';
import { withTransaction } from '@/lib/db';
import { withAuth, parseJsonBody } from '../_lib/handler';
import { getSystemSettings, invalidateSystemSettingsCache } from '../_lib/shared';

export const GET = withAuth(
  async () => {
    return NextResponse.json(await getSystemSettings());
  },
  { error: '获取系统设置失败' },
);

export const PUT = withAuth(
  async (req) => {
    const body = await parseJsonBody(req);
    if (body.defaultRoomFee === undefined) {
      return NextResponse.json({ error: '没有需要保存的设置' }, { status: 400 });
    }

    const defaultRoomFee = Number(body.defaultRoomFee);
    if (!Number.isInteger(defaultRoomFee) || defaultRoomFee < 0) {
      return NextResponse.json({ error: '默认每场房费必须为非负整数' }, { status: 400 });
    }
    if (defaultRoomFee > 2147483647) {
      return NextResponse.json(
        { error: '默认每场房费超出系统上限（不超过 2147483647）' },
        { status: 400 },
      );
    }

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES ('default_room_fee', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
        [String(defaultRoomFee)],
      );
    });

    invalidateSystemSettingsCache();

    return NextResponse.json({ defaultRoomFee });
  },
  { admin: '仅管理员可修改系统设置', error: '保存系统设置失败' },
);
