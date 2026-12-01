import { describe, expect, it } from 'vitest';
import { capDanmakuComments, danmakuIndexAt, parseBilibiliDanmakuXml, parseDandanplayComments } from './danmaku';

describe('parseBilibiliDanmakuXml', () => {
  it('解析滚动弹幕并按时间排序，过滤顶部/底部弹幕', () => {
    const xml = `<i>
      <d p="12.5,1,25,16777215,0,0,0,0">后出现的</d>
      <d p="3.2,1,25,16711680,0,0,0,0">红色弹幕</d>
      <d p="5,5,25,16777215,0,0,0,0">顶部弹幕应过滤</d>
      <d p="7,4,25,16777215,0,0,0,0">底部弹幕应过滤</d>
      <d p="9,1,25,16777215,0,0,0,0">带&lt;实体&gt;的</d>
    </i>`;
    const list = parseBilibiliDanmakuXml(xml);
    expect(list.map((c) => c.text)).toEqual(['红色弹幕', '带<实体>的', '后出现的']);
    expect(list[0].color).toBe('#ff0000');
    expect(list[1].color).toBeUndefined();
  });
});

describe('parseDandanplayComments', () => {
  it('只取滚动模式并转换颜色', () => {
    const list = parseDandanplayComments([
      { p: '10.5,1,16777215,uid', m: '白色滚动' },
      { p: '11,4,16777215,uid', m: '顶部不要' },
      { p: '12,1,255,uid', m: '蓝色' },
    ]);
    expect(list).toHaveLength(2);
    expect(list[1].color).toBe('#0000ff');
  });
});

describe('capDanmakuComments', () => {
  it('超限时均匀抽稀且保留首尾分布', () => {
    const list = Array.from({ length: 100 }, (_, i) => ({ t: i, text: `${i}` }));
    const capped = capDanmakuComments(list, 10);
    expect(capped).toHaveLength(10);
    expect(capped[0].t).toBe(0);
    expect(capped[9].t).toBe(90);
  });
});

describe('danmakuIndexAt', () => {
  it('二分定位发放指针', () => {
    const list = [1, 3, 5, 9].map((t) => ({ t, text: '' }));
    expect(danmakuIndexAt(list, 0)).toBe(0);
    expect(danmakuIndexAt(list, 3)).toBe(1);
    expect(danmakuIndexAt(list, 4)).toBe(2);
    expect(danmakuIndexAt(list, 99)).toBe(4);
  });
});
