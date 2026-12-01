'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addSearchHistory, clearSearchHistory, db, removeSearchHistory, restoreSearchHistory } from '@/lib/db';
import { api } from '@/lib/client-api';
import { cn } from '@/lib/utils';
import { useToast } from './toast';
import { Icon } from './icon';

/** 下拉最多展示条数，与 db 层 MAX_SEARCH_HISTORY 保持一致 */
const HISTORY_LIMIT = 10;

/**
 * 「最近搜索」下拉的交互逻辑：聚焦展开、输入时按关键字过滤（浏览器地址栏式交互）。
 * 首页搜索框与顶栏搜索框共用本 hook 与下方 SearchHistoryDropdown，避免两处实现分叉。
 */
export function useSearchHistory(input: string) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  /** 键盘高亮项下标，-1 表示未选中 */
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  const history = useQuery({
    queryKey: ['searchHistory'],
    queryFn: () => db.searchHistory.orderBy('timestamp').reverse().limit(HISTORY_LIMIT).toArray(),
  });

  const matches = useMemo(() => {
    const all = history.data ?? [];
    const keyword = input.trim().toLowerCase();
    return keyword ? all.filter((h) => h.text.toLowerCase().includes(keyword)) : all;
  }, [history.data, input]);

  // 热门搜索：取电影/国产剧周榜前列片名去重（真实榜单数据，拿不到就整行隐藏，不放假词）。
  // 只在下拉展开时才发请求，避免每个挂载搜索框的页面都白拉两份榜单。
  const hotQuery = useQuery({
    queryKey: ['hot-search-titles'],
    queryFn: async ({ signal }) => {
      const [movie, tv] = await Promise.allSettled([
        api.hotList('douban_movie_weekly', signal),
        api.hotList('douban_tv_chinese', signal),
      ]);
      const titles: string[] = [];
      const seen = new Set<string>();
      for (const r of [movie, tv]) {
        if (r.status !== 'fulfilled') continue;
        for (const item of r.value.items) {
          const t = (item.title ?? '').trim();
          if (t && !seen.has(t)) {
            seen.add(t);
            titles.push(t);
          }
        }
      }
      return titles.slice(0, 10);
    },
    enabled: open,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  // 输入框有内容时不展示热门（那时用户在找自己的历史），只在空输入时作为引导
  const hotSearches = useMemo(
    () => (input.trim() ? [] : (hotQuery.data ?? [])),
    [input, hotQuery.data]
  );

  // 唯一命中项与输入内容完全一致时不展开：否则会盖住用户刚敲进去的内容
  const visible =
    open &&
    (matches.length > 0 || hotSearches.length > 0) &&
    !(matches.length === 1 && matches[0].text === input.trim());

  // 点按下拉之外的任意位置收起
  useEffect(() => {
    if (!visible) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [visible]);

  const close = () => {
    setOpen(false);
    setActiveIndex(-1);
  };

  /** 记录一次搜索；顺带刷新下拉数据（历史也会在播放页被写入） */
  const record = (text: string) => {
    addSearchHistory(text)
      .then(() => history.refetch())
      .catch(() => {});
  };

  const remove = (text: string) => {
    setActiveIndex(-1);
    removeSearchHistory(text).then(() => history.refetch());
  };

  const clearAll = async () => {
    const snapshot = history.data ?? [];
    if (snapshot.length === 0) return;
    close();
    await clearSearchHistory();
    await history.refetch();
    // 轻量破坏性操作：给一次撤销机会，不打断式弹确认
    toast('已清空搜索记录', 'info', {
      action: {
        label: '撤销',
        onClick: () => {
          restoreSearchHistory(snapshot).then(() => history.refetch());
        },
      },
    });
  };

  const onFocus = () => {
    setOpen(true);
    history.refetch();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, onPick: (text: string) => void) => {
    if (e.key === 'Escape') {
      close();
      return;
    }
    if (!visible) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? matches.length - 1 : i - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      // 有高亮项时 Enter 采用该条历史，不再提交输入框原文
      e.preventDefault();
      onPick(matches[activeIndex].text);
    }
  };

  return {
    visible,
    matches,
    hotSearches,
    activeIndex,
    containerRef,
    close,
    record,
    remove,
    clearAll,
    onFocus,
    onKeyDown,
    /** 输入变化时清掉键盘高亮，避免指向已过滤掉的项 */
    resetActive: () => setActiveIndex(-1),
  };
}

/**
 * 最近搜索浮层：紧贴输入框下方，与输入框「拼成同一个面板」。
 * - 不留间隙、不画上边框、上角为直角：上圆角与上边框由输入框容器补齐，
 *   因此接缝处既不会出现缝隙，也不会出现双线；
 * - 外框取 accent 色，与输入框的聚焦边框同色，避免拼接处「上半蓝、下半灰」断色；
 * - 左右内边距与输入框文字（pl-4）对齐，使下拉文字与输入内容在同一条竖线上；
 * - 作为浮层不占文档流，出现/消失不会引起下方内容跳动。
 */
export function SearchHistoryDropdown({
  id,
  matches,
  hotSearches = [],
  activeIndex,
  onPick,
  onRemove,
  onClearAll,
}: {
  /** 同时作为 listbox 的 id 前缀：外部输入框用 aria-controls 指向它 */
  id: string;
  matches: { text: string }[];
  /** 热门搜索词（周榜片名，真实数据）；为空时整段不渲染 */
  hotSearches?: string[];
  activeIndex: number;
  onPick: (text: string) => void;
  onRemove: (text: string) => void;
  onClearAll: () => void;
}) {
  return (
    <div
      className={cn(
        'absolute left-0 right-0 top-full z-40 overflow-hidden text-left',
        'rounded-b-xl border-x border-b border-accent bg-surface-raised shadow-2xl animate-fade-in'
      )}
    >
      {matches.length > 0 && (
        <>
          <div className="flex items-center justify-between pl-4 pr-2 py-2 border-b border-line">
            <span className="flex items-center gap-1.5 text-xs text-faint">
              <Icon name="clock" className="w-3.5 h-3.5" />
              最近搜索
            </span>
            <button
              type="button"
              className="px-2 py-1 rounded-md text-xs text-faint hover:text-danger hover:bg-hover transition-colors"
              onClick={onClearAll}
            >
              清空
            </button>
          </div>
          <ul
            id={id}
            role="listbox"
            aria-label="最近搜索"
            className="max-h-[min(70vh,400px)] overflow-y-auto scrollbar-thin py-1"
          >
            {matches.map((h, i) => (
              <li
                key={h.text}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === activeIndex}
                className={cn('flex items-center hover:bg-hover', i === activeIndex && 'bg-hover')}
              >
                <button
                  type="button"
                  className="flex-1 min-w-0 pl-4 pr-2 py-2.5 text-left text-sm text-content truncate"
                  onClick={() => onPick(h.text)}
                >
                  {h.text}
                </button>
                <button
                  type="button"
                  className="shrink-0 p-1.5 mr-2 rounded-md text-faint hover:text-danger hover:bg-chip transition-colors"
                  aria-label={`删除搜索记录 ${h.text}`}
                  onClick={() => onRemove(h.text)}
                >
                  <Icon name="close" className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {hotSearches.length > 0 && (
        <div className={cn('px-4 py-3', matches.length > 0 && 'border-t border-line')}>
          <span className="flex items-center gap-1.5 text-xs text-faint mb-2">
            <Icon name="bolt" className="w-3.5 h-3.5" />
            热门搜索
          </span>
          <div className="flex flex-wrap gap-1.5">
            {hotSearches.map((t) => (
              <button
                key={t}
                type="button"
                className="px-2.5 py-1 rounded-full text-xs bg-chip text-muted border border-line hover:text-content hover:border-white/25 transition-colors"
                onClick={() => onPick(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
