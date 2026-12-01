'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client-api';
import type { SearchResultItem, VideoDetail } from '@/lib/types';
import { buildWatchUrl } from '@/lib/utils';
import { compactRemarks, formatRemarks } from '@/lib/remarks';
import { SmartImage } from './smart-image';
import { useAppStore, resolveSource } from '@/lib/store';
import { useToast } from './toast';
import { cn } from '@/lib/utils';
import { addSearchHistory } from '@/lib/db';
import { copyToClipboard } from '@/lib/clipboard';
import { EmptyState, ErrorState, LoadingState } from './states';
import { useFocusTrap } from './use-focus-trap';
import { Icon } from './icon';
import { FavoriteButton } from './favorite-button';
import { useDoubanMeta } from './use-douban-meta';
import { db } from '@/lib/db';
import { useLiveQuery } from 'dexie-react-hooks';

/**
 * 详情弹窗：剧集列表 + 排序 + 复制链接。
 * 剧集点击 → /watch 路由（URL 携带定位参数，可分享、可后退）。
 */

export function DetailModal({
  item,
  alternates,
  onClose,
}: {
  item: SearchResultItem | null;
  /** 同组（同名聚合）的全部来源：给出且多于 1 个时，弹窗内提供来源切换，切换按该源重新拉详情 */
  alternates?: SearchResultItem[];
  onClose: () => void;
}) {
  const store = useAppStore();
  const router = useRouter();
  const { toast } = useToast();
  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reversed, setReversed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // 弹窗内切换到的来源。只在它仍属于当前组时才生效：换一部影片打开弹窗时，
  // 上一组的选中天然不在新组里，自动回落到入口条目（默认第一个来源）。
  const [picked, setPicked] = useState<SearchResultItem | null>(null);
  const current =
    picked &&
    item &&
    alternates?.some(
      (a) => a.sourceKey === picked.sourceKey && String(a.vodId) === String(picked.vodId)
    )
      ? picked
      : item;

  // 关闭弹窗即忘掉本次换源：下次打开仍从入口条目（默认第一个来源）开始
  useEffect(() => {
    if (!item) setPicked(null);
  }, [item]);

  // 打开时把焦点移入弹窗、Tab 圈闭在弹窗内、关闭后归还焦点
  useFocusTrap(Boolean(item), panelRef);

  useEffect(() => setPosterFailed(false), [current?.pic, store.imageProxyMode, store.customImageProxy]);

  // 弹窗打开期间锁定背景滚动
  useEffect(() => {
    if (!item) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [item]);

  useEffect(() => {
    if (!current) {
      setDetail(null);
      setError('');
      return;
    }
    const source = resolveSource(store, current.sourceKey, {
      url: current.sourceUrl,
      name: current.sourceName,
    });
    if (!source) {
      setError('点播源配置不存在（可能已被删除），请在设置中重新添加');
      return;
    }
    setLoading(true);
    setError('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    api
      .detail(current.vodId, source, controller.signal)
      .then((d) => setDetail(d))
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : '获取详情失败');
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  useEffect(() => {
    if (!item) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [item, onClose]);

  // 豆瓣元数据增强：评分/年份/简介（匹配不上自动缺省，不影响 CMS 原有信息）
  const doubanMeta = useDoubanMeta(current?.name, Boolean(current));

  // 续看落点：有历史进度时主按钮直接回到上次那一集，少一次翻列表
  const historyEntry = useLiveQuery(
    () => (current ? db.history.get(`${current.sourceKey}_${current.vodId}`) : undefined),
    [current?.sourceKey, current?.vodId]
  );

  if (!item || !current) return null;

  /** 弹窗内换源：清掉上一源的详情/集序，按新源重新拉取（上方 effect 以 current 为依赖） */
  const switchTo = (alt: SearchResultItem) => {
    if (alt.sourceKey === current.sourceKey && String(alt.vodId) === String(current.vodId)) return;
    setPicked(alt);
    setDetail(null);
    setError('');
    setReversed(false);
  };

  const episodes = detail ? (reversed ? [...detail.episodes].reverse() : detail.episodes) : [];
  const info = detail?.videoInfo;

  const resumeIndex =
    historyEntry && detail && historyEntry.episodeIndex < detail.episodes.length
      ? historyEntry.episodeIndex
      : 0;

  const play = (index: number) => {
    if (!detail || !detail.episodes[index]) return;
    addSearchHistory(current.name).catch(() => {});
    router.push(
      buildWatchUrl({
        sourceKey: current.sourceKey,
        vodId: current.vodId,
        index,
        title: current.name,
        sourceUrl: current.sourceUrl,
      })
    );
  };

  const copyLinks = async () => {
    if (!detail) return;
    const ok = await copyToClipboard(detail.episodes.join('\n'));
    if (ok) toast('播放链接已复制', 'success');
    else toast('复制失败，请检查浏览器权限', 'error');
  };

  // 备注与卡片同源，同样归一化，避免同一部剧在两处显示不同文案
  const remarks = formatRemarks(info?.remarks);
  const metaRows = [
    info?.typeName && ['类型', info.typeName],
    info?.year && ['年份', info.year],
    info?.area && ['地区', info.area],
    info?.director && ['导演', info.director],
    info?.actor && ['主演', info.actor],
    remarks && ['备注', remarks],
  ].filter(Boolean) as [string, string][];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-start justify-center sm:overflow-y-auto bg-black/80 sm:py-10 px-0 sm:px-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        // 手机：贴底全宽底部面板（顶部圆角 + 安全区）；平板/桌面：居中弹窗
        className="glass rounded-t-2xl sm:rounded-xl w-full max-w-3xl shadow-2xl animate-slide-up outline-none max-h-[92dvh] sm:max-h-none flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label={`${current.name} 详情`}
      >
        <div className="border-b border-line shrink-0">
        <div className="flex items-start justify-between gap-4 p-5 pb-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-content break-words">{current.name}</h2>
            <span className="text-sm text-faint">{current.sourceName}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <FavoriteButton
              target={{
                sourceKey: current.sourceKey,
                sourceUrl: current.sourceUrl,
                vodId: current.vodId,
                title: current.name,
                pic: current.pic,
                typeName: current.typeName,
                year: current.year,
                episodeCount: detail?.episodes.length,
              }}
            />
            <button
            className="p-1.5 rounded-md text-muted hover:text-content hover:bg-hover shrink-0"
            onClick={onClose}
            aria-label="关闭"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
            </button>
          </div>
        </div>
        {/* 同组来源切换：与换源面板同款横向 Tab；切换后按该源重新拉详情与集数 */}
        {alternates && alternates.length > 1 && (
          <div
            className="flex gap-1.5 overflow-x-auto px-5 pb-3 scrollbar-thin"
            role="tablist"
            aria-label="选择来源"
          >
            {alternates.map((alt) => {
              const active =
                alt.sourceKey === current.sourceKey && String(alt.vodId) === String(current.vodId);
              const label = compactRemarks(alt.remarks);
              return (
                <button
                  key={`${alt.sourceKey}_${alt.vodId}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={cn(
                    'shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs border transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                    active
                      ? 'border-accent bg-accent/10 text-accent'
                      : 'border-line bg-chip text-muted hover:bg-hover'
                  )}
                  onClick={() => switchTo(alt)}
                >
                  <span className="max-w-[8rem] truncate font-medium">{alt.sourceName}</span>
                  {label && <span className="text-[10px] tabular-nums opacity-70">{label}</span>}
                </button>
              );
            })}
          </div>
        )}
        </div>

        <div className="p-5 pt-4 pb-[calc(1.25rem_+_env(safe-area-inset-bottom))] sm:pb-5 flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-thin">
          {loading && <LoadingState label="正在获取剧集信息..." />}

          {!loading && error && <ErrorState message={error || '获取失败'} />}

          {!loading && !error && detail && (
            <>
              <div className="flex gap-4 mb-4">
                {current.pic && !posterFailed && (
                  <SmartImage
                    url={current.pic}
                    mode={store.imageProxyMode}
                    customProxy={store.customImageProxy}
                    alt={current.name}
                    // self-start 不能省：这一行是 flex（默认 align-items: stretch），
                    // 少了它海报会被信息列的高度拉变形，aspect-[2/3] 让位给拉伸高度，
                    // 手机与桌面同样中招（原实现的 self-center sm:self-start 就是干这个的）。
                    className="w-20 sm:w-32 aspect-[2/3] object-cover rounded-lg bg-chip shrink-0 self-start"
                    loading="eager"
                    posterCrop
                    onExhausted={() => setPosterFailed(true)}
                  />
                )}
                <div className="min-w-0 space-y-3">
                  {metaRows.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                      {metaRows.map(([k, v]) => (
                        <div key={k} className="truncate" title={`${k}: ${v}`}>
                          <span className="text-faint">{k}:</span>{' '}
                          <span className="text-content">{v}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {doubanMeta?.rating != null && (
                    <div className="flex items-center gap-1.5 text-sm">
                      <span className="text-faint">豆瓣评分:</span>
                      <span className="tag bg-rating/15 text-rating font-semibold">★ {doubanMeta.rating.toFixed(1)}</span>
                      {doubanMeta.ratingCount != null && (
                        <span className="text-xs text-faint">{doubanMeta.ratingCount.toLocaleString()} 人评价</span>
                      )}
                      <a className="text-xs text-accent hover:underline" href={doubanMeta.url} target="_blank" rel="noreferrer">
                        豆瓣详情
                      </a>
                    </div>
                  )}
                  {(info?.desc || doubanMeta?.summary) && (
                    <p className="text-sm text-muted leading-relaxed line-clamp-3">
                      {info?.desc || doubanMeta?.summary}
                    </p>
                  )}
                </div>
              </div>

              {episodes.length > 0 ? (
                <>
                  {/* 主操作：不用先翻集数列表，一键开始/继续播放 */}
                  <button
                    className="btn-primary w-full sm:w-auto px-6 py-2.5 text-sm font-medium mb-3"
                    onClick={() => play(resumeIndex)}
                  >
                    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    {historyEntry && resumeIndex > 0
                      ? `继续播放 · 第 ${resumeIndex + 1} 集`
                      : detail.episodes.length > 1
                        ? '立即播放 · 第 1 集'
                        : '立即播放'}
                  </button>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <button
                        className="btn-ghost btn-sm"
                        onClick={() => setReversed((v) => !v)}
                        aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
                        title="调整剧集列表的排列顺序"
                      >
                        <Icon
                          name="arrowDown"
                          className={cn('w-3.5 h-3.5 transition-transform', reversed && 'rotate-180')}
                        />
                        {reversed ? '正序排列' : '倒序排列'}
                      </button>
                      <span className="text-sm text-faint">共 {episodes.length} 集</span>
                    </div>
                    <button className="btn-primary btn-sm" onClick={copyLinks}>
                      复制链接
                    </button>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-7 gap-2 max-h-[40vh] overflow-y-auto scrollbar-thin pr-1">
                    {episodes.map((_, i) => {
                      const realIndex = reversed ? detail.episodes.length - 1 - i : i;
                      return (
                        <button
                          key={realIndex}
                          className="btn-ghost btn-sm !px-1 text-center"
                          onClick={() => play(realIndex)}
                        >
                          {realIndex + 1}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon="alert"
                  title="未找到播放资源"
                  description="该视频可能暂时无法播放，请尝试其他视频"
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
