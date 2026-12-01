'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { SiteFooter } from '@/components/site-footer';
import { Shelf, ShelfSkeleton, SHELF_ITEM_CLASS } from '@/components/shelf';
import { DoubanCard } from '@/components/video-card';
import { EmptyState } from '@/components/states';
import { HOT_LISTS } from '@/components/douban-section';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';

/**
 * 榜单独立页：数据全部来自现有热榜接口（豆瓣五大周榜 + 百度热播剧），
 * 与首页「影视热榜」模式同一份缓存；每榜一行 shelf，卡片带名次。
 * 点卡片回首页发起搜索（与首页推荐卡同一行为）。
 */
export default function ChartsPage() {
  const router = useRouter();
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const pick = (title: string) => router.push(`/?s=${encodeURIComponent(title)}`);

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-10 py-8 page-enter">
        <header className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-content">排行榜</h1>
          <p className="mt-2 text-sm text-muted">豆瓣周榜与百度热播，数据实时来自榜单接口。</p>
        </header>

        {!doubanEnabled ? (
          <EmptyState
            icon="chart"
            title="榜单已关闭"
            description="在设置中开启「豆瓣推荐」后，这里会展示各大榜单。"
            className="!py-16"
          />
        ) : (
          HOT_LISTS.map((list) => (
            <ChartShelf key={list.id} listId={list.id} label={list.label} onPick={pick} />
          ))
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function ChartShelf({
  listId,
  label,
  onPick,
}: {
  listId: string;
  label: string;
  onPick: (title: string) => void;
}) {
  const query = useQuery({
    queryKey: ['hot-list', listId],
    queryFn: ({ signal }) => api.hotList(listId, signal),
  });
  const items = query.data?.items ?? [];

  if (query.isLoading) {
    return (
      <section aria-label={label} className="mb-10 sm:mb-12">
        <h2 className="text-[22px] sm:text-[28px] font-bold leading-tight text-content mb-3.5">{label}</h2>
        <ShelfSkeleton />
      </section>
    );
  }
  if (query.isError) {
    return (
      <div className="text-sm text-faint py-6">
        <p>
          {label}加载失败
          <button className="btn-ghost btn-sm ml-3" onClick={() => void query.refetch()}>
            重试
          </button>
        </p>
      </div>
    );
  }
  if (items.length === 0) return null;

  return (
    <Shelf title={label}>
      {items.map((item, i) => (
        <div key={item.id} className={SHELF_ITEM_CLASS}>
          <DoubanCard item={item} rank={i + 1} onClick={() => onPick(item.title)} />
        </div>
      ))}
    </Shelf>
  );
}
