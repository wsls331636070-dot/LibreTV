import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchDoubanMeta } from '@/lib/douban-meta';

export const runtime = 'nodejs';

/** 元数据增强：按片名查豆瓣评分/年份/简介（免 key 公开接口，服务端缓存 24h） */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const url = new URL(req.url);
  const title = (url.searchParams.get('title') || '').trim().slice(0, 60);
  if (!title) return NextResponse.json({ meta: null });

  const meta = await fetchDoubanMeta(title);
  return NextResponse.json({ meta });
}
