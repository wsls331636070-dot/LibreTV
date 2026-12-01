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
