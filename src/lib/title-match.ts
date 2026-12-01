/**
* 片名匹配（纯函数，前后端共用，勿在此引入服务端模块）：
* 豆瓣元数据、弹幕、猜你喜欢的标题比对都走同一套归一化口径。
*/

/** 归一化片名：去空白与常见装饰，季数后缀折叠掉（「庆余年 第二季」→「庆余年」） */
export function normalizeTitleForMatch(raw: string): string {
let s = (raw || '').replace(/\s+/g, '').toLowerCase();
s = s.replace(/[·・:：\-—_()（）\[\]]/g, '');
s = s.replace(/第[一二三四五六七八九十\d]+[季部]/g, '');
s = s.replace(/(season|part)\d+$/g, '');
return s;
}

const CN_NUMERAL: Record<string, number> = {
一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** 提取季数（「第二季」→ 2）；没有季数标记返回 null */
export function seasonNumberOf(title: string): number | null {
const m = (title || '').match(/第\s*([一二三四五六七八九十]|\d+)\s*[季部]/);
if (!m) return null;
const n = /^\d+$/.test(m[1])? parseInt(m[1], 10): CN_NUMERAL[m[1]];
return typeof n === 'number'? n: null;
}
