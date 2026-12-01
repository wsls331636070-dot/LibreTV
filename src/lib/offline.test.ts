import { describe, expect, it } from 'vitest';
import { narrowMasterPlaylist } from './offline';

const MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
hi/index.m3u8
`;

describe('narrowMasterPlaylist', () => {
  it('只保留选定变体，hls.js 离线时不会选到未缓存档位', () => {
    const out = narrowMasterPlaylist(MASTER, 'https://cdn.example.com/v/master.m3u8', 'https://cdn.example.com/v/hi/index.m3u8');
    expect(out).toContain('hi/index.m3u8');
    expect(out).not.toContain('low/index.m3u8');
    expect(out.startsWith('#EXTM3U')).toBe(true);
  });

  it('找不到对应变体时退回整张清单', () => {
    const out = narrowMasterPlaylist(MASTER, 'https://cdn.example.com/v/master.m3u8', 'https://other.example.com/x.m3u8');
    expect(out).toBe(MASTER);
  });
});
