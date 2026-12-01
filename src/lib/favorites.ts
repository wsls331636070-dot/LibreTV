import type { FavoriteEntry } from './db';

/**
 * 追剧更新判定（纯函数，UI 与检查逻辑共用）。
 * 只有「检查到的最新集数 > 用户基线集数」才算更新；
 * 源站删集（变少）不算更新，也不会把基线往下改。
 */
export function favoriteUpdateCount(fav: Pick<FavoriteEntry, 'episodeCount' | 'latestCount'>): number {
  if (fav.latestCount == null) return 0;
  return Math.max(0, fav.latestCount - fav.episodeCount);
}

export function hasFavoriteUpdate(fav: Pick<FavoriteEntry, 'episodeCount' | 'latestCount'>): boolean {
  return favoriteUpdateCount(fav) > 0;
}

/** 更新角标文案：`更新至第 X 集` */
export function favoriteUpdateLabel(fav: Pick<FavoriteEntry, 'episodeCount' | 'latestCount'>): string | null {
  if (!hasFavoriteUpdate(fav) || fav.latestCount == null) return null;
  return `更新至第 ${fav.latestCount} 集`;
}

/** 检查节流：上次检查距今不足该时长则跳过（收藏页打开时自动检查用） */
export const FAVORITE_CHECK_TTL_MS = 30 * 60 * 1000;

export function favoriteNeedsCheck(
  fav: Pick<FavoriteEntry, 'lastCheckedAt'>,
  now = Date.now()
): boolean {
  return !fav.lastCheckedAt || now - fav.lastCheckedAt > FAVORITE_CHECK_TTL_MS;
}

/** 按「有更新优先，其次最近收藏」排序，收藏页列表口径 */
export function sortFavorites<T extends Pick<FavoriteEntry, 'episodeCount' | 'latestCount' | 'addedAt'>>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const ua = hasFavoriteUpdate(a) ? 1 : 0;
    const ub = hasFavoriteUpdate(b) ? 1 : 0;
    if (ua !== ub) return ub - ua;
    return b.addedAt - a.addedAt;
  });
}
