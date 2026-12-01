import { describe, expect, it } from 'vitest';
import {
  createFailoverState,
  FAILOVER_COOLDOWN_MS,
  MAX_AUTO_FAILOVER_ATTEMPTS,
  pickAutoSwitchTarget,
  pickFailoverTarget,
  pickFallbackTarget,
  rankCandidates,
  recordFailover,
  type SpeedCandidate,
} from './source-speed';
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

describe('自动换线记账（pickFailoverTarget / recordFailover）', () => {
  const list = [cand('a', 100), cand('b', 400), cand('c', 200), cand('d', 300)];

  it('初始状态把当前源记为已试，首选最快的未试源', () => {
    const state = createFailoverState('a', 'id-a');
    expect(pickFailoverTarget(list, state, 'a', 'id-a', 1000)?.source.key).toBe('c');
  });

  it('已试过的源不再重复选', () => {
    const state = createFailoverState('a', 'id-a');
    const t1 = pickFailoverTarget(list, state, 'a', 'id-a', 0)!;
    recordFailover(state, t1, 0);
    // 切到 c 之后再失败：当前源是 c，b/d 未试，取最快的 d
    const t2 = pickFailoverTarget(list, state, 'c', 'id-c', FAILOVER_COOLDOWN_MS + 1);
    expect(t2?.source.key).toBe('d');
  });

  it('冷却期内不换线（返回 null，调用方回落手动面板）', () => {
    const state = createFailoverState('a', 'id-a');
    recordFailover(state, cand('c', 200), 10_000);
    expect(pickFailoverTarget(list, state, 'c', 'id-c', 10_000 + FAILOVER_COOLDOWN_MS - 1)).toBeNull();
    expect(pickFailoverTarget(list, state, 'c', 'id-c', 10_000 + FAILOVER_COOLDOWN_MS)?.source.key).toBe('d');
  });

  it('次数达上限后不再自动换线', () => {
    const state = createFailoverState('a', 'id-a');
    let now = 0;
    let current = 'a';
    for (let i = 0; i < MAX_AUTO_FAILOVER_ATTEMPTS; i++) {
      const t = pickFailoverTarget(list, state, current, `id-${current}`, now);
      expect(t).not.toBeNull();
      recordFailover(state, t!, now);
      current = t!.source.key;
      now += FAILOVER_COOLDOWN_MS + 1;
    }
    expect(state.attempts).toBe(MAX_AUTO_FAILOVER_ATTEMPTS);
    expect(pickFailoverTarget(list, state, current, `id-${current}`, now)).toBeNull();
  });

  it('没有未试的可用源时返回 null', () => {
    const state = createFailoverState('a', 'id-a');
    state.tried.add('b_id-b');
    expect(pickFailoverTarget([cand('a', 100), cand('b', 200)], state, 'a', 'id-a', 0)).toBeNull();
  });
});
