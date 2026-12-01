import { describe, expect, it } from 'vitest';
import { pickAutoSwitchTarget, pickFallbackTarget, rankCandidates, type SpeedCandidate } from './source-speed';
import type { SourceConfig } from './types';

const src = (key: string): SourceConfig => ({ key, name: key, url: `https://${key}.example.com` });
const cand = (key: string, ms?: number, episodes = 10, ok = true): SpeedCandidate => ({
  source: src(key),
  vodId: `id-${key}`,
  ok,
  ms,
  episodes,
});

describe('rankCandidates', () => {
  it('只保留可用且有集数的，按耗时升序', () => {
    const list = [cand('a', 500), cand('b', 100), cand('c', undefined, 10, false), cand('d', 50, 0)];
    expect(rankCandidates(list).map((c) => c.source.key)).toEqual(['b', 'a']);
  });
});

describe('pickAutoSwitchTarget', () => {
  it('已在最快源时不换', () => {
    const list = [cand('a', 100), cand('b', 900)];
    expect(pickAutoSwitchTarget(list, 'a', 'id-a')).toBeNull();
  });

  it('当前源失败时换到最快源', () => {
    const list = [cand('a', undefined, 10, false), cand('b', 800), cand('c', 300)];
    expect(pickAutoSwitchTarget(list, 'a', 'id-a')?.source.key).toBe('c');
  });

  it('差距不够明显时不换（防来回跳）', () => {
    const list = [cand('a', 1000), cand('b', 800)];
    expect(pickAutoSwitchTarget(list, 'a', 'id-a')).toBeNull();
  });

  it('明显更快时换', () => {
    const list = [cand('a', 2000), cand('b', 500)];
    expect(pickAutoSwitchTarget(list, 'a', 'id-a')?.source.key).toBe('b');
  });
});

describe('pickFallbackTarget', () => {
  it('排除当前源取最快', () => {
    const list = [cand('a', 100), cand('b', 400), cand('c', 200)];
    expect(pickFallbackTarget(list, 'a', 'id-a')?.source.key).toBe('c');
  });
  it('没有其他可用源时返回 null', () => {
    expect(pickFallbackTarget([cand('a', 100)], 'a', 'id-a')).toBeNull();
  });
});
