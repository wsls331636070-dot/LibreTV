import type { SourceConfig } from './types';

/**
 * 线路测速与自动优选（纯函数层）。
 * 测速口径与换源面板一致：详情接口往返耗时（ms），越小越快。
 * 自动切换刻意保守：必须「明显更快」才换，避免两个源差不多快时来回跳。
 */

export interface SpeedCandidate {
  source: SourceConfig;
  vodId: string;
  /** 测速是否成功（详情接口可达） */
  ok: boolean;
  /** 详情接口耗时（ms），失败时为空 */
  ms?: number;
  /** 该源的总集数（0 = 无可用资源） */
  episodes: number;
  error?: string;
}

/** 可用候选：测速成功且有集数，按耗时升序（同速保持原序） */
export function rankCandidates(candidates: SpeedCandidate[]): SpeedCandidate[] {
  return candidates
    .map((c, index) => ({ c, index }))
    .filter(({ c }) => c.ok && c.episodes > 0)
    .sort((a, b) => (a.c.ms ?? Infinity) - (b.c.ms ?? Infinity) || a.index - b.index)
    .map(({ c }) => c);
}

/** 明显更快的门槛：至少快 300ms 且快 40% 以上（当前源不可用时无门槛） */
export const AUTO_SWITCH_MIN_GAIN_MS = 300;
export const AUTO_SWITCH_MAX_RATIO = 0.6;
/** 只在起播早期自动换源：已看超过该秒数就不再打断（卡顿兜底换源不受此限） */
export const AUTO_SWITCH_EARLY_SECONDS = 90;

/**
 * 决定是否自动换源以及换到哪：
 * - 当前源不在候选里或测速失败 → 换到最快的可用源；
 * - 当前源可用 → 只有最快源明显更快时才换；
 * - 已在最快源 → 返回 null。
 */
export function pickAutoSwitchTarget(
  candidates: SpeedCandidate[],
  currentSourceKey: string,
  currentVodId: string
): SpeedCandidate | null {
  const ranked = rankCandidates(candidates);
  if (ranked.length === 0) return null;
  const fastest = ranked[0];
  const current = candidates.find(
    (c) => c.source.key === currentSourceKey && String(c.vodId) === String(currentVodId)
  );
  if (fastest.source.key === currentSourceKey && String(fastest.vodId) === String(currentVodId)) {
    return null;
  }
  if (!current || !current.ok || current.episodes === 0) return fastest;
  const curMs = current.ms ?? Infinity;
  const fastMs = fastest.ms ?? Infinity;
  if (fastMs + AUTO_SWITCH_MIN_GAIN_MS < curMs && fastMs < curMs * AUTO_SWITCH_MAX_RATIO) {
    return fastest;
  }
  return null;
}

/**
 * 卡顿/致命错误时的兜底换源目标：排除当前源后最快的可用源。
 * 与 pickAutoSwitchTarget 的区别：不看收益门槛——当前源已经播不动了。
 */
export function pickFallbackTarget(
  candidates: SpeedCandidate[],
  currentSourceKey: string,
  currentVodId: string
): SpeedCandidate | null {
  const ranked = rankCandidates(candidates).filter(
    (c) => !(c.source.key === currentSourceKey && String(c.vodId) === String(currentVodId))
  );
  return ranked[0] ?? null;
}

// —— 播放中自动换线（分片连续失败兜底续播）的会话级记账 ——
// 一次播放会话 = 同一部影片的同一集。换源不重置（否则两个坏源会无限对跳），
// 换集/换片才重置（由调用方按「标题+集数」建新状态）。

/** 一次会话内自动换线的次数上限，超限回落到手动换源面板 */
export const MAX_AUTO_FAILOVER_ATTEMPTS = 3;
/** 两次自动换线之间的最小间隔（毫秒）：防刚切过去的源秒挂时立刻再切、瞬间烧光次数 */
export const FAILOVER_COOLDOWN_MS = 15_000;

export interface FailoverState {
  /** 已自动换线次数 */
  attempts: number;
  /** 已试过的来源标识（`${sourceKey}_${vodId}`）：试过的不再重复试 */
  tried: Set<string>;
  /** 上次自动换线的时刻（Date.now()），0 = 还没换过 */
  lastSwitchAt: number;
}

export const candidateIdOf = (c: SpeedCandidate): string => `${c.source.key}_${c.vodId}`;

export function createFailoverState(currentSourceKey: string, currentVodId: string): FailoverState {
  return {
    attempts: 0,
    tried: new Set([`${currentSourceKey}_${currentVodId}`]),
    lastSwitchAt: 0,
  };
}

/**
 * 兜底换线目标：候选按速度排序，排除当前源与已试过的源后取最快。
 * 次数达上限、或距上次换线还在冷却期内时返回 null——调用方回落手动换源面板。
 */
export function pickFailoverTarget(
  candidates: SpeedCandidate[],
  state: FailoverState,
  currentSourceKey: string,
  currentVodId: string,
  now: number
): SpeedCandidate | null {
  if (state.attempts >= MAX_AUTO_FAILOVER_ATTEMPTS) return null;
  if (state.attempts > 0 && now - state.lastSwitchAt < FAILOVER_COOLDOWN_MS) return null;
  const ranked = rankCandidates(candidates).filter(
    (c) =>
      !(c.source.key === currentSourceKey && String(c.vodId) === String(currentVodId)) &&
      !state.tried.has(candidateIdOf(c))
  );
  return ranked[0] ?? null;
}

/** 记账：把目标记入已试、次数 +1、刷新冷却起点。调用方在真正发起切换时调用。 */
export function recordFailover(state: FailoverState, target: SpeedCandidate, now: number): void {
  state.tried.add(candidateIdOf(target));
  state.attempts += 1;
  state.lastSwitchAt = now;
}
