/**
 * 「猜你喜欢」的信号映射（纯函数）。
 *
 * 信号来源只有两个，都是用户自己的真实数据：
 *  1. 收藏的分类（favorites.typeName，收藏时从源站详情带回）；
 *  2. 观看历史对应条目的分类（打开详情/历史回填时可得，缺失就跳过）。
 * 把 CMS 的分类名映射到豆瓣推荐的合法标签（与 douban-categories 的 MOVIE_TAGS/TV_TAGS 对齐），
 * 再用现成的 /api/douban 按标签取热门条目。没有信号 → 不出区块，绝不拿假数据充数。
 */

export interface RecommendTag {
  type: 'movie' | 'tv';
  tag: string;
}

const TV_KEYWORDS: [RegExp, string][] = [
  [/国产|大陆|内地/, '国产剧'],
  [/美剧|美国/, '美剧'],
  [/英剧|英国/, '英剧'],
  [/韩剧|韩国/, '韩剧'],
  [/日剧|日本.*剧/, '日剧'],
  [/港剧|香港|TVB/i, '港剧'],
  [/动画|动漫/, '日本动画'],
  [/综艺/, '综艺'],
  [/纪录片|纪录/, '纪录片'],
];

const MOVIE_KEYWORDS: [RegExp, string][] = [
  [/动画|动漫/, '动画'],
  [/韩国/, '韩国'],
  [/日本/, '日本'],
  [/欧美|美国|英国|法国|德国/, '欧美'],
  [/华语|国产|大陆|香港|台湾/, '华语'],
];

/** 单个分类名 → 豆瓣标签；判不出归属时按是否含「剧/电视」粗分到热门 */
export function typeNameToTag(typeName: string): RecommendTag | null {
  const name = (typeName || '').trim();
  if (!name) return null;
  const looksTv = /剧|电视|综艺|纪录|动漫|动画片/.test(name) && !/电影/.test(name);
  if (looksTv) {
    for (const [re, tag] of TV_KEYWORDS) if (re.test(name)) return { type: 'tv', tag };
    return { type: 'tv', tag: '热门' };
  }
  for (const [re, tag] of MOVIE_KEYWORDS) if (re.test(name)) return { type: 'movie', tag };
  if (/电影|片/.test(name)) return { type: 'movie', tag: '热门' };
  return null;
}

/**
 * 按出现频次取前 N 个标签（同频保持先出现顺序）。
 * 输入是分类名列表（收藏在前、历史在后，天然带权重顺序）。
 */
export function pickRecommendTags(typeNames: string[], limit = 2): RecommendTag[] {
  const counts = new Map<string, { tag: RecommendTag; count: number; order: number }>();
  typeNames.forEach((name, i) => {
    const tag = typeNameToTag(name);
    if (!tag) return;
    const key = `${tag.type}:${tag.tag}`;
    const cur = counts.get(key);
    if (cur) cur.count++;
    else counts.set(key, { tag, count: 1, order: i });
  });
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, limit)
    .map((v) => v.tag);
}
