import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import { SESSION_COOKIE, signSession } from '@/lib/auth';
import type { CategoryResponse } from '@/lib/types';

/**
 * 分类浏览接口单测：题材映射命中、无此分类的源静默跳过、失败源进 failures、
 * 去重与分页 hasMore。上游一律 mock fetch，无真实网络。
 */

function cmsJson(obj: unknown): Response {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * cms-a：有动作片（2 页）与国产剧；cms-b：只有喜剧片（无动作分类）；
 * cms-c：分类接口直接 500。
 */
function mockUpstream(): void {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('cms-a.example')) {
      if (url.includes('ac=list')) {
        return cmsJson({
          class: [
            { type_id: 5, type_name: '动作片' },
            { type_id: 6, type_name: '喜剧片' },
            { type_id: 20, type_name: '国产剧' },
          ],
        });
      }
      if (url.includes('t=5') && url.includes('pg=1')) {
        return cmsJson({
          pagecount: 2,
          list: [
            { vod_id: 11, vod_name: '动作大片一', type_name: '动作片' },
            { vod_id: 12, vod_name: '动作大片二', type_name: '动作片' },
            // 同源同 vod_id 重复条目：聚合须去重
            { vod_id: 11, vod_name: '动作大片一', type_name: '动作片' },
          ],
        });
      }
      if (url.includes('t=5') && url.includes('pg=2')) {
        return cmsJson({
          pagecount: 2,
          list: [{ vod_id: 13, vod_name: '动作大片三', type_name: '动作片' }],
        });
      }
      return new Response('not found', { status: 404 });
    }
    if (url.includes('cms-b.example')) {
      if (url.includes('ac=list')) {
        return cmsJson({ class: [{ type_id: 6, type_name: '喜剧片' }] });
      }
      return new Response('not found', { status: 404 });
    }
    if (url.includes('cms-c.example')) {
      return new Response('server error', { status: 500 });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fn);
}

function makeRequest(body: unknown): Request {
  const { token } = signSession();
  const headers = new Headers({ 'Content-Type': 'application/json' });
  headers.set('Cookie', [SESSION_COOKIE, token].join('='));
  return new Request('https://local.test/api/category', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

const SOURCES = [
  { key: 'a', name: '源A', url: 'https://cms-a.example.com/api.php' },
  { key: 'b', name: '源B', url: 'https://cms-b.example.com/api.php' },
  { key: 'c', name: '源C', url: 'https://cms-c.example.com/api.php' },
];

beforeAll(() => {
  process.env.PASSWORD = 'test-password-123';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/category', () => {
  it('聚合命中源的结果并去重；无此分类的源跳过（不算失败）；失败源进 failures；hasMore 看 pagecount', async () => {
    mockUpstream();
    const res = await POST(makeRequest({ category: 'dongzuo', kind: 'all', page: 1, sources: SOURCES }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as CategoryResponse;
    // 页内按名称中文排序（拼音序：二 < 一），断言集合即可
    expect(data.list.map((i) => i.vodId).sort()).toEqual(['11', '12']);
    expect(data.list.every((i) => i.sourceKey === 'a')).toBe(true);
    expect(data.failures.map((f) => f.sourceKey)).toEqual(['c']);
    expect(data.hasMore).toBe(true);
    expect(data.page).toBe(1);
  });

  it('第二页 hasMore 为 false', async () => {
    mockUpstream();
    const res = await POST(makeRequest({ category: 'dongzuo', kind: 'all', page: 2, sources: SOURCES }));
    const data = (await res.json()) as CategoryResponse;
    expect(data.list.map((i) => i.vodId)).toEqual(['13']);
    expect(data.hasMore).toBe(false);
  });

  it('类型过滤：动作（电影类）在 tv 下无结果且不算失败', async () => {
    mockUpstream();
    const res = await POST(makeRequest({ category: 'dongzuo', kind: 'tv', page: 1, sources: SOURCES.slice(0, 2) }));
    const data = (await res.json()) as CategoryResponse;
    expect(data.list).toEqual([]);
    expect(data.failures).toEqual([]);
  });

  it('未知分类返回 400', async () => {
    mockUpstream();
    const res = await POST(makeRequest({ category: 'nope', page: 1, sources: SOURCES }));
    expect(res.status).toBe(400);
  });
});
