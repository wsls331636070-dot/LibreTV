'use client';

import { useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** shelf 内单张卡片的统一宽度（竖海报 2:3）：窄屏 3 张多一点，桌面约 174px */
export const SHELF_ITEM_CLASS = 'w-[128px] sm:w-[150px] lg:w-[168px] shrink-0 snap-start';

/**
 * 横向滑动分区（shelf）：大号加粗标题 + 右侧圆形 ‹ › 按钮横滑本行。
 * 内容横滑而非网格，行与行之间留足呼吸感；触屏可直接手指滑动。
 */
export function Shelf({
  title,
  subtitle,
  ariaLabel,
  className,
  children,
}: {
  title: string;
  subtitle?: string;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const scrollBy = (dir: 1 | -1) => {
    const row = rowRef.current;
    if (!row) return;
    row.scrollBy({ left: dir * Math.max(320, row.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <section
      aria-label={ariaLabel ?? title}
      className={cn('mb-10 sm:mb-12', className)}
      // 视口外分区跳过渲染/布局计算，长首页滚动更顺；containIntrinsicSize 给未渲染态一个接近真实的占位高度防滚动跳动
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 380px' }}
    >
      <div className="flex items-end justify-between gap-4 mb-3.5">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h2 className="text-[22px] sm:text-[28px] font-bold leading-tight text-content truncate">{title}</h2>
          {subtitle && <span className="text-xs sm:text-sm text-faint truncate">{subtitle}</span>}
        </div>
        <div className="hidden sm:flex gap-2 shrink-0 pb-0.5">
          <ShelfArrow label={`向左滚动${title}`} onClick={() => scrollBy(-1)} dir={-1} />
          <ShelfArrow label={`向右滚动${title}`} onClick={() => scrollBy(1)} dir={1} />
        </div>
      </div>
      <div
        ref={rowRef}
        className="flex gap-3 sm:gap-4 overflow-x-auto scroll-smooth snap-x no-scrollbar pb-1"
      >
        {children}
      </div>
    </section>
  );
}

function ShelfArrow({ label, onClick, dir }: { label: string; onClick: () => void; dir: 1 | -1 }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="w-9 h-9 rounded-full inline-flex items-center justify-center border border-line bg-white/5 text-muted hover:text-content hover:bg-hover hover:border-white/25 transition-colors"
    >
      <svg
        className={cn('w-4 h-4', dir === 1 && 'rotate-180')}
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

/** shelf 加载骨架：一排海报占位 */
export function ShelfSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="flex gap-3 sm:gap-4 overflow-hidden pb-1" aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={SHELF_ITEM_CLASS}>
          <div className="aspect-[2/3] rounded-[14px] bg-chip animate-pulse" />
          <div className="h-3.5 mt-2.5 rounded bg-chip animate-pulse" />
          <div className="h-3 mt-1.5 w-2/3 rounded bg-chip animate-pulse" />
        </div>
      ))}
    </div>
  );
}
