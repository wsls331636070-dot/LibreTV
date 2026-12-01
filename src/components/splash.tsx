'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

const SEEN_KEY = 'libretv-splash-shown';
/** 最短展示时长：太快闪过不如不显示，太久又耽误看内容 */
const MIN_SHOW_MS = 650;
/** 淡出时长，与下方 duration-500 对齐 */
const FADE_MS = 500;

/**
 * 冷启动启动页：全黑底 + logo + 站名 + 三点加载动画。
 * - 只在整页冷启动出现一次（sessionStorage 标记，本会话内后续整页加载由
 *   layout 头部脚本给 html 加 .splash-seen 直接隐藏，CSS 兜底在 globals.css）；
 * - SPA 路由切换不会重新挂载本组件（位于根 layout），天然不重弹；
 * - window load 且达到最短展示时长后淡出；另有 layout 里的 4 秒兜底脚本，
 *   即使本组件异常也不会把用户困在启动页。
 */
export function Splash() {
  const [phase, setPhase] = useState<'show' | 'fading' | 'gone'>('show');

  useEffect(() => {
    let seen = false;
    try {
      seen = sessionStorage.getItem(SEEN_KEY) === '1';
    } catch {
      /* 隐私模式等场景读不到存储：按未展示处理，本次照常显示 */
    }
    if (seen) {
      setPhase('gone');
      return;
    }
    try {
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* 写不进去也不影响本次展示 */
    }

    let loaded = document.readyState === 'complete';
    let minElapsed = false;
    let faded = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const tryFade = () => {
      if (faded || !loaded || !minElapsed) return;
      faded = true;
      setPhase('fading');
      timers.push(setTimeout(() => setPhase('gone'), FADE_MS));
    };
    const onLoad = () => {
      loaded = true;
      tryFade();
    };
    if (!loaded) window.addEventListener('load', onLoad);
    timers.push(
      setTimeout(() => {
        minElapsed = true;
        tryFade();
      }, MIN_SHOW_MS)
    );
    return () => {
      window.removeEventListener('load', onLoad);
      timers.forEach(clearTimeout);
    };
  }, []);

  if (phase === 'gone') return null;

  return (
    <div
      id="app-splash"
      aria-hidden
      className={cn(
        'fixed inset-0 z-[100] flex flex-col items-center justify-center gap-5 bg-[#090909] transition-opacity duration-500',
        phase === 'fading' && 'opacity-0 pointer-events-none'
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/icons/icon-512.png"
        alt=""
        className="w-[72px] h-[72px] rounded-[18px] shadow-[0_24px_70px_rgba(0,0,0,0.62)]"
      />
      <div className="text-[26px] font-extrabold tracking-tight text-white">
        Libre<span className="text-[#e50914]">TV</span>
      </div>
      <div className="flex items-center gap-1.5" aria-hidden>
        <span className="splash-dot w-2 h-2 rounded-full bg-white" />
        <span className="splash-dot w-2 h-2 rounded-full bg-white" />
        <span className="splash-dot w-2 h-2 rounded-full bg-white" />
      </div>
    </div>
  );
}
