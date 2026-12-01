import type { DanmakuComment } from './types';

/**
 * 弹幕数据层（纯函数）：B 站弹幕 XML 解析 + 弹弹play 评论格式归一化。
 * 渲染（泳道调度）在 components/danmaku-layer.tsx。
 */

/** 解析 B 站弹幕 XML（<d p="时间,模式,字号,颜色,...">文本</d>），只取滚动弹幕（模式 1/2/3） */
export function parseBilibiliDanmakuXml(xml: string): DanmakuComment[] {
  const out: DanmakuComment[] = [];
  const re = /<d p="([^"]+)">([\s\S]*?)<\/d>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const parts = m[1].split(',');
    const t = parseFloat(parts[0]);
    const mode = parseInt(parts[1] ?? '1', 10);
    if (!Number.isFinite(t) || (mode !== 1 && mode !== 2 && mode !== 3)) continue;
    const text = decodeXmlEntities(m[2]).trim();
    if (!text) continue;
    const colorNum = parseInt(parts[3] ?? '16777215', 10);
    const color =
      Number.isFinite(colorNum) && colorNum !== 16777215
        ? `#${colorNum.toString(16).padStart(6, '0')}`
        : undefined;
    out.push({ t, text, color });
  }
  return out.sort((a, b) => a.t - b.t);
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&amp;/g, '&');
}

/** 弹弹play 评论格式：{ p: "出现时间,模式,颜色,发送者ID", m: "文本" }，模式 1=滚动 */
export interface DandanplayComment {
  p?: string;
  m?: string;
}

export function parseDandanplayComments(list: DandanplayComment[]): DanmakuComment[] {
  const out: DanmakuComment[] = [];
  for (const c of list) {
    if (!c.p || !c.m) continue;
    const [timeStr, modeStr, colorStr] = c.p.split(',');
    const t = parseFloat(timeStr);
    const mode = parseInt(modeStr ?? '1', 10);
    if (!Number.isFinite(t) || mode !== 1) continue;
    const colorNum = parseInt(colorStr ?? '16777215', 10);
    out.push({
      t,
      text: c.m,
      color:
        Number.isFinite(colorNum) && colorNum !== 16777215
          ? `#${colorNum.toString(16).padStart(6, '0')}`
          : undefined,
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** 弹幕过多时均匀抽稀到上限（保留时间分布，不砍尾巴） */
export function capDanmakuComments(comments: DanmakuComment[], max = 3000): DanmakuComment[] {
  if (comments.length <= max) return comments;
  const step = comments.length / max;
  const out: DanmakuComment[] = [];
  for (let i = 0; i < max; i++) out.push(comments[Math.floor(i * step)]);
  return out;
}

/**
 * 二分查找：第一个出现时间 >= t 的弹幕下标。
 * 播放进度回退（seek）时用它重置发放指针。
 */
export function danmakuIndexAt(comments: DanmakuComment[], t: number): number {
  let lo = 0;
  let hi = comments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (comments[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
