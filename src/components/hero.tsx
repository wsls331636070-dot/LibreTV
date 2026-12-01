'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { api } from '@/lib/client-api';
import { db } from '@/lib/db';
import { useAppStore } from '@/lib/store';
import { normalizeTitleForMatch } from '@/lib/title-match';
import { buildWatchUrl, cn } from '@/lib/utils';
import { SmartImage } from './smart-image';
import type { DoubanItem } from '@/lib/types';

const SLIDE_LIMIT = 6;
const ROTATE_MS = 6000;

/**
 * 首页 Hero 轮播：数据与下方推荐同源（按设置里的推荐来源取豆瓣热门 / 影视热榜 / Bangumi 今日放送），
 * 海报做大幅模糊背景 + 右侧竖海报卡；主按钮在有观看记录时直达续播，否则走现有搜索流。
 * 数据为空或推荐关闭时整块不渲染，首页退回原有布局。
 */
export function Hero({ onPick }: { onPick: (title: string) => void }) {
  const router = useRouter();
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const recommendSource = useAppStore((s) => s.recommendSource);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);

  const query = useQuery({
    queryKey: ['hero-slides', recommendSource],
    queryFn: async ({ signal }): Promise<DoubanItem[]> => {
      if (recommendSource === 'hot-list') {
        const res = await api.hotList('douban_movie_weekly', signal);
        return res.items;
      }
      if (recommendSource === 'bangumi') {
        const res = await api.bangumiCalendar(signal);
        const jsDay = new Date().getDay();
        const weekday = jsDay === 0 ? 7 : jsDay;
        return res.days.find((d) => d.weekday === weekday)?.items ?? res.days.flatMap((d) => d.items);
      }
      const res = await api.douban('movie', '热门', 0, 10, signal);
      return res.items;
    },
    enabled: doubanEnabled,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const slides = useMemo(
    () => (query.data ?? []).filter((i) => i.cover && i.title).slice(0, SLIDE_LIMIT),
    [query.data]
  );
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  // 轮播自动推进：悬停/触摸时暂停，条数变化时下标收敛
  useEffect(() => {
    if (paused || slides.length <= 1) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % slides.length), ROTATE_MS);
    return () => clearInterval(t);
  }, [paused, slides.length]);
  useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [index, slides.length]);

  // 续播判定：与「猜你喜欢」同一套历史读取（history.timestamp 有索引，安全）
  const history = useLiveQuery(() => db.history.orderBy('timestamp').reverse().limit(50).toArray(), []);
  const resumeByTitle = useMemo(() => {
    const map = new Map<string, NonNullable<typeof history>[number]>();
    for (const h of history ?? []) {
      const key = normalizeTitleForMatch(h.title);
      if (!map.has(key)) map.set(key, h);
    }
    return map;
  }, [history]);

  if (!doubanEnabled || slides.length === 0) return null;
  const active = slides[Math.min(index, slides.length - 1)];
  const resume = resumeByTitle.get(normalizeTitleForMatch(active.title));

  const play = () => {
    if (resume) {
      router.push(
        buildWatchUrl({
          sourceKey: resume.sourceKey,
          vodId: resume.vodId,
          index: resume.episodeIndex,
          title: resume.title,
          sourceUrl: resume.sourceUrl,
        })
      );
    } else {
      onPick(active.title);
    }
  };
  const go = (dir: 1 | -1) => setIndex((i) => (i + dir + slides.length) % slides.length);

  return (
    <section
      aria-label="今日精选"
      className="relative w-full overflow-hidden -mt-[calc(60px+env(safe-area-inset-top))] h-[470px] sm:h-[520px] lg:h-[560px]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
    >
      {/* 背景：当前片海报大幅模糊铺满，切换时交叉淡入 */}
      {slides.map((s, i) => (
        <div
          key={s.id}
          aria-hidden
          className={cn(
            'absolute inset-0 transition-opacity duration-700',
            i === index ? 'opacity-100' : 'opacity-0'
          )}
        >
          <SmartImage
            url={s.cover}
            mode={imageProxyMode}
            customProxy={customImageProxy}
            alt=""
            loading={i === index ? 'eager' : 'lazy'}
            fetchPriority={i === index ? 'high' : undefined}
            className="h-full w-full object-cover blur-2xl scale-125 brightness-[0.55]"
          />
        </div>
      ))}
      {/* 左黑到右透明 + 底部渐隐到页面底色 */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(9,9,9,0.94) 0%, rgba(9,9,9,0.62) 46%, rgba(9,9,9,0.08) 78%)',
        }}
      />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(9,9,9,0.42) 0%, transparent 30%, transparent 52%, #090909 100%)',
        }}
      />

      <div className="relative z-10 h-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-10 pt-[calc(60px+env(safe-area-inset-top))]">
        <div className="h-full flex items-center pb-14">
          {/* 左侧文案 */}
          <div key={active.id} className="max-w-[560px] animate-fade-in">
            <p className="flex items-center gap-2 text-[13px] font-medium tracking-wide text-white/85 mb-3">
              <span className="w-2 h-2 rounded-full bg-[#e50914]" aria-hidden />
              今日精选
            </p>
            <h2 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold leading-[1.08] text-white mb-3 line-clamp-2">
              {active.title}
            </h2>
            <p className="flex items-center gap-2 text-[13px] font-bold text-white/90 mb-5">
              {active.rating && (
                <span className="text-[#f5c451]">★ {active.rating}</span>
              )}
              {active.rating && <span className="text-white/40" aria-hidden>·</span>}
              <span>{active.isTv ? '剧集' : '电影'}</span>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={play}
                className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-[15px] font-semibold text-black transition-colors hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path d="M8 5v14l11-7z" />
                </svg>
                {resume ? `继续播放 · 第 ${resume.episodeIndex + 1} 集` : '立即播放'}
              </button>
              <button
                type="button"
                onClick={() => onPick(active.title)}
                className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-6 py-2.5 text-[15px] font-semibold text-white backdrop-blur transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                查看详情
              </button>
            </div>
          </div>

          {/* 右侧悬浮竖海报卡 */}
          <div className="hidden md:block ml-auto shrink-0 pr-2 lg:pr-10">
            <div
              key={`poster-${active.id}`}
              className="w-[200px] lg:w-[232px] aspect-[2/3] rounded-xl overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.62)] animate-fade-in"
            >
              <SmartImage
                url={active.cover}
                mode={imageProxyMode}
                customProxy={customImageProxy}
                alt={active.title}
                loading="eager"
                fetchPriority="high"
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </div>

        {/* 底部控制：指示点 + ‹ › */}
        <div className="absolute inset-x-4 sm:inset-x-6 lg:inset-x-10 bottom-5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={`切换到第 ${i + 1} 条精选`}
                aria-current={i === index}
                onClick={() => setIndex(i)}
                className={cn(
                  'h-[6px] rounded-full transition-all duration-300',
                  i === index ? 'w-7 bg-[#e50914]' : 'w-[6px] bg-white/35 hover:bg-white/60'
                )}
              />
            ))}
          </div>
          <div className="flex gap-2">
            <HeroArrow label="上一条精选" dir={-1} onClick={() => go(-1)} />
            <HeroArrow label="下一条精选" dir={1} onClick={() => go(1)} />
          </div>
        </div>
      </div>
    </section>
  );
}

function HeroArrow({ label, dir, onClick }: { label: string; dir: 1 | -1; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="w-10 h-10 rounded-full inline-flex items-center justify-center border border-white/25 bg-black/35 text-white backdrop-blur transition-colors hover:bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
    >
      <svg
        className={cn('w-[18px] h-[18px]', dir === 1 && 'rotate-180')}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden
      >
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}
