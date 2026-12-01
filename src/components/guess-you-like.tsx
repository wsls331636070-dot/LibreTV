'use client';

import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useQueries, useQuery } from '@tanstack/react-query';
import { db } from '@/lib/db';
import { api } from '@/lib/client-api';
import { pickRecommendTags } from '@/lib/recommend';
import { resolveSource, useAppStore } from '@/lib/store';
import { normalizeTitleForMatch } from '@/lib/title-match';
import { DoubanCard } from './video-card';

/**
 * 首页「猜你喜欢」：只用用户自己的真实信号——
 * 收藏的分类 + 最近观看条目的分类（详情回读，最多 5 条且走 24h 缓存），
 * 映射到豆瓣标签后取同类热门，并滤掉已经看过/收藏过的。
 * 没有任何信号（新用户）时整块不渲染，不拿默认热门冒充个性化推荐。
 */

const HISTORY_SIGNAL_LIMIT = 5;
const ITEM_LIMIT = 16;

export function GuessYouLike({ onPick }: { onPick: (title: string) => void }) {
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);

  const favorites = useLiveQuery(() => db.favorites.toArray(), []);
  const history = useLiveQuery(() => db.history.orderBy('timestamp').reverse().limit(30).toArray(), []);

  // 最近观看的分类信号：详情回读（react-query 24h 缓存，同一部剧不重复请求）
  const recentHistory = useMemo(() => (history ?? []).slice(0, HISTORY_SIGNAL_LIMIT), [history]);
  const detailQueries = useQueries({
    queries: recentHistory.map((h) => {
      const source = resolveSource({ customAPIs, envSources }, h.sourceKey, { url: h.sourceUrl });
      return {
        queryKey: ['guess-detail', h.sourceKey, h.vodId],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          source ? api.detail(h.vodId, source, signal) : Promise.reject(new Error('no source')),
        enabled: Boolean(source),
        staleTime: 24 * 60 * 60 * 1000,
        gcTime: 24 * 60 * 60 * 1000,
        retry: false,
      };
    }),
  });

  const tags = useMemo(() => {
    const typeNames: string[] = [];
    for (const f of favorites ?? []) if (f.typeName) typeNames.push(f.typeName);
    for (const q of detailQueries) {
      const typeName = q.data?.videoInfo?.typeName;
      if (typeName) typeNames.push(typeName);
    }
    return pickRecommendTags(typeNames, 2);
  }, [favorites, detailQueries]);

  const primary = tags[0];
  const recommendQuery = useQuery({
    queryKey: ['guess-you-like', primary?.type, primary?.tag],
    queryFn: ({ signal }) => api.douban(primary!.type, primary!.tag, 0, 25, signal),
    enabled: doubanEnabled && Boolean(primary),
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  const seenTitles = useMemo(() => {
    const set = new Set<string>();
    for (const h of history ?? []) set.add(normalizeTitleForMatch(h.title));
    for (const f of favorites ?? []) set.add(normalizeTitleForMatch(f.title));
    return set;
  }, [history, favorites]);

  const items = useMemo(
    () =>
      (recommendQuery.data?.items ?? [])
        .filter((item) => !seenTitles.has(normalizeTitleForMatch(item.title)))
        .slice(0, ITEM_LIMIT),
    [recommendQuery.data, seenTitles]
  );

  if (!doubanEnabled || !primary || items.length === 0) return null;

  return (
    <section aria-label="猜你喜欢" className="mb-8">
      <div className="flex items-baseline gap-2 mb-3">
        <h2 className="text-base font-semibold text-content">猜你喜欢</h2>
        <span className="text-xs text-faint">根据你收藏与观看的「{primary.tag}」推荐</span>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
        {items.map((item) => (
          <DoubanCard key={item.id} item={item} onClick={() => onPick(item.title)} />
        ))}
      </div>
    </section>
  );
}
