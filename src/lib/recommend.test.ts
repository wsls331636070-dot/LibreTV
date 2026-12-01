import { describe, expect, it } from 'vitest';
import { pickRecommendTags, typeNameToTag } from './recommend';

describe('typeNameToTag', () => {
  it('国产剧集映射到国产剧', () => {
    expect(typeNameToTag('国产剧')).toEqual({ type: 'tv', tag: '国产剧' });
    expect(typeNameToTag('大陆剧')).toEqual({ type: 'tv', tag: '国产剧' });
  });
  it('动画电影映射到电影动画', () => {
    expect(typeNameToTag('动画电影')).toEqual({ type: 'movie', tag: '动画' });
  });
  it('普通电影分类给热门', () => {
    expect(typeNameToTag('动作片')).toEqual({ type: 'movie', tag: '热门' });
  });
  it('空分类返回 null', () => {
    expect(typeNameToTag('')).toBeNull();
    expect(typeNameToTag('  ')).toBeNull();
  });
});

describe('pickRecommendTags', () => {
  it('按频次取前二', () => {
    const tags = pickRecommendTags(['国产剧', '韩剧', '国产剧', '动作片']);
    expect(tags).toEqual([
      { type: 'tv', tag: '国产剧' },
      { type: 'tv', tag: '韩剧' },
    ]);
  });
  it('无信号返回空', () => {
    expect(pickRecommendTags([])).toEqual([]);
    expect(pickRecommendTags([''])).toEqual([]);
  });
});
