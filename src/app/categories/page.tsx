'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { DetailModal } from '@/components/detail-modal';
import { AggregatedCard, type AggregatedGroup } from '@/components/video-card';
import { aggregateResults } from '@/lib/aggregate';
import { UNIFIED_CATEGORIES, type CategoryKind } from '@/lib/categories';
import { api } from '@/lib/client-api';
import { isInDisabledSubscription, isSourceDisabled, resolveSource, useAppStore } from '@/lib/store';
import type { SearchResultItem } from '@/lib/types';
import { cn, validateSourceUrl } from '@/lib/utils';
import { EmptyState } from '@/components/states';

/**
 * 分类浏览：按统一题材（剧情/喜剧/动作…）聚合各点播源的 CMS 分类列表。
 * 各源分类命名不一，服务端做关键词映射（lib/categories）；匹配不到的源跳过，
 * 单源失败不影响整体。结果走与搜索相同的同名聚合卡片 → 详情 → 选源 → 播放流程。
 */

const KIND_OPTIONS: { id: CategoryKind; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'movie', label: '电影' },
  { id: 'tv', label: '电视剧' },
];

export default function CategoriesPage() {
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const sourceHealth = useAppStore((s) => s.sourceHealth);
  const subscriptions = useAppStore((s) => s.subscriptions);

  const [categoryId, setCategoryId] = useState(UNIFIED_CATEGORIES[0].id);
  const [kind, setKind] = useState<CategoryKind>('all');
  const [detailItem, setDetailItem] = useState<SearchResultItem | null>(null);
  const [detailGroup, setDetailGroup] = useState<AggregatedGroup | null>(null);

  // 与首页搜索同一套源选择口径：去重、有效地址、排除停用源与已关闭订阅的源
  const selectedSources = useMemo(() => {
    const seen = new Set<string>();
    return selectedKeys
      .map((key) => resolveSource({ customAPIs, envSources }, key))
      .filter((s): s is NonNullable<typeof s> => {
        if (!s || !validateSourceUrl(s.url) || seen.has(s.key)) return false;
        seen.add(s.key);
        return true;
      })
      .filter((s) => !isSourceDisabled({ sourceHealth }, s.key))
      .filter((s) => !isInDisabledSubscription({ subscriptions }, s.key));
  }, [customAPIs, envSources, selectedKeys, sourceHealth, subscriptions]);

  const sourceName = (key: string) =>
    customAPIs.find((a) => a.key === key)?.name ??
    envSources.find((a) => a.key === key)?.name ??
    key;

  const query = useInfiniteQuery({
    queryKey: ['category', categoryId, kind, selectedKeys, yellowFilter],
    queryFn: ({ pageParam, signal }) =>
      api.category(categoryId, kind, pageParam, selectedSources, yellowFilter, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    enabled: selectedSources.length > 0,
    staleTime: 60_000,
  });

  const list = useMemo(
    () => query.data?.pages.flatMap((p) => p.list) ?? [],
    [query.data]
  );
  // 跨页同名聚合：分页追加的结果与已有结果一起重新分组，不丢任何来源
  const groups = useMemo(() => aggregateResults(list), [list]);
  const failures = query.data?.pages[0]?.failures ?? [];
  const activeCategory = UNIFIED_CATEGORIES.find((c) => c.id === categoryId);

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-10 py-8 page-enter">
        <header className="mb-6">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-content">分类浏览</h1>
          <p className="mt-2 text-sm text-muted">
            按题材从你勾选的 {selectedSources.length} 个点播源里找片，各源分类命名不同、已做统一映射。
          </p>
        </header>

        {/* 题材胶囊 + 类型切换 */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {UNIFIED_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={c.id === categoryId}
              className={cn(
                'px-3.5 py-1.5 rounded-full text-sm border transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                c.id === categoryId
                  ? 'border-accent bg-accent/15 text-accent font-medium'
                  : 'border-line bg-chip text-muted hover:bg-hover hover:text-content'
              )}
              onClick={() => setCategoryId(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 mb-6">
          <div className="inline-flex rounded-full border border-line bg-chip p-0.5" role="tablist" aria-label="类型">
            {KIND_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                aria-selected={kind === o.id}
                className={cn(
                  'px-3 py-1 rounded-full text-xs transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                  kind === o.id ? 'bg-accent text-white font-medium' : 'text-muted hover:text-content'
                )}
                onClick={() => setKind(o.id)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {query.data && (
            <span className="text-xs text-faint">
              {activeCategory?.label}
              {kind !== 'all' ? ` · ${KIND_OPTIONS.find((o) => o.id === kind)?.label}` : ''}：
              {groups.length} 部影片 · {list.length} 条结果
            </span>
          )}
        </div>

        {failures.length > 0 && (
          <div className="mb-3 text-xs bg-chip rounded-lg px-3 py-2 flex flex-wrap gap-x-3 gap-y-1">
            <span className="text-faint">部分点播源请求失败：</span>
            {failures.map((f) => (
              <span key={f.sourceKey} className={f.timedOut ? 'text-warning' : 'text-faint'}>
                {f.timedOut ? '⏱' : '✗'} {sourceName(f.sourceKey)}
                {f.timedOut ? ' 超时' : ''}
              </span>
            ))}
          </div>
        )}

        {selectedSources.length === 0 ? (
          <EmptyState
            icon="search"
            title="尚未勾选点播源"
            description="点击右上角「设置」，勾选要参与浏览的点播源后即可按分类找片。"
            className="!py-16"
          />
        ) : query.isLoading ? (
          <ResultsSkeleton />
        ) : query.isError ? (
          <EmptyState
            icon="alert"
            title="分类加载失败"
            description="聚合接口请求失败，请稍后重试。"
            className="!py-16"
          />
        ) : groups.length === 0 ? (
          <EmptyState
            icon="search"
            title={`暂无「${activeCategory?.label ?? ''}」分类的结果`}
            description="你勾选的源里可能没有这个题材的分类，或该分类暂时是空的，换个分类试试。"
            className="!py-16"
          />
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-3 gap-y-6 sm:gap-x-4 items-start">
              {groups.map((group) => (
                <AggregatedCard
                  key={group.key}
                  group={group}
                  sources={selectedSources}
                  onOpen={(item, g) => {
                    setDetailItem(item);
                    setDetailGroup(g);
                  }}
                />
              ))}
            </div>
            {query.hasNextPage && (
              <div className="flex justify-center mt-6">
                <button
                  className="btn-ghost btn-sm"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage ? '加载中...' : '加载更多'}
                </button>
              </div>
            )}
          </>
        )}
      </main>
      <SiteFooter />

      <DetailModal
        item={detailItem}
        alternates={detailGroup?.items}
        onClose={() => {
          setDetailItem(null);
          setDetailGroup(null);
        }}
      />
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-3 gap-y-6 sm:gap-x-4">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i}>
          <div className="aspect-[2/3] rounded-[14px] bg-chip animate-pulse" />
          <div className="pt-2.5 space-y-2">
            <div className="h-4 w-3/4 rounded bg-chip animate-pulse" />
            <div className="h-3 w-1/2 rounded bg-chip animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}
