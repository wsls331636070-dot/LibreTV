'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { DoubanItem } from '@/lib/types';
import { normalizeDoubanCategories, type DoubanCategory } from '@/lib/douban-categories';
import { mergeRecommendationPages, nextRecommendationOffset, RECOMMEND_PAGE_SIZE } from '@/lib/recommendation-pages';
import { DoubanCard } from './video-card';
import { Shelf, ShelfSkeleton, SHELF_ITEM_CLASS } from './shelf';

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/** 首页推荐区：数据源由设置决定（豆瓣热门 / Bangumi 新番放送 / 影视热榜），二选一展示 */
export function RecommendSection({ onPick }: { onPick: (title: string) => void }) {
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const recommendSource = useAppStore((s) => s.recommendSource);

  if (!doubanEnabled) return null;
  if (recommendSource === 'bangumi') return <BangumiView onPick={onPick} />;
  if (recommendSource === 'hot-list') return <HotListView onPick={onPick} />;
  return <DoubanView onPick={onPick} />;
}

/* —— 首页分类胶囊：全部对应现有豆瓣标签（MOVIE_TAGS / TV_TAGS），不造数据源 —— */

interface HomePill {
  id: string;
  name: string;
  type: 'movie' | 'tv';
  tag: string;
}

const FEATURED_PILLS: HomePill[] = [
  { id: 'movie:热门', name: '热门电影', type: 'movie', tag: '热门' },
  { id: 'tv:热门', name: '热门剧集', type: 'tv', tag: '热门' },
  { id: 'movie:豆瓣高分', name: '豆瓣高分', type: 'movie', tag: '豆瓣高分' },
  { id: 'movie:动画', name: '动画精选', type: 'movie', tag: '动画' },
  { id: 'tv:国产剧', name: '国产剧集', type: 'tv', tag: '国产剧' },
  { id: 'tv:韩剧', name: '韩剧精选', type: 'tv', tag: '韩剧' },
  { id: 'tv:美剧', name: '美剧精选', type: 'tv', tag: '美剧' },
];

/** 其余既有标签随后排列，保证原有浏览能力不缩水 */
const EXTRA_PILLS: HomePill[] = [
  { id: 'movie:最新', name: '最新电影', type: 'movie', tag: '最新' },
  { id: 'movie:经典', name: '经典电影', type: 'movie', tag: '经典' },
  { id: 'movie:冷门佳片', name: '冷门佳片', type: 'movie', tag: '冷门佳片' },
  { id: 'movie:华语', name: '华语电影', type: 'movie', tag: '华语' },
  { id: 'movie:欧美', name: '欧美电影', type: 'movie', tag: '欧美' },
  { id: 'movie:韩国', name: '韩国电影', type: 'movie', tag: '韩国' },
  { id: 'movie:日本', name: '日本电影', type: 'movie', tag: '日本' },
  { id: 'tv:英剧', name: '英剧', type: 'tv', tag: '英剧' },
  { id: 'tv:日剧', name: '日剧', type: 'tv', tag: '日剧' },
  { id: 'tv:港剧', name: '港剧', type: 'tv', tag: '港剧' },
  { id: 'tv:日本动画', name: '日本动画', type: 'tv', tag: '日本动画' },
  { id: 'tv:综艺', name: '综艺', type: 'tv', tag: '综艺' },
  { id: 'tv:纪录片', name: '纪录片', type: 'tv', tag: '纪录片' },
];

const ALL_PILLS: HomePill[] = [...FEATURED_PILLS, ...EXTRA_PILLS];

/**
 * 豆瓣推荐：分类胶囊切换下方 shelf 内容；设置里配置了自定义栏目时改为按栏目切换。
 * 具体分类走无限滚动（横滑接近行尾自动续页）；「全部」展示热门电影 + 热门剧集两行。
 */
function DoubanView({ onPick }: { onPick: (title: string) => void }) {
  const rawCategories = useAppStore((s) => s.doubanCategories);
  // 编辑中的空名称/空标签条目不会进入首页；填完即自动生效
  const categories = useMemo(() => normalizeDoubanCategories(rawCategories), [rawCategories]);
  const custom = categories.length > 0;
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(categories[0]?.id ?? null);
  const [activePillId, setActivePillId] = useState<string>('all');

  // 设置里增删/重排栏目后，保证当前选中项仍然有效（失效则回到第一个）
  useEffect(() => {
    if (!custom) {
      if (activeCategoryId !== null) setActiveCategoryId(null);
      return;
    }
    if (!categories.some((c) => c.id === activeCategoryId)) {
      setActiveCategoryId(categories[0].id);
    }
  }, [custom, categories, activeCategoryId]);

  if (custom) {
    const active: DoubanCategory = categories.find((c) => c.id === activeCategoryId) ?? categories[0];
    return (
      <section aria-label="影视推荐">
        <PillRow>
          {categories.map((c) => (
            <PillButton key={c.id} active={c.id === active.id} onClick={() => setActiveCategoryId(c.id)}>
              {c.name}
            </PillButton>
          ))}
        </PillRow>
        <DoubanShelfInfinite
          key={active.id}
          type={active.type}
          tag={active.tag}
          title={active.name}
          onPick={onPick}
        />
      </section>
    );
  }

  const activePill = ALL_PILLS.find((p) => p.id === activePillId);
  return (
    <section aria-label="影视推荐">
      <PillRow>
        <PillButton active={activePillId === 'all'} onClick={() => setActivePillId('all')}>
          全部
        </PillButton>
        {ALL_PILLS.map((p) => (
          <PillButton key={p.id} active={p.id === activePillId} onClick={() => setActivePillId(p.id)}>
            {p.name}
          </PillButton>
        ))}
      </PillRow>
      {activePillId === 'all' || !activePill ? (
        <>
          <DoubanShelfPreview type="movie" tag="热门" title="热门电影" onPick={onPick} />
          <DoubanShelfPreview type="tv" tag="热门" title="热门剧集" onPick={onPick} />
        </>
      ) : (
        <DoubanShelfInfinite
          key={activePill.id}
          type={activePill.type}
          tag={activePill.tag}
          title={activePill.name}
          onPick={onPick}
        />
      )}
    </section>
  );
}

/** 单个豆瓣分类的无限滚动 shelf：横滑接近行尾时获取下一批真实数据，分类之间隔离缓存 */
function DoubanShelfInfinite({
  type,
  tag,
  title,
  onPick,
}: {
  type: 'movie' | 'tv';
  tag: string;
  title: string;
  onPick: (title: string) => void;
}) {
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const query = useInfiniteQuery({
    queryKey: ['douban-scroll', type, tag, RECOMMEND_PAGE_SIZE],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.douban(type, tag, pageParam, RECOMMEND_PAGE_SIZE, signal),
    getNextPageParam: (last, pages, offset) => nextRecommendationOffset(last, pages, offset),
    retry: false,
  });

  const items = useMemo(() => mergeRecommendationPages(query.data?.pages ?? []), [query.data]);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !hasNextPage || isFetching || isFetchNextPageError || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
      },
      { rootMargin: '0px 600px 0px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, type, tag, items.length]);

  if (query.isError && items.length === 0) {
    return (
      <div className="text-center text-sm text-faint py-8">
        <p>推荐内容加载失败</p>
        <button className="btn-ghost btn-sm mt-2" onClick={() => void query.refetch()}>
          重试
        </button>
      </div>
    );
  }
  if (query.isLoading) {
    return (
      <section aria-label={title} className="mb-10 sm:mb-12">
        <h2 className="text-[22px] sm:text-[28px] font-bold leading-tight text-content mb-3.5">{title}</h2>
        <ShelfSkeleton />
      </section>
    );
  }
  if (items.length === 0) {
    return <p className="text-center text-sm text-faint py-8">该分类暂无推荐内容</p>;
  }

  return (
    <Shelf title={title}>
      {items.map((item) => (
        <div key={item.id} className={SHELF_ITEM_CLASS}>
          <DoubanCard item={item} onClick={() => onPick(item.title)} />
        </div>
      ))}
      {/* 行尾状态位：续页失败可重试，有下一页给手动入口，都没有则报总数 */}
      <div className="w-[104px] shrink-0 flex flex-col items-center justify-center gap-2 text-center self-stretch">
        {query.isFetchingNextPage ? (
          <p role="status" className="text-xs text-faint">
            正在加载更多…
          </p>
        ) : query.isFetchNextPageError ? (
          <>
            <p role="status" className="text-xs text-faint">
              加载更多失败
            </p>
            <button
              className="btn-ghost btn-sm"
              onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
            >
              重试
            </button>
          </>
        ) : query.hasNextPage ? (
          <button className="btn-ghost btn-sm" onClick={() => void query.fetchNextPage({ cancelRefetch: false })}>
            加载更多
          </button>
        ) : (
          <p role="status" className="text-xs text-faint">
            已显示全部 {items.length} 部
          </p>
        )}
      </div>
      <div ref={loadMoreRef} className="w-px shrink-0" aria-hidden />
    </Shelf>
  );
}

/** 「全部」视图的预览 shelf：只取第一页（25 条），深入浏览走具体分类胶囊 */
function DoubanShelfPreview({
  type,
  tag,
  title,
  onPick,
}: {
  type: 'movie' | 'tv';
  tag: string;
  title: string;
  onPick: (title: string) => void;
}) {
  const query = useQuery({
    queryKey: ['douban-preview', type, tag],
    queryFn: ({ signal }) => api.douban(type, tag, 0, 25, signal),
    retry: false,
  });
  const items: DoubanItem[] = query.data?.items ?? [];

  if (query.isLoading) {
    return (
      <section aria-label={title} className="mb-10 sm:mb-12">
        <h2 className="text-[22px] sm:text-[28px] font-bold leading-tight text-content mb-3.5">{title}</h2>
        <ShelfSkeleton />
      </section>
    );
  }
  if (query.isError) {
    return (
      <div className="text-sm text-faint py-6">
        <p>
          {title}加载失败
          <button className="btn-ghost btn-sm ml-3" onClick={() => void query.refetch()}>
            重试
          </button>
        </p>
      </div>
    );
  }
  if (items.length === 0) return null;

  return (
    <Shelf title={title}>
      {items.map((item) => (
        <div key={item.id} className={SHELF_ITEM_CLASS}>
          <DoubanCard item={item} onClick={() => onPick(item.title)} />
        </div>
      ))}
    </Shelf>
  );
}

/** Bangumi 每日放送：星期筛选，一次拉全量无分页 */
function BangumiView({ onPick }: { onPick: (title: string) => void }) {
  const [weekday, setWeekday] = useState<number | 'all'>('all');

  const query = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: ({ signal }) => api.bangumiCalendar(signal),
  });

  let items: DoubanItem[] = [];
  if (query.data) {
    items =
      weekday === 'all'
        ? query.data.days.flatMap((d) => d.items)
        : (query.data.days.find((d) => d.weekday === weekday)?.items ?? []);
  }

  return (
    <section aria-label="新番放送推荐">
      <PillRow>
        <PillButton active={weekday === 'all'} onClick={() => setWeekday('all')}>
          全部
        </PillButton>
        {WEEKDAYS.map((name, i) => (
          <PillButton key={name} active={weekday === i + 1} onClick={() => setWeekday(i + 1)}>
            {name}
          </PillButton>
        ))}
      </PillRow>

      {query.isError ? (
        <p className="text-center text-sm text-faint py-8">推荐内容加载失败，可稍后重试或在设置中关闭</p>
      ) : query.isLoading ? (
        <ShelfSkeleton />
      ) : (
        <Shelf title="新番放送">
          {items.map((item) => (
            <div key={item.id} className={SHELF_ITEM_CLASS}>
              <DoubanCard item={item} onClick={() => onPick(item.title)} />
            </div>
          ))}
        </Shelf>
      )}
    </section>
  );
}

export const HOT_LISTS = [
  { id: 'douban_movie_weekly', label: '电影周榜' },
  { id: 'douban_tv_chinese', label: '国产剧周榜' },
  { id: 'douban_tv_global', label: '海外剧周榜' },
  { id: 'douban_show_chinese', label: '国内综艺' },
  { id: 'douban_show_global', label: '海外综艺' },
  { id: 'baidu_teleplay', label: '百度热播剧' },
];

/** 影视热榜（60s API）：豆瓣五个周榜 + 百度热播剧，chips 切换；卡片带名次 */
function HotListView({ onPick }: { onPick: (title: string) => void }) {
  const [listId, setListId] = useState(HOT_LISTS[0].id);

  const query = useQuery({
    queryKey: ['hot-list', listId],
    queryFn: ({ signal }) => api.hotList(listId, signal),
  });

  const items = query.data?.items ?? [];
  const activeLabel = HOT_LISTS.find((l) => l.id === listId)?.label ?? '';

  return (
    <section aria-label="影视榜单推荐">
      <PillRow>
        {HOT_LISTS.map((l) => (
          <PillButton key={l.id} active={listId === l.id} onClick={() => setListId(l.id)}>
            {l.label}
          </PillButton>
        ))}
      </PillRow>

      {query.isError ? (
        <p className="text-center text-sm text-faint py-8">推荐内容加载失败，可稍后重试或在设置中关闭</p>
      ) : query.isLoading ? (
        <ShelfSkeleton />
      ) : (
        <Shelf title={activeLabel}>
          {items.map((item, i) => (
            <div key={item.id} className={SHELF_ITEM_CLASS}>
              <DoubanCard item={item} rank={i + 1} onClick={() => onPick(item.title)} />
            </div>
          ))}
        </Shelf>
      )}
    </section>
  );
}

/** 分类胶囊行：单行横滑，选中白底黑字（深色）/深底白字（浅色），未选中深灰半透明 + 细边 */
function PillRow({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 mb-5">{children}</div>;
}

function PillButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      className={cn(
        'px-3.5 py-1.5 rounded-full text-[13px] whitespace-nowrap border transition-colors shrink-0',
        active
          ? 'bg-content text-page border-transparent font-semibold'
          : 'bg-white/5 text-muted border-line hover:text-content hover:border-white/25'
      )}
      onClick={onClick}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}
