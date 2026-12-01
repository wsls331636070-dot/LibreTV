import { describe, expect, it } from 'vitest';
import { aggregateResults, coarseKind } from './aggregate';
import type { SearchResultItem } from './types';

const item = (
  sourceKey: string,
  name: string,
  extra: Partial<SearchResultItem> = {}
): SearchResultItem => ({
  sourceKey,
  sourceName: sourceKey,
  vodId: `${sourceKey}-1`,
  name,
  ...extra,
});

describe('coarseKind', () => {
  it('按 typeName 粗判电影/剧集，判不出返回 undefined', () => {
    expect(coarseKind('国产剧')).toBe('tv');
    expect(coarseKind('电视剧')).toBe('tv');
    expect(coarseKind('欧美剧')).toBe('tv');
    expect(coarseKind('电影片')).toBe('movie');
    expect(coarseKind('动作片')).toBeUndefined();
    expect(coarseKind('动漫')).toBeUndefined();
    expect(coarseKind(undefined)).toBeUndefined();
    expect(coarseKind('')).toBeUndefined();
  });
});

describe('aggregateResults', () => {
  it('标点/空格写法不同的同名结果合并为一组，不丢条目', () => {
    const list = [
      item('a', '摔跤吧！爸爸'),
      item('b', '摔跤吧!爸爸'),
      item('c', ' 摔跤吧 ！ 爸爸 '),
    ];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(3);
    // 展示名取组内首条原名
    expect(groups[0].name).toBe('摔跤吧！爸爸');
  });

  it('不同影片不合并，总条目数守恒', () => {
    const list = [item('a', '流浪地球'), item('b', '流浪地球2'), item('c', '满江红')];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(3);
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(3);
  });

  it('同名不同年份（翻拍）按年份拆组', () => {
    const list = [
      item('a', '倩女幽魂', { year: '1987' }),
      item('b', '倩女幽魂', { year: '2020' }),
      item('c', '倩女幽魂', { year: '1987' }),
    ];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.year === '1987')?.items).toHaveLength(2);
    expect(groups.find((g) => g.year === '2020')?.items).toHaveLength(1);
  });

  it('只有一个年份时，无年份条目并入同组', () => {
    const list = [item('a', '让子弹飞', { year: '2010' }), item('b', '让子弹飞')];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(2);
    expect(groups[0].year).toBe('2010');
  });

  it('多个年份并存时，无年份条目自成待定组（不误并入某一版）', () => {
    const list = [
      item('a', '倩女幽魂', { year: '1987' }),
      item('b', '倩女幽魂', { year: '2020' }),
      item('c', '倩女幽魂'),
    ];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(3);
    expect(groups.find((g) => g.year === undefined)?.items).toHaveLength(1);
  });

  it('同名同年份但电影与剧集冲突时按类型拆组', () => {
    const list = [
      item('a', '繁花', { year: '2023', typeName: '国产剧' }),
      item('b', '繁花', { year: '2023', typeName: '电影片' }),
      item('c', '繁花', { year: '2023', typeName: '大陆剧' }),
    ];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(2);
    const sizes = groups.map((g) => g.items.length).sort();
    expect(sizes).toEqual([1, 2]);
  });

  it('类型判不出时不拆组（动作片与电影片同组）', () => {
    const list = [
      item('a', '功夫', { typeName: '动作片' }),
      item('b', '功夫', { typeName: '电影片' }),
      item('c', '功夫'),
    ];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(3);
  });

  it('空名条目跳过，组 key 互不相同', () => {
    const list = [item('a', ''), item('b', '  '), item('c', '功夫'), item('d', '功夫')];
    const groups = aggregateResults(list);
    expect(groups).toHaveLength(1);
    const keys = groups.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('保持传入顺序（服务端已排序）', () => {
    const list = [item('a', '乙片'), item('b', '甲片'), item('c', '乙片')];
    const groups = aggregateResults(list);
    expect(groups.map((g) => g.name)).toEqual(['乙片', '甲片']);
    expect(groups[0].items.map((i) => i.sourceKey)).toEqual(['a', 'c']);
  });
});
