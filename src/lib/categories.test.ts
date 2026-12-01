import { describe, expect, it } from 'vitest';
import {
  classKindOf,
  findCategory,
  matchClassIds,
  parseCmsClasses,
  UNIFIED_CATEGORIES,
  type CmsClass,
} from './categories';

const classes: CmsClass[] = [
  { id: '1', name: '电影片' },
  { id: '5', name: '动作片' },
  { id: '6', name: '喜剧片' },
  { id: '9', name: '科幻片' },
  { id: '20', name: '国产剧' },
  { id: '21', name: '古装剧' },
  { id: '22', name: '武侠剧' },
  { id: '30', name: '动漫' },
  { id: '31', name: '动画片' },
  { id: '40', name: '纪录片' },
  { id: '50', name: '伦理片' },
];

describe('parseCmsClasses', () => {
  it('解析 ac=list 的 class 数组（type_id 数字/字符串都收）', () => {
    const data = {
      class: [
        { type_id: 5, type_name: '动作片' },
        { type_id: '6', type_name: '喜剧片' },
        { type_id: 7 },
        { type_name: '无 id' },
        'garbage',
      ],
    };
    expect(parseCmsClasses(data)).toEqual([
      { id: '5', name: '动作片' },
      { id: '6', name: '喜剧片' },
    ]);
  });

  it('格式不对时返回空数组而不是抛错', () => {
    expect(parseCmsClasses(null)).toEqual([]);
    expect(parseCmsClasses({})).toEqual([]);
    expect(parseCmsClasses({ class: 'nope' })).toEqual([]);
  });
});

describe('classKindOf', () => {
  it('含剧→tv，含电影/片→movie，其余判不出', () => {
    expect(classKindOf('国产剧')).toBe('tv');
    expect(classKindOf('电影片')).toBe('movie');
    expect(classKindOf('动作片')).toBe('movie');
    expect(classKindOf('动漫')).toBeUndefined();
    expect(classKindOf('综艺')).toBeUndefined();
  });
});

describe('matchClassIds', () => {
  it('题材关键词包含匹配', () => {
    expect(matchClassIds(classes, findCategory('dongzuo')!, 'all')).toEqual(['5']);
    expect(matchClassIds(classes, findCategory('kehuan')!, 'all')).toEqual(['9']);
    expect(matchClassIds(classes, findCategory('jilupian')!, 'all')).toEqual(['40']);
  });

  it('动画同时命中「动画片」与「动漫」', () => {
    expect(matchClassIds(classes, findCategory('donghua')!, 'all')).toEqual(['30', '31']);
  });

  it('类型过滤只排除明确冲突的一侧：古装在 tv 下只剩古装剧，movie 下为空', () => {
    expect(matchClassIds(classes, findCategory('guzhuang')!, 'tv')).toEqual(['21']);
    expect(matchClassIds(classes, findCategory('guzhuang')!, 'movie')).toEqual([]);
    expect(matchClassIds(classes, findCategory('guzhuang')!, 'all')).toEqual(['21']);
  });

  it('判不出的分类（动漫）在电影/电视剧过滤下都保留', () => {
    expect(matchClassIds(classes, findCategory('donghua')!, 'tv')).toContain('30');
    expect(matchClassIds(classes, findCategory('donghua')!, 'movie')).toContain('30');
  });

  it('成人类名永不命中（家庭不吞伦理片）', () => {
    const withAdult: CmsClass[] = [...classes, { id: '51', name: '家庭伦理片' }];
    expect(matchClassIds(withAdult, findCategory('jiating')!, 'all')).toEqual([]);
  });

  it('匹配不到时返回空数组（该源跳过，不算失败）', () => {
    expect(matchClassIds(classes, findCategory('zhanzheng')!, 'all')).toEqual([]);
  });

  it('16 个统一分类齐备且 id 唯一', () => {
    expect(UNIFIED_CATEGORIES).toHaveLength(16);
    expect(new Set(UNIFIED_CATEGORIES.map((c) => c.id)).size).toBe(16);
  });
});
