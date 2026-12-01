'use client';

import { useEffect, useRef } from 'react';
import type { DanmakuComment } from '@/lib/types';
import { danmakuIndexAt } from '@/lib/danmaku';

/**
 * 弹幕渲染层：Canvas 覆盖在视频上（pointer-events-none，不挡控件点击）。
 *
 * 泳道调度：弹幕从右向左匀速滚动；每条新弹幕找一条「尾部已完全进入画面」的泳道，
 * 找不到就丢弃（高密度时保流畅，不叠字）。只用画面上方 72% 区域，
 * 底部留给播放器控制条。跟随 video 的 play/pause/seek：
 *  - 暂停时静止（单帧绘制）；
 *  - seek（时间跳变 > 1.5s）时清空在屏弹幕并按新时间重置发放指针。
 * 帧率：requestAnimationFrame + 设备像素比上限 2，iPhone 上可稳 60fps。
 */

interface ActiveDanmaku {
  text: string;
  color?: string;
  /** 当前左边缘 x（px） */
  x: number;
  lane: number;
  /** 文本宽度（px） */
  width: number;
}

const SPEED_PX_PER_SEC = 110; // 基础滚动速度（再按画宽微调）
const LANE_GAP_PX = 6;

export function DanmakuLayer({
  video,
  comments,
  enabled,
  opacity,
}: {
  video: HTMLVideoElement | null;
  comments: DanmakuComment[];
  enabled: boolean;
  opacity: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({ comments, enabled, opacity });
  stateRef.current = { comments, enabled, opacity };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let active: ActiveDanmaku[] = [];
    let pointer = danmakuIndexAt(comments, video.currentTime);
    let lastVideoTime = video.currentTime;
    let lastFrameAt = performance.now();
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const { comments: list, enabled: on, opacity: alpha } = stateRef.current;
      const dt = Math.min(0.1, (now - lastFrameAt) / 1000);
      lastFrameAt = now;
      ctx.clearRect(0, 0, width, height);
      if (!on || list.length === 0 || width === 0) {
        active = [];
        pointer = danmakuIndexAt(list, video.currentTime);
        lastVideoTime = video.currentTime;
        return;
      }

      const t = video.currentTime;
      // seek 检测：播放时间与上一帧差超过 1.5s（或回退）→ 重置
      if (Math.abs(t - lastVideoTime) > 1.5) {
        active = [];
        pointer = danmakuIndexAt(list, t);
      }
      lastVideoTime = t;

      const fontSize = Math.max(14, Math.min(22, height * 0.05));
      const laneHeight = fontSize + LANE_GAP_PX;
      const laneCount = Math.max(1, Math.floor((height * 0.72) / laneHeight));
      const speed = SPEED_PX_PER_SEC * (width / 800 + 0.4);
      ctx.font = `600 ${fontSize}px -apple-system, "PingFang SC", sans-serif`;
      ctx.textBaseline = 'top';

      // 发放新弹幕（暂停时不发放、不移动，只重绘当前帧）
      if (!video.paused) {
        while (pointer < list.length && list[pointer].t <= t) {
          const c = list[pointer++];
          const w = ctx.measureText(c.text).width;
          // 找可用泳道：该泳道最后一条弹幕的尾巴已离开右边缘一段距离
          let lane = -1;
          for (let l = 0; l < laneCount; l++) {
            const tail = active.filter((a) => a.lane === l).pop();
            if (!tail || tail.x + tail.width < width - 8) {
              lane = l;
              break;
            }
          }
          if (lane >= 0) active.push({ text: c.text, color: c.color, x: width, lane, width: w });
        }
        for (const a of active) a.x -= speed * dt;
        active = active.filter((a) => a.x + a.width > -10);
      }

      ctx.globalAlpha = alpha;
      for (const a of active) {
        const y = a.lane * laneHeight + 4;
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = 3;
        ctx.fillStyle = a.color ?? '#ffffff';
        ctx.fillText(a.text, a.x, y);
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
    // comments 引用变化（换集）时重挂：stateRef 已同步，这里依赖 video 与弹幕列表即可
  }, [video, comments]);

  if (!enabled) return null;
  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden />;
}
