import { describe, expect, it } from 'vitest';
import { normalizeTitleForMatch, parseDoubanMeta, pickDoubanMatch, type DoubanSuggestItem } from './douban-meta';

const subjects: DoubanSuggestItem[] = [
  { id: '25853071', title: '庆余年 第一季', year: '2019' },
  { id: '34937650', title: '庆余年 第二季', year: '2024' },
  { id: '999', title: '庆余年之特别篇', year: '2020' },
];

describe('normalizeTitleForMatch', () => {
  it('去空白与季数后缀', () => {
    expect(normalizeTitleForMatch('庆余年 第二季')).toBe('庆余年');
    expect(normalizeTitleForMatch('庆余年第一季')).toBe('庆余年');
  });
});

describe('pickDoubanMatch', () => {
  it('本篇名命中第一季条目', () => {
    expect(pickDoubanMatch('庆余年', subjects)?.id).toBe('25853071');
  });
  it('带季数查询优先同季条目，不串季', () => {
    expect(pickDoubanMatch('庆余年第二季', subjects)?.id).toBe('34937650');
  });
  it('完全不同的片名不匹配（宁缺毋滥）', () => {
    expect(pickDoubanMatch('三体', subjects)).toBeNull();
  });
});

describe('parseDoubanMeta', () => {
  it('组装评分与链接', () => {
    const meta = parseDoubanMeta(subjects[0], {
      rating: { value: 7.9, count: 100 },
      year: 2019,
      intro: ' 简介 ',
      pic: { large: 'https://img.example.com/p.jpg' },
    });
    expect(meta.rating).toBe(7.9);
    expect(meta.year).toBe('2019');
    expect(meta.summary).toBe('简介');
    expect(meta.url).toBe('https://movie.douban.com/subject/25853071/');
  });
  it('详情缺失时只保留 suggest 的年份与海报，评分缺省', () => {
    const meta = parseDoubanMeta({ ...subjects[0], img: 'https://img.example.com/s.jpg' }, null);
    expect(meta.rating).toBeUndefined();
    expect(meta.year).toBe('2019');
    expect(meta.cover).toBe('https://img.example.com/s.jpg');
  });
});
