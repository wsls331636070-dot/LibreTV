import { isAdultContent } from './cms-parser';

/**
 * 统一题材分类 → 各源 CMS 分类名的映射与匹配（纯函数层）。
 *
 * 背景：16 个点播源都是苹果 CMS，分类命名各不相同（动作片/动作电影/动作…），
 * 且电视剧多按地区分（国产剧/韩剧），题材只出现在部分子类名里。
 * 策略：统一题材给一组关键词，对源站分类名做包含匹配，命中即取该分类 id
 * 拉列表（ac=videolist&t=<id>）；匹配不到的源跳过（逐源容错，不算失败）。
 * 成人类名（伦理片等）永不参与题材匹配——分类浏览是发现入口，
 * 成人内容仍走搜索 + 既有过滤设置。
 */

export interface UnifiedCategory {
  id: string;
  label: string;
  /** 源站分类名包含任一关键词即视为该题材 */
  keywords: string[];
}

export const UNIFIED_CATEGORIES: UnifiedCategory[] = [
  { id: 'juqing', label: '剧情', keywords: ['剧情'] },
  { id: 'xiju', label: '喜剧', keywords: ['喜剧'] },
  { id: 'dongzuo', label: '动作', keywords: ['动作'] },
  { id: 'aiqing', label: '爱情', keywords: ['爱情'] },
  { id: 'kehuan', label: '科幻', keywords: ['科幻'] },
  { id: 'xuanyi', label: '悬疑', keywords: ['悬疑'] },
  { id: 'jingsong', label: '惊悚', keywords: ['惊悚'] },
  { id: 'kongbu', label: '恐怖', keywords: ['恐怖'] },
  { id: 'fanzui', label: '犯罪', keywords: ['犯罪'] },
  { id: 'donghua', label: '动画', keywords: ['动画', '动漫'] },
  { id: 'jilupian', label: '纪录片', keywords: ['纪录'] },
  { id: 'zongyi', label: '综艺', keywords: ['综艺'] },
  { id: 'guzhuang', label: '古装', keywords: ['古装'] },
  { id: 'wuxia', label: '武侠', keywords: ['武侠'] },
  { id: 'zhanzheng', label: '战争', keywords: ['战争'] },
  { id: 'jiating', label: '家庭', keywords: ['家庭'] },
];

export function findCategory(id: string): UnifiedCategory | undefined {
  return UNIFIED_CATEGORIES.find((c) => c.id === id);
}

/** 类型维度：全部 / 电影 / 电视剧 */
export type CategoryKind = 'all' | 'movie' | 'tv';

/** 源站的一个分类（ac=list 的 class 条目） */
export interface CmsClass {
  id: string;
  name: string;
}

/** 解析 ac=list 响应 → 分类列表；格式不对时返回空数组（该源视为无分类） */
export function parseCmsClasses(data: unknown): CmsClass[] {
  if (!data || typeof data !== 'object') return [];
  const raw = (data as { class?: unknown }).class;
  if (!Array.isArray(raw)) return [];
  const out: CmsClass[] = [];
  for (const entry of raw) {
    const e = entry as Record<string, unknown>;
    const id = e?.type_id;
    const name = typeof e?.type_name === 'string' ? e.type_name.trim() : '';
    if ((typeof id !== 'number' && typeof id !== 'string') || !name) continue;
    out.push({ id: String(id), name });
  }
  return out;
}

/**
 * 由分类名粗判电影/电视剧：含「剧」→ tv；含「电影」或「片」→ movie；
 * 其余（动漫/综艺…）判不出，返回 undefined——类型过滤时只排除明确冲突的一侧，
 * 判不出的分类在电影/电视剧两个过滤下都保留。
 */
export function classKindOf(name: string): 'movie' | 'tv' | undefined {
  if (name.includes('剧')) return 'tv';
  if (name.includes('电影') || name.includes('片')) return 'movie';
  return undefined;
}

/** 每源每题材最多取的分类数：防个别源同题材拆出十几个子类时请求爆炸 */
export const MAX_CLASSES_PER_SOURCE = 3;

/**
 * 在一个源的分类表里找属于某统一题材（+类型过滤）的分类 id 列表。
 * 包含匹配；成人类名跳过；结果去重并截断到 MAX_CLASSES_PER_SOURCE。
 */
export function matchClassIds(
  classes: CmsClass[],
  category: UnifiedCategory,
  kind: CategoryKind
): string[] {
  const ids: string[] = [];
  for (const cls of classes) {
    if (isAdultContent(cls.name)) continue;
    if (!category.keywords.some((k) => cls.name.includes(k))) continue;
    const ck = classKindOf(cls.name);
    if (kind === 'movie' && ck === 'tv') continue;
    if (kind === 'tv' && ck === 'movie') continue;
    if (!ids.includes(cls.id)) ids.push(cls.id);
    if (ids.length >= MAX_CLASSES_PER_SOURCE) break;
  }
  return ids;
}
