import { createHash } from 'node:crypto';
import type { DanmakuComment } from './types';
import { fetchUpstream, getCache, setCache } from './fetch-utils';
import { capDanmakuComments, parseBilibiliDanmakuXml, parseDandanplayComments, type DandanplayComment } from './danmaku';
import { normalizeTitleForMatch } from './douban-meta';

/**
 * 弹幕服务端：两个数据源，任一可用即可，都按「片名 + 集数」匹配。
 *
 * 1. 弹弹play 开放 API（首选）：官方现行规范要求 AppId/AppSecret 签名
 *    （无凭据直接调会返回空/401）。凭据免费申请：doc.dandanplay.com/open，
 *    配置 Netlify 环境变量 DANDANPLAY_APP_ID / DANDANPLAY_APP_SECRET 后自动启用。
 *    签名 = Base64(SHA256(appId + timestamp + path + appSecret) 的原始字节)。
 * 2. B 站（兜底，免 key）：按片名搜番剧 → 取分集 cid → comment.bilibili.com 弹幕 XML。
 *    B 站对部分机房 IP 有风控，失败即返回空数组（前端表现为本集无弹幕，不报错）。
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const CACHE_TTL = 6 * 60 * 60 * 1000;

export function dandanplayConfigured(): boolean {
  return Boolean(process.env.DANDANPLAY_APP_ID && process.env.DANDANPLAY_APP_SECRET);
}

function dandanplaySignature(appId: string, appSecret: string, path: string, timestamp: number): string {
  const raw = createHash('sha256').update(`${appId}${timestamp}${path}${appSecret}`).digest();
  return raw.toString('base64');
}

async function dandanplayGet<T>(path: string, query?: Record<string, string>): Promise<T | null> {
  const appId = process.env.DANDANPLAY_APP_ID!;
  const appSecret = process.env.DANDANPLAY_APP_SECRET!;
  const timestamp = Math.floor(Date.now() / 1000);
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  try {
    const res = await fetchUpstream(`https://api.dandanplay.net${path}${qs}`, {
      timeoutMs: 9000,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
        'X-AppId': appId,
        'X-Timestamp': String(timestamp),
        'X-Signature': dandanplaySignature(appId, appSecret, path, timestamp),
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface DandanAnime {
  animeId: number;
  animeTitle: string;
}
interface DandanBangumi {
  bangumi?: { episodes?: { episodeId: number; episodeNumber?: string }[] };
}

async function fetchFromDandanplay(title: string, episode: number): Promise<DanmakuComment[] | null> {
  const search = await dandanplayGet<{ animes?: DandanAnime[] }>('/api/v2/search/anime', { keyword: title });
  const animes = search?.animes ?? [];
  const q = normalizeTitleForMatch(title);
  const anime =
    animes.find((a) => normalizeTitleForMatch(a.animeTitle) === q) ?? animes[0];
  if (!anime) return null;
  const bangumi = await dandanplayGet<DandanBangumi>(`/api/v2/bangumi/${anime.animeId}`);
  const episodes = bangumi?.bangumi?.episodes ?? [];
  const ep =
    episodes.find((e) => parseInt(e.episodeNumber ?? '', 10) === episode) ?? episodes[episode - 1];
  if (!ep) return null;
  const data = await dandanplayGet<{ comments?: DandanplayComment[] }>(`/api/v2/comment/${ep.episodeId}`, {
    withRelated: 'true',
  });
  if (!data?.comments) return null;
  return capDanmakuComments(parseDandanplayComments(data.comments));
}

interface BiliSearchResult {
  result?: { season_id?: number; title?: string }[];
}
interface BiliSeason {
  result?: { episodes?: { cid?: number; index?: string; title?: string }[] };
}

async function fetchFromBilibili(title: string, episode: number): Promise<DanmakuComment[] | null> {
  const headers = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' };
  try {
    const searchRes = await fetchUpstream(
      `https://api.bilibili.com/x/web-interface/search/type?search_type=media_bangumi&keyword=${encodeURIComponent(title)}`,
      { timeoutMs: 9000, headers }
    );
    if (!searchRes.ok) return null;
    const searchJson = (await searchRes.json()) as { data?: BiliSearchResult };
    const results = searchJson.data?.result ?? [];
    const q = normalizeTitleForMatch(title);
    const hit =
      results.find((r) => normalizeTitleForMatch((r.title || '').replace(/<[^>]+>/g, '')) === q) ?? results[0];
    if (!hit?.season_id) return null;

    const seasonRes = await fetchUpstream(
      `https://api.bilibili.com/pgc/view/web/season?season_id=${hit.season_id}`,
      { timeoutMs: 9000, headers }
    );
    if (!seasonRes.ok) return null;
    const seasonJson = (await seasonRes.json()) as BiliSeason;
    const episodes = seasonJson.result?.episodes ?? [];
    const ep = episodes.find((e) => parseInt(e.index ?? '', 10) === episode) ?? episodes[episode - 1];
    if (!ep?.cid) return null;

    const xmlRes = await fetchUpstream(`https://comment.bilibili.com/${ep.cid}.xml`, {
      timeoutMs: 9000,
      headers,
    });
    if (!xmlRes.ok) return null;
    const xml = await xmlRes.text();
    return capDanmakuComments(parseBilibiliDanmakuXml(xml));
  } catch {
    return null;
  }
}

/**
 * 取某剧某集弹幕：弹弹play（配了凭据时）→ B 站兜底 → 空数组。
 * 结果缓存 6h（含空结果，避免对不可用源反复打请求）。
 */
export async function fetchDanmaku(title: string, episode: number): Promise<{ comments: DanmakuComment[]; source: string }> {
  const key = `danmaku:${title}:${episode}`;
  const cached = getCache<{ comments: DanmakuComment[]; source: string }>(key);
  if (cached) return cached;

  let result: { comments: DanmakuComment[]; source: string } = { comments: [], source: 'none' };
  if (dandanplayConfigured()) {
    const fromDandan = await fetchFromDandanplay(title, episode);
    if (fromDandan && fromDandan.length > 0) result = { comments: fromDandan, source: 'dandanplay' };
  }
  if (result.comments.length === 0) {
    const fromBili = await fetchFromBilibili(title, episode);
    if (fromBili && fromBili.length > 0) result = { comments: fromBili, source: 'bilibili' };
  }

  setCache(key, result, CACHE_TTL);
  return result;
}
