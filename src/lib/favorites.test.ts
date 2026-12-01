import { describe, expect, it } from 'vitest';
import {
  favoriteNeedsCheck,
  favoriteUpdateCount,
  favoriteUpdateLabel,
  hasFavoriteUpdate,
  sortFavorites,
  FAVORITE_CHECK_TTL_MS,
} from './favorites';

describe('favoriteUpdateCount', () => {
  it('未检查过时无更新', () => {
    expect(favoriteUpdateCount({ episodeCount: 12 })).toBe(0);
    expect(hasFavoriteUpdate({ episodeCount: 12 })).toBe(false);
  });

  it('最新集数大于基线时返回差值', () => {
    expect(favoriteUpdateCount({ episodeCount: 12, latestCount: 15 })).toBe(3);
    expect(favoriteUpdateLabel({ episodeCount: 12, latestCount: 15 })).toBe('更新至第 15 集');
  });

  it('源站删集不算更新', () => {
    expect(favoriteUpdateCount({ episodeCount: 12, latestCount: 10 })).toBe(0);
    expect(favoriteUpdateLabel({ episodeCount: 12, latestCount: 10 })).toBeNull();
  });
});

describe('favoriteNeedsCheck', () => {
  it('从未检查需要检查', () => {
    expect(favoriteNeedsCheck({}, 1_000_000)).toBe(true);
  });
  it('TTL 内跳过、过期后重查', () => {
    const now = 10 * FAVORITE_CHECK_TTL_MS;
    expect(favoriteNeedsCheck({ lastCheckedAt: now - 1000 }, now)).toBe(false);
    expect(favoriteNeedsCheck({ lastCheckedAt: now - FAVORITE_CHECK_TTL_MS - 1 }, now)).toBe(true);
  });
});

describe('sortFavorites', () => {
  it('有更新的排前面，同组按收藏时间倒序', () => {
    const a = { episodeCount: 1, latestCount: 1, addedAt: 300 };
    const b = { episodeCount: 1, latestCount: 5, addedAt: 100 };
    const c = { episodeCount: 2, latestCount: 2, addedAt: 200 };
    expect(sortFavorites([a, b, c])).toEqual([b, a, c]);
  });
});
