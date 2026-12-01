import { normalizeTitle } from './cms-parser';
import { inferGroupRemarks } from './remarks';
import type { SearchResultItem } from './types';

/**
 * 跨源同名聚合（纯函数层）：把扁平的跨源搜索结果按「同一部影片」分组，
 * 展示层一张卡代表一部影片，组内保留全部来源（不丢任何一条结果）。
 *
 * 分组键 = 规范化片名（normalizeTitle：去空格/标点、转小写，跨源站写法差异）
 *        + 年份校验（有年份且出现多个不同年份 = 同名翻拍，拆组）
 *        + 粗粒度类型校验（typeName 能明确判出电影/剧集且两者冲突时拆组）。
 * 无年份/判不出类型的条目不单独成组，并入同名组（与年份的历史口径一致）。
 * 保持传入顺序：搜索结果已由服务端排序（精确命中在前），展示名取组内首条原名。
 */

export interface AggregatedGroup {
  key: string;
  name: string;
  year?: string;
  typeName?: string;
  pic?: string;
  remarks?: string;
  items: SearchResultItem[];
}

type CoarseKind = 'movie' | 'tv';

/**
 * 由 CMS 的 typeName 粗判电影/剧集：含「剧」（国产剧/电视剧/欧美剧…）→ tv，
 * 含「电影」→ movie；其余（动作片/动漫/综艺…）判不出，返回 undefined，不参与拆组。
 */
export function coarseKind(typeName?: string): CoarseKind | undefined {
  if (!typeName) return undefined;
  if (typeName.includes('剧')) return 'tv';
  if (typeName.includes('电影')) return 'movie';
  return undefined;
}

function buildGroup(name: string, year: string | undefined, items: SearchResultItem[]): AggregatedGroup {
  return {
    key: `${name}|${year ?? ''}|${items.map((i) => `${i.sourceKey}_${i.vodId}`).join(',')}`,
    name,
    year,
    typeName: items.find((i) => i.typeName)?.typeName,
    pic: items.find((i) => i.pic)?.pic,
    // 同一部剧各源文案详略不同（「全34集」/「完结」/「更新至34集」），推到统一结论，
    // 否则同一部剧的来源列表会看起来状态各异
    remarks: inferGroupRemarks(items.map((i) => i.remarks)),
    items,
  };
}

/**
 * 按可判定的键拆分一组条目：
 * - 出现 ≥2 个不同的可判定键值 → 按键值各成一组，判不出的条目自成一组（待定组）；
 * - 只有 ≤1 个可判定键值 → 不拆，判不出的条目并入（无从证明是另一部作品）。
 */
function splitBy<T>(
  items: SearchResultItem[],
  keyOf: (item: SearchResultItem) => T | undefined,
  make: (items: SearchResultItem[]) => void
): void {
  const keys = [...new Set(items.map(keyOf).filter((k): k is T => k !== undefined))];
  if (keys.length <= 1) {
    make(items);
    return;
  }
  for (const k of keys) make(items.filter((i) => keyOf(i) === k));
  const rest = items.filter((i) => keyOf(i) === undefined);
  if (rest.length) make(rest);
}

export function aggregateResults(list: SearchResultItem[]): AggregatedGroup[] {
  // 1) 按规范化片名分桶（保持首现顺序）
  const byTitle = new Map<string, SearchResultItem[]>();
  for (const item of list) {
    const k = normalizeTitle(item.name || '');
    if (!k) continue;
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k)!.push(item);
  }

  const groups: AggregatedGroup[] = [];
  for (const items of byTitle.values()) {
    // 展示名取组内首条的原始片名（服务端排序保证精确命中在前）
    const displayName = (items[0].name || '').trim();
    // 2) 年份校验拆分（同名翻拍），3) 每年内再做类型校验拆分（同名电影 vs 剧集）
    splitBy(items, (i) => i.year || undefined, (yearItems) => {
      const year = yearItems.find((i) => i.year)?.year;
      splitBy(yearItems, (i) => coarseKind(i.typeName), (kindItems) => {
        groups.push(buildGroup(displayName, year, kindItems));
      });
    });
  }
  return groups;
}
