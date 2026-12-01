import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchHotList, isHotListId } from '@/lib/douban-weekly';

export const runtime = 'nodejs';

/** 影视热榜（经 60s API 免 key）：豆瓣五个周榜 + 百度热播剧，服务端转发 + 缓存 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const id = new URL(req.url).searchParams.get('id') || '';
  if (!isHotListId(id)) {
    return NextResponse.json({ error: `未知榜单: ${id.slice(0, 30)}` }, { status: 400 });
  }

  try {
    const items = await fetchHotList(id);
    // 不做共享边缘缓存：本接口靠 ?id= 区分榜单，共享缓存一旦串键会把同一份榜单
    // 发给所有 id（2026-12-01 榜单页各分区数据相同事故）。服务端已有 1 小时内存
    // 缓存兜底上游压力，这里显式 private, no-store，杜绝 CDN/代理按路径串缓存。
    return NextResponse.json(
      { items },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '榜单获取失败' },
      { status: 502 }
    );
  }
}
