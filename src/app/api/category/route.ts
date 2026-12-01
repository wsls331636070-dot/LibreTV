import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { cmsRequestHeaders, filterAdultResults, parseSearchList } from '@/lib/cms-parser';
import {
  findCategory,
  matchClassIds,
  parseCmsClasses,
  type CategoryKind,
  type CmsClass,
} from '@/lib/categories';
import { fetchUpstream, getCache, setCache } from '@/lib/fetch-utils';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import type { CategoryResponse, SearchResultItem, SourceConfig } from '@/lib/types';

export const runtime = 'nodejs';

interface CategoryBody {
  category: string;
  kind?: CategoryKind;
  page?: number;
  sources: SourceConfig[];
  filterAdult?: boolean;
}

interface SourceOutcome {
  sourceKey: string;
  ok: boolean;
  list: SearchResultItem[];
  hasMore: boolean;
  error?: string;
  timedOut?: boolean;
}

/** 结果短缓存：同分类+类型+页+同组源在 TTL 内直接返回（来回切换分类时秒回） */
const CATEGORY_CACHE_TTL = 60 * 1000;
/** 源站分类表变化极慢，缓存 30 分钟：每次浏览只多打列表接口，不重复拉分类表 */
const CLASSES_CACHE_TTL = 30 * 60 * 1000;
/** 单源总死线：分类表 + 最多 3 个分类列表请求必须在时限内完成 */
const SOURCE_TIMEOUT_MS = 8000;
/** 聚合并发上限（与搜索同口径） */
const CATEGORY_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function isTimeoutError(err: unknown): boolean {
  const candidates: unknown[] = [err, err instanceof Error ? err.cause : undefined];
  return candidates.some((e) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'));
}

/** 拉一个源的分类表（带缓存）；失败抛错，由调用方按源兜底 */
async function fetchClasses(base: string, signal: AbortSignal): Promise<CmsClass[]> {
  const cacheKey = `cms-classes:${base}`;
  const cached = getCache<CmsClass[]>(cacheKey);
  if (cached) return cached;
  const res = await fetchUpstream(`${base}?ac=list`, {
    timeoutMs: 8000,
    headers: cmsRequestHeaders(),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const classes = parseCmsClasses(await res.json());
  setCache(cacheKey, classes, CLASSES_CACHE_TTL);
  return classes;
}

async function browseSource(
  source: SourceConfig,
  categoryId: string,
  kind: CategoryKind,
  page: number
): Promise<SourceOutcome> {
  const fail = (error: string, timedOut = false): SourceOutcome => ({
    sourceKey: source.key,
    ok: false,
    list: [],
    hasMore: false,
    error,
    timedOut,
  });

  if (!/^https?:\/\//.test(source.url || '')) return fail('无效的源地址');
  const verdict = await checkUpstreamAllowed(source.url);
  if (!verdict.ok) return fail(verdict.reason);

  const category = findCategory(categoryId);
  if (!category) return fail('未知分类');

  const base = source.url.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('分类请求超时', 'TimeoutError')),
    SOURCE_TIMEOUT_MS
  );
  try {
    const classes = await fetchClasses(base, controller.signal);
    const ids = matchClassIds(classes, category, kind);
    // 该源没有这个题材的分类：跳过即可，不是失败
    if (ids.length === 0) return { sourceKey: source.key, ok: true, list: [], hasMore: false };

    let hasMore = false;
    const lists = await Promise.all(
      ids.map(async (id) => {
        const res = await fetchUpstream(`${base}?ac=videolist&t=${encodeURIComponent(id)}&pg=${page}`, {
          timeoutMs: 8000,
          headers: cmsRequestHeaders(),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const rawPageCount = parseInt(String((json as { pagecount?: unknown }).pagecount ?? '1'), 10);
        if (Number.isFinite(rawPageCount) && page < rawPageCount) hasMore = true;
        return parseSearchList(json, source);
      })
    );
    return { sourceKey: source.key, ok: true, list: lists.flat(), hasMore };
  } catch (err) {
    return fail(err instanceof Error ? err.message : '请求失败', isTimeoutError(err));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 分类浏览聚合：POST { category, kind, page, sources, filterAdult }。
 * 逐源容错：单源失败/无此分类都不影响整体；结果按「源+影片」去重、
 * 成人过滤（与搜索同口径），同名聚合在客户端展示层完成（lib/aggregate）。
 */
export async function POST(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  let body: CategoryBody;
  try {
    body = (await req.json()) as CategoryBody;
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  const category = findCategory(body.category || '');
  if (!category) {
    return NextResponse.json({ error: '未知分类' }, { status: 400 });
  }
  if (!Array.isArray(body.sources) || body.sources.length === 0) {
    return NextResponse.json({ error: '请至少选择一个点播源' }, { status: 400 });
  }
  const kind: CategoryKind = body.kind === 'movie' || body.kind === 'tv' ? body.kind : 'all';
  const page = Math.min(50, Math.max(1, Math.floor(body.page || 1)));
  const sources = body.sources.slice(0, 50);
  const filterAdult = body.filterAdult !== false;

  const urls = sources.map((s) => s.url.replace(/\/+$/, '')).sort().join('|');
  const cacheKey = `category:${category.id}:${kind}:${page}:${filterAdult ? 1 : 0}\n${urls}`;
  const cached = getCache<CategoryResponse>(cacheKey);
  if (cached) return NextResponse.json(cached);

  const outcomes = await mapWithConcurrency(sources, CATEGORY_CONCURRENCY, (source) =>
    browseSource(source, category.id, kind, page)
  );

  const seen = new Set<string>();
  let list = outcomes.flatMap((o) => o.list).filter((item) => {
    const key = `${item.sourceKey}_${item.vodId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  list = filterAdultResults(list, filterAdult);
  // 页内按名称排序（跨源混排时至少同名相邻，客户端聚合后顺序稳定）
  list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh-Hans-CN'));

  const payload: CategoryResponse = {
    list,
    failures: outcomes
      .filter((o) => !o.ok)
      .map((o) => ({ sourceKey: o.sourceKey, error: o.error || '请求失败', timedOut: o.timedOut })),
    page,
    hasMore: outcomes.some((o) => o.hasMore),
  };
  setCache(cacheKey, payload, CATEGORY_CACHE_TTL);
  return NextResponse.json(payload);
}
