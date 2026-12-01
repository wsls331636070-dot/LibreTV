'use client';

import { useEffect, useMemo, useState } from 'react';
import type { SearchResultItem, SourceConfig } from '@/lib/types';
import { useAppStore } from '@/lib/store';
import { qualityKey } from '@/lib/quality';
import { formatRemarks } from '@/lib/remarks';
import { buildWatchUrl, cn } from '@/lib/utils';
import { useRouter } from 'next/navigation';
import { SmartImage } from './smart-image';
import { QualityBadge } from './quality-badge';
import { useQualityProbe } from './use-quality-probe';
import { useInView } from './use-in-view';
import { useDoubanMeta } from './use-douban-meta';

// —— 跨源同名聚合（分组逻辑在 lib/aggregate.ts，这里 re-export 保持既有导入路径） ——
export { aggregateResults, type AggregatedGroup } from '@/lib/aggregate';
import type { AggregatedGroup } from '@/lib/aggregate';

/**
 * 聚合影片卡片：
 * - 点击直接打开详情（默认组内第一个来源），详情弹窗内可切换同组其他来源；
 * - 多源显示「N 源」徽章与来源数；卡片上的「播放」按钮仍是跳过详情的快捷直达。
 */
export function AggregatedCard({
  group,
  onOpen,
  sources,
}: {
  group: AggregatedGroup;
  onOpen: (item: SearchResultItem, group: AggregatedGroup) => void;
  /** 完整源配置：探测画质需要 source.url / source.detail，搜索结果里只带 sourceUrl */
  sources?: SourceConfig[];
}) {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const router = useRouter();
  const [imgFailed, setImgFailed] = useState(false);
  const showImg = !!group.pic && !imgFailed;

  const multi = group.items.length > 1;
  const adult = useMemo(() => group.items.some((i) => i.isAdult), [group.items]);

  const { qualities, probing, progress, prime, probeQueued, retry } = useQualityProbe(sources);

  // 收起态就要有结论：先读缓存。
  // 依赖 group.key 而不是 items 数组——搜索页每次重渲染都会重建分组对象，
  // 用数组做依赖会让这个 effect 每帧触发，进而 setState 死循环。
  useEffect(() => {
    prime(group.items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.key]);

  // 进入视口 500ms 后交给全局队列探测画质（并发 2），首屏能先亮，
  // 又不会把一屏十几张卡同时打向源站
  const { ref: inViewRef, inView } = useInView<HTMLDivElement>(true);
  // 豆瓣评分：进视口后按片名查（服务端 24h 缓存），避免列表页批量请求
  const doubanMeta = useDoubanMeta(group.name, inView);
  useEffect(() => {
    if (inView) probeQueued(group.items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView, group.key]);

  // 点击进详情流：默认组内第一个来源，同组其他来源在详情弹窗内切换
  const activate = () => onOpen(group.items[0], group);

  const singleItem = multi ? undefined : group.items[0];
  const singleKey = singleItem ? qualityKey(singleItem.sourceKey, singleItem.vodId) : undefined;

  return (
    <div ref={inViewRef} className="group pressable">
      {/* 竖海报卡：海报在上（2:3、圆角），标题/元信息在海报下方 */}
      <div
        className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 rounded-[14px]"
        role="button"
        tabIndex={0}
        onClick={activate}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activate();
          }
        }}
      >
        <div className="relative aspect-[2/3] rounded-[14px] overflow-hidden bg-chip transition-shadow">
          {showImg ? (
            <SmartImage
              url={group.pic}
              mode={imageProxyMode}
              customProxy={customImageProxy}
              alt={group.name}
              className="absolute inset-0 h-full w-full object-cover"
              posterCrop
              onExhausted={() => setImgFailed(true)}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <svg className="w-10 h-10 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 4v16m10-16v16M3 6a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6zm4 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6zm8 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6zm4 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6z" />
              </svg>
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/45 to-transparent pointer-events-none" />
          {multi && (
            <span className="absolute top-2 left-2 tag bg-black/70 text-white font-medium backdrop-blur-sm">
              {group.items.length} 源
            </span>
          )}
          {doubanMeta?.rating != null && (
            <span className="absolute top-2 right-2 tag bg-black/70 text-rating font-semibold backdrop-blur-sm">
              ★ {doubanMeta.rating.toFixed(1)}
            </span>
          )}
          {/* hover：海报中央圆形播放按钮（点击进详情，多源在弹窗内换源） */}
          <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
            <span className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center">
              <svg className="w-5 h-5 text-white translate-x-[2px]" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </span>
        </div>

        <div className="pt-2.5 px-0.5">
          <h3 className="font-semibold text-[15px] leading-snug text-content line-clamp-1" title={group.name}>
            {group.name}
          </h3>
          <p className="mt-1 text-xs text-faint truncate">
            {[group.typeName, group.year, multi ? `${group.items.length} 个来源` : group.items[0].sourceName]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="mt-1.5 flex items-center gap-1.5 min-h-[22px]">
            {adult && <span className="tag bg-danger/15 text-danger">(18+)</span>}
            {/* 单源卡片没有展开列表，画质只能在这里露出；失败态可点重试 */}
            {singleKey && (
              <QualityBadge
                entry={qualities[singleKey]}
                loading={probing[singleKey]}
                onRetry={singleItem ? () => retry([singleItem]) : undefined}
              />
            )}
            {/* 多源收起态先给结论：最高画质比「N 个来源」更影响要不要点开 */}
            {multi && progress.best && (
              <span
                className="tag bg-accent/15 text-accent font-medium"
                title={
                  progress.known < progress.total
                    ? `已探到 / 实测的最高画质（${progress.known}/${progress.total} 个来源已有结论）`
                    : '已探到 / 实测的最高画质'
                }
              >
                {progress.best}
              </span>
            )}
            {/* 直接播放：跳过详情弹窗，用第一个来源从第 1 集开始（想选集再点卡片进详情） */}
            <button
              type="button"
              className="btn-primary btn-sm shrink-0 ml-auto !rounded-full"
              aria-label={`直接播放 ${group.name}`}
              onClick={(e) => {
                e.stopPropagation();
                const item = group.items[0];
                const cfg = sources?.find((s) => s.key === item.sourceKey);
                router.push(
                  buildWatchUrl({
                    sourceKey: item.sourceKey,
                    vodId: item.vodId,
                    index: 0,
                    title: item.name,
                    sourceUrl: item.sourceUrl,
                    detail: cfg?.detail,
                  })
                );
              }}
            >
              <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path d="M8 5v14l11-7z" />
              </svg>
              播放
            </button>
          </div>
          {group.remarks && (
            <p className="mt-1 text-xs text-muted line-clamp-1" title={group.remarks}>
              {group.remarks}
            </p>
          )}
        </div>
      </div>

    </div>
  );
}

/** 影片卡片：封面加载失败时逐级降级到占位图（未聚合的单一结果使用） */
export function VideoCard({ item, onClick }: { item: SearchResultItem; onClick: () => void }) {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const [imgFailed, setImgFailed] = useState(false);
  const showImg = !!item.pic && !imgFailed;

  return (
    <div
      className="group cursor-pointer pressable focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded-[14px]"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          // 阻止空格触发页面滚动（AggregatedCard 已是此写法，此处对齐）
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div className="relative aspect-[2/3] rounded-[14px] overflow-hidden bg-chip">
        {showImg ? (
          <SmartImage
            url={item.pic}
            mode={imageProxyMode}
            customProxy={customImageProxy}
            alt={item.name}
            className="absolute inset-0 h-full w-full object-cover"
            posterCrop
            onExhausted={() => setImgFailed(true)}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <svg className="w-10 h-10 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 4v16m10-16v16M3 6a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6zm4 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6zm8 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6zm4 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6z" />
            </svg>
          </div>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
          <span className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center">
            <svg className="w-5 h-5 text-white translate-x-[2px]" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </span>
      </div>
      <div className="pt-2.5 px-0.5">
        <h3 className="font-semibold text-[15px] leading-snug text-content line-clamp-1" title={item.name}>
          {item.name}
        </h3>
        <p className="mt-1 text-xs text-faint truncate">
          {[item.typeName, item.year, item.sourceName].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-1 text-xs text-muted line-clamp-1">{formatRemarks(item.remarks) || '暂无介绍'}</p>
      </div>
    </div>
  );
}

/** 豆瓣推荐卡片（无来源徽章，点击直接搜索）：竖海报 + 海报下方标题/类型行 */
export function DoubanCard({
  item,
  rank,
  onClick,
}: {
  item: { title: string; cover: string; rating?: string; isTv?: boolean };
  /** 榜单名次（1 起）：给出时在海报左上角压大号名次数字，前三名品牌红 */
  rank?: number;
  onClick: () => void;
}) {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => setImgFailed(false), [item.cover]);

  return (
    <div
      className="group cursor-pointer pressable focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded-[14px]"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          // 阻止空格触发页面滚动（AggregatedCard 已是此写法，此处对齐）
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div className="relative aspect-[2/3] rounded-[14px] overflow-hidden bg-chip">
        {item.cover && !imgFailed ? (
          <SmartImage
            url={item.cover}
            mode={imageProxyMode}
            customProxy={customImageProxy}
            alt={item.title}
            className="absolute inset-0 w-full h-full object-cover"
            posterCrop
            onExhausted={() => setImgFailed(true)}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <svg className="w-10 h-10 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 4v16m10-16v16M3 6a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6zm4 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6zm8 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6zm4 0a1 1 0 011-1h1a1 1 0 011 1v12a1 1 0 01-1 1h-1a1 1 0 01-1-1V6z" />
            </svg>
          </div>
        )}
        {rank != null && (
          <span
            aria-label={`第 ${rank} 名`}
            className={cn(
              'absolute left-2 top-1 text-[26px] leading-none font-black drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]',
              rank <= 3 ? 'text-[#e50914]' : 'text-white'
            )}
          >
            {rank}
          </span>
        )}
        {item.rating && (
          <span className="absolute top-2 right-2 tag bg-black/70 text-rating font-semibold backdrop-blur-sm">
            ★ {item.rating}
          </span>
        )}
        {/* hover：海报中央圆形播放按钮 */}
        <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
          <span className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center">
            <svg className="w-5 h-5 text-white translate-x-[2px]" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </span>
      </div>
      <div className="pt-2.5 px-0.5">
        <div className="text-sm font-semibold leading-snug text-content truncate" title={item.title}>
          {item.title}
        </div>
        {typeof item.isTv === 'boolean' && (
          <div className="mt-0.5 text-xs text-faint">{item.isTv ? '剧集' : '电影'}</div>
        )}
      </div>
    </div>
  );
}
