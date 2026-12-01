import type { DoubanMeta } from './types';
import { fetchUpstream, getCache, setCache } from './fetch-utils';
import { normalizeTitleForMatch, seasonNumberOf } from './title-match';

export { normalizeTitleForMatch, seasonNumberOf } from './title-match';

/**
 * 豆瓣元数据增强（服务端）：按片名给搜索/详情补评分、年份、简介。
 *
 * 数据源（均免 key）：
 *  1. movie.douban.com/j/subject_suggest —— 按名检索候选条目（id/年份/海报）；
 *  2. m.douban.com/rexxar/api/v2/{movie,tv}/<id> —— 条目详情（评分/简介）。
 *
 * 口径：匹配必须严格（归一化后全等，带季数时优先同季），宁可不显示也不给错剧的评分；
 * 任一环节失败返回 null，调用方按「没有元数据」降级，不影响主流程。
 */

const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const CACHE_TTL = 24 * 60 * 60 * 1000;

export interface DoubanSuggestItem {
  id: string;
  title: string;
  year?: string;
  img?: string;
  type?: string;
}

/**
 * 从 suggest 候选里挑匹配项：
 * 1. 查询带季数 → 先找同季条目（各季评分不同，不能串季）；
 * 2. 否则归一化折叠后全等才算中（取首个）；
 * 挑不中返回 null（不拿别的剧的评分充数）。
 */
export function pickDoubanMatch(query: string, subjects: DoubanSuggestItem[]): DoubanSuggestItem | null {
  const q = normalizeTitleForMatch(query);
  if (!q) return null;
  const season = seasonNumberOf(query);
  if (season != null) {
    const sameSeason = subjects.find(
      (s) => normalizeTitleForMatch(s.title) === q && seasonNumberOf(s.title) === season
    );
    if (sameSeason) return sameSeason;
  }
  const exact = subjects.filter((s) => normalizeTitleForMatch(s.title) === q);
  return exact[0] ?? null;
}

interface RexxarDetail {
  rating?: { value?: number; count?: number };
  year?: string | number;
  intro?: string;
  title?: string;
  pic?: { large?: string; normal?: string };
}

export function parseDoubanMeta(subject: DoubanSuggestItem, detail: RexxarDetail | null): DoubanMeta {
  const rating = detail?.rating?.value;
  return {
    doubanId: subject.id,
    title: subject.title,
    year: detail?.year != null ? String(detail.year) : subject.year,
    rating: typeof rating === 'number' && rating > 0 ? rating : undefined,
    ratingCount: detail?.rating?.count,
    summary: detail?.intro?.trim() ? detail.intro.trim() : undefined,
    cover: detail?.pic?.large || detail?.pic?.normal || subject.img,
    url: `https://movie.douban.com/subject/${subject.id}/`,
  };
}

async function fetchJson<T>(url: string, referer: string): Promise<T | null> {
  try {
    const res = await fetchUpstream(url, {
      timeoutMs: 8000,
      headers: { 'User-Agent': UA, Referer: referer, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** 按片名取豆瓣元数据；任何环节失败/不匹配返回 null（带 24h 缓存，含负缓存） */
export async function fetchDoubanMeta(title: string): Promise<DoubanMeta | null> {
  const query = (title || '').trim().slice(0, 60);
  if (!query) return null;
  const cacheKey = `douban-meta:${query}`;
  const cached = getCache<DoubanMeta | null>(cacheKey);
  if (cached !== undefined) return cached;

  let result: DoubanMeta | null = null;
  const subjects = await fetchJson<DoubanSuggestItem[]>(
    `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(query)}`,
    'https://movie.douban.com/'
  );
  const match = subjects ? pickDoubanMatch(query, subjects) : null;
  if (match) {
    // rexxar 的 movie/tv 路径写错会返回一段重定向提示文本，fetch 会自动跟随到正确路径
    const detail = await fetchJson<RexxarDetail>(
      `https://m.douban.com/rexxar/api/v2/movie/${match.id}`,
      `https://m.douban.com/movie/subject/${match.id}/`
    );
    result = parseDoubanMeta(match, detail);
  }

  setCache(cacheKey, result, CACHE_TTL);
  return result;
}
