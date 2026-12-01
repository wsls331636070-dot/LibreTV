import { describe, expect, it } from 'vitest';
import { buildImageCandidates, buildWsrvUrl } from './utils';

const DOUBAN = 'https://img1.doubanio.com/view/photo/s_ratio_poster/public/p2927002117.jpg';
const OTHER = 'https://cdn.example.com/poster/abc.jpg';

describe('buildWsrvUrl', () => {
  it('远程图生成 wsrv 裁剪地址（300×450、cover、webp）', () => {
    const u = buildWsrvUrl(DOUBAN);
    expect(u).toBe(
      `https://wsrv.nl/?url=${encodeURIComponent(DOUBAN)}&w=300&h=450&fit=cover&output=webp`
    );
  });

  it('本地/相对地址不经代理', () => {
    expect(buildWsrvUrl('/player-poster.png')).toBeUndefined();
    expect(buildWsrvUrl('poster.jpg')).toBeUndefined();
    expect(buildWsrvUrl(undefined)).toBeUndefined();
    expect(buildWsrvUrl('')).toBeUndefined();
  });

  it('已经是 wsrv 地址时不重复包装', () => {
    expect(buildWsrvUrl('https://wsrv.nl/?url=x')).toBeUndefined();
  });
});

describe('buildImageCandidates + posterCrop', () => {
  it('direct 模式：wsrv 在链首，原有链（直连→镜像→内置代理）完整保留作兜底', () => {
    const chain = buildImageCandidates(DOUBAN, 'direct', '', true);
    expect(chain[0]).toBe(buildWsrvUrl(DOUBAN));
    expect(chain).toContain(DOUBAN);
    expect(chain).toContain(`/api/proxy?url=${encodeURIComponent(DOUBAN)}`);
    expect(chain.length).toBeGreaterThan(2);
  });

  it('proxy 模式：wsrv 在链首，其后仍是内置代理与原图兜底', () => {
    const chain = buildImageCandidates(OTHER, 'proxy', '', true);
    expect(chain[0]).toBe(buildWsrvUrl(OTHER));
    expect(chain[1]).toBe(`/api/proxy?url=${encodeURIComponent(OTHER)}`);
    expect(chain).toContain(OTHER);
  });

  it('custom 模式不插入 wsrv（用户显式模板不被干预）', () => {
    const chain = buildImageCandidates(OTHER, 'custom', 'https://img.example.com/?u={url}', true);
    expect(chain).toEqual([`https://img.example.com/?u=${encodeURIComponent(OTHER)}`]);
  });

  it('未开启 posterCrop 时链与旧行为一致', () => {
    const chain = buildImageCandidates(OTHER, 'direct', '');
    expect(chain).toEqual([OTHER, `/api/proxy?url=${encodeURIComponent(OTHER)}`]);
  });

  it('相对地址即使开启 posterCrop 也不插入 wsrv', () => {
    const chain = buildImageCandidates('/local/poster.jpg', 'direct', '', true);
    expect(chain[0]).toBe('/local/poster.jpg');
    expect(chain.some((c) => c.includes('wsrv.nl'))).toBe(false);
  });
});
