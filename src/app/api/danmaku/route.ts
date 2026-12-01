import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchDanmaku } from '@/lib/danmaku-server';

export const runtime = 'nodejs';

/**
 * 弹幕：按片名 + 集数（1 起）取弹幕。
 * 数据源：弹弹play（需在 Netlify 配置 DANDANPLAY_APP_ID/DANDANPLAY_APP_SECRET）或 B 站公开弹幕兜底；
 * 都拿不到时返回空数组（comments: []），前端静默无弹幕。
 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const url = new URL(req.url);
  const title = (url.searchParams.get('title') || '').trim().slice(0, 60);
  const episode = Math.max(1, parseInt(url.searchParams.get('episode') || '1', 10) || 1);
  if (!title) return NextResponse.json({ comments: [], source: 'none' });

  const { comments, source } = await fetchDanmaku(title, episode);
  return NextResponse.json({ comments, source });
}
