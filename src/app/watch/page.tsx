'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <Spinner size="lg" />
    </div>
  ),
});
import { EmptyState, LoadingState, Spinner } from '@/components/states';
import { SwitchSourceModal } from '@/components/switch-source';
import { SkipMarkPanel } from '@/components/skip-mark-panel';
import {
  endingTailSeconds,
  skipMarkKey,
  validateSegment,
  withEndingTail,
  type SkipSegment,
} from '@/lib/skip-marks';
import type { PlayerSkipApi } from '@/components/player-shell';
import { useToast } from '@/components/toast';
import { enqueueDownload } from '@/components/download-manager';
import { FavoriteButton } from '@/components/favorite-button';
import { cacheEpisodeOffline } from '@/lib/offline';
import { useLiveQuery } from 'dexie-react-hooks';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { resolveSource, useAppStore } from '@/lib/store';
import { qualityKey } from '@/lib/quality';
import {
  clearProgress,
  progressKeyOf,
  saveProgress,
  updateHistoryProgress,
  upsertHistory,
  db,
} from '@/lib/db';
import { buildWatchUrl, cn, formatTime } from '@/lib/utils';
import {
  AUTO_SWITCH_EARLY_SECONDS,
  candidateIdOf,
  createFailoverState,
  pickAutoSwitchTarget,
  pickFailoverTarget,
  recordFailover,
  type FailoverState,
  type SpeedCandidate,
} from '@/lib/source-speed';

/**
 * 播放页（唯一入口，替代旧版 watch.html → player.html 跳转链）。
 * 状态全部由 URL 驱动：/watch?source=xx&id=..&index=..&title=..
 * 集数列表由服务端详情接口获取；进度与历史走 IndexedDB。
 */
export default function WatchPage() {
  return (
    <Suspense>
      <WatchContent />
    </Suspense>
  );
}

function WatchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const store = useAppStore();
  const { verified } = useAuth();
  const { toast } = useToast();

  const sourceKey = searchParams.get('source') || '';
  const vodId = searchParams.get('id') || '';
  const directUrl = searchParams.get('url') || '';
  const titleParam = searchParams.get('title') || '';
  const indexParam = parseInt(searchParams.get('index') || '0', 10) || 0;

  const [reversed, setReversed] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [skipPanelOpen, setSkipPanelOpen] = useState(false);
  // 播放器对外暴露的精确时间读取接口（「记录当前」用），随播放器卸载置空
  const playerApiRef = useRef<PlayerSkipApi | null>(null);
  // 播放框：小屏「跳过标记」抽屉要按它的底边算剩余高度，避免压住画面
  const playerFrameRef = useRef<HTMLDivElement | null>(null);
  const [sheetMaxHeight, setSheetMaxHeight] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!skipPanelOpen) return;
    const measure = () => {
      // 桌面端抽屉贴右侧、整屏高，不受播放器位置影响
      if (window.matchMedia('(min-width: 1024px)').matches) {
        setSheetMaxHeight(undefined);
        return;
      }
      const box = playerFrameRef.current?.getBoundingClientRect();
      if (!box) {
        setSheetMaxHeight(undefined);
        return;
      }
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const room = viewport - box.bottom - 12;
      // 不超过视口 60%；矮窗下最多压到 160px，再小就没法用了
      setSheetMaxHeight(Math.round(Math.max(160, Math.min(viewport * 0.6, room))));
    };
    measure();
    // 只在打开与尺寸变化时测：跟着滚动实时改高度会让抽屉边滚边长，很晃
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [skipPanelOpen]);

  const source = resolveSource(store, sourceKey, {
    url: searchParams.get('sourceUrl') || undefined,
    detail: searchParams.get('detail') || undefined,
  });

  // 详情查询：无 id（纯直连链接分享）时跳过
  const detailQuery = useQuery({
    queryKey: ['detail', sourceKey, vodId, source?.url],
    queryFn: ({ signal }) => api.detail(vodId, source!, signal),
    enabled: Boolean(source && vodId && verified),
    staleTime: 5 * 60_000,
  });

  const episodes = useMemo(() => detailQuery.data?.episodes ?? [], [detailQuery.data]);
  const videoTitle = titleParam || detailQuery.data?.videoInfo?.title || '未知视频';

  // 当前播放地址：优先取剧集列表中的当前集，其次直连 URL 参数
  const currentUrl = useMemo(() => {
    if (episodes.length > 0) {
      const idx = Math.min(Math.max(indexParam, 0), episodes.length - 1);
      return episodes[idx] || directUrl;
    }
    return directUrl;
  }, [episodes, indexParam, directUrl]);

  const currentIndex = useMemo(() => {
    if (episodes.length > 0) return Math.min(Math.max(indexParam, 0), episodes.length - 1);
    return indexParam;
  }, [episodes, indexParam]);

  // 跳过片段按剧名记忆：换集不变，换源到同名资源也能命中。
  // 标题缺失（直连链接）时退回 source:vodId，至少保证本源本片可用。
  const skipMarkFallback = `${sourceKey}:${vodId || currentUrl}`;
  const markKey = useMemo(
    () => skipMarkKey(videoTitle, skipMarkFallback),
    [videoTitle, skipMarkFallback]
  );
  const skipMark = store.skipMarks[markKey];
  const markedCount = skipMark?.segments.length ?? 0;

  // —— 线路测速与自动优选（功能：自动测速选源）——
  // 进入播放页后在后台对「同名资源」的各源测速（口径同换源面板：详情接口耗时），
  // 结果缓存于此：起播早期当前源明显更慢 → 自动切最快源；播放致命错误 → 兜底切下一个最快源。
  // 离线缓存本集的进度态（按钮文案直接呈现）
  const [offlineState, setOfflineState] = useState<{ status: 'idle' | 'working' | 'done' | 'error'; done: number; total: number }>({
    status: 'idle',
    done: 0,
    total: 0,
  });
  // 已缓存过的集打开时直接显示「已缓存本集」
  const offlineRecord = useLiveQuery(
    () => (vodId ? db.offlineEpisodes.get(`${sourceKey}:${vodId}:${currentIndex}`) : undefined),
    [sourceKey, vodId, currentIndex]
  );
  useEffect(() => {
    if (offlineRecord) {
      setOfflineState((s) =>
        s.status === 'working' ? s : { status: 'done', done: offlineRecord.segments, total: offlineRecord.segments }
      );
    } else {
      setOfflineState((s) => (s.status === 'working' ? s : { status: 'idle', done: 0, total: 0 }));
    }
  }, [offlineRecord]);
  const speedCandidatesRef = useRef<SpeedCandidate[]>([]);
  const speedRunKeyRef = useRef('');
  const autoSwitchDoneRef = useRef(false);
  // 自动换线记账（次数上限/冷却/已试排除）：以「影片+集数」为会话，换源不重置、换集才重置
  const failoverRef = useRef<FailoverState | null>(null);
  const failoverKeyRef = useRef('');
  const failoverState = (): FailoverState => {
    const key = `${videoTitle}|${currentIndex}`;
    if (failoverKeyRef.current !== key || !failoverRef.current) {
      failoverKeyRef.current = key;
      failoverRef.current = createFailoverState(sourceKey, vodId);
    }
    return failoverRef.current;
  };

  const switchToCandidate = useCallback(
    (c: SpeedCandidate, message: string) => {
      const position = Math.floor(playerApiRef.current?.getCurrentTime() ?? 0);
      const targetIndex = currentIndex < c.episodes ? currentIndex : 0;
      const url =
        buildWatchUrl({
          sourceKey: c.source.key,
          vodId: c.vodId,
          index: targetIndex,
          title: videoTitle,
          sourceUrl: c.source.url,
          detail: c.source.detail,
        }) + (position > 5 ? `&position=${position}` : '');
      toast(message, 'success');
      router.replace(url, { scroll: false });
    },
    [currentIndex, router, toast, videoTitle]
  );

  useEffect(() => {
    if (!verified || !vodId || !store.autoFastestSource) return;
    const runKey = `${sourceKey}:${vodId}`;
    if (speedRunKeyRef.current === runKey) return;
    speedRunKeyRef.current = runKey;
    autoSwitchDoneRef.current = false;

    // 候选源 = 已勾选源 + 当前源（分享链接进来的源可能没勾选，也要参与测速比较）
    const seen = new Set<string>();
    const sources = [...store.selectedKeys.map((k) => resolveSource(store, k)), source].filter(
      (s): s is NonNullable<typeof s> => {
        if (!s || seen.has(s.key)) return false;
        seen.add(s.key);
        return true;
      }
    );
    if (sources.length < 2) return;

    const controller = new AbortController();
    (async () => {
      try {
        const { list } = await api.search(videoTitle, sources, store.yellowFilter, {
          signal: controller.signal,
        });
        const title = videoTitle.trim();
        const matched: { source: (typeof sources)[number]; vodId: string }[] = [];
        for (const s of sources) {
          const hits = list.filter((r) => r.sourceKey === s.key);
          const hit =
            hits.find((r) => (r.name || '').trim() === title) ??
            hits.find((r) => (r.name || '').trim().startsWith(title));
          if (hit) matched.push({ source: s, vodId: hit.vodId });
        }
        // 当前源本身必须在候选里（搜索没命中时用当前 id 兜底），否则无从比较
        if (!matched.some((m) => m.source.key === sourceKey)) {
          const cur = sources.find((s) => s.key === sourceKey);
          if (cur) matched.push({ source: cur, vodId });
        }
        const candidates = await Promise.all(
          matched.map(async (m) => {
            const r = await api.detailSpeed(m.vodId, m.source, controller.signal);
            return {
              source: m.source,
              vodId: m.vodId,
              ok: r.ok,
              ms: r.ms,
              episodes: r.detail?.episodes.length ?? 0,
              error: r.error,
            } satisfies SpeedCandidate;
          })
        );
        if (controller.signal.aborted) return;
        speedCandidatesRef.current = candidates;

        // 起播早期自动优选：已看太久就不打断了（卡顿兜底走 onRequestSwitchSource）
        if (autoSwitchDoneRef.current) return;
        const target = pickAutoSwitchTarget(candidates, sourceKey, vodId);
        if (!target) return;
        const position = playerApiRef.current?.getCurrentTime() ?? 0;
        if (position > AUTO_SWITCH_EARLY_SECONDS) return;
        autoSwitchDoneRef.current = true;
        // 优选切走的目标也记入已试：之后真卡住时兜底换线不会再切回这个慢源
        failoverState().tried.add(candidateIdOf(target));
        switchToCandidate(
          target,
          `已自动切换到更快的「${target.source.name}」${target.ms != null ? `（${target.ms}ms）` : ''}`
        );
      } catch {
        // 测速是增强项：失败就维持当前源手动播放，不打扰用户
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, sourceKey, vodId, videoTitle, store.autoFastestSource]);

  /**
   * 播放器判源不可用时（分片连续失败/致命错误）：优先自动换线续播——
   * 按测速取最快的未试来源，保留当前进度与集数（switchToCandidate 内处理）；
   * 次数用完（3 次）、冷却中、或没有备用源时，回落到手动换源面板。
   */
  const handleRequestSwitchSource = useCallback(
    (reason: string) => {
      if (store.autoFastestSource) {
        const state = failoverState();
        const target = pickFailoverTarget(
          speedCandidatesRef.current,
          state,
          sourceKey,
          vodId,
          Date.now()
        );
        if (target) {
          recordFailover(state, target, Date.now());
          switchToCandidate(
            target,
            reason
              ? `线路不稳定（${reason}），已自动切换到「${target.source.name}」续播`
              : `线路不稳定，已自动切换到「${target.source.name}」续播`
          );
          return;
        }
      }
      setSwitchOpen(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.autoFastestSource, currentIndex, sourceKey, vodId, switchToCandidate]
  );

  // 中段两步态的起点：页面层持有，面板按钮与 Shift+S/E 共用同一份状态
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  // 换集清空中段两步态：起点属于上一集，不能和新集的位置拼成区间
  useEffect(() => setPendingStart(null), [sourceKey, vodId, currentIndex]);

  const goEpisode = useCallback(
    (index: number) => {
      const sp = new URLSearchParams(searchParams.toString());
      sp.set('index', String(index));
      sp.set('url', episodes[index] || directUrl);
      sp.delete('position');
      router.replace(`/watch?${sp.toString()}`, { scroll: false });
    },
    [router, searchParams, episodes, directUrl]
  );

  // 进度恢复优先级：URL position 参数 > IndexedDB 记录
  const getRestorePosition = useCallback(async () => {
    const urlPos = parseInt(searchParams.get('position') || '0', 10) || 0;
    if (urlPos > 0) return urlPos;
    if (!vodId) return 0;
    const entry = await db.progress.get(progressKeyOf(sourceKey, vodId, currentIndex));
    return entry?.position ?? 0;
  }, [searchParams, sourceKey, vodId, currentIndex]);

  // 写入观看历史（进入页面即记录，进度后续增量更新）
  useEffect(() => {
    if (!verified || !sourceKey || !currentUrl) return;
    const timer = setTimeout(() => {
      upsertHistory({
        sourceKey,
        sourceUrl: source?.url,
        vodId: vodId || currentUrl,
        title: videoTitle,
        pic: detailQuery.data?.videoInfo?.cover,
        episodeIndex: currentIndex,
        totalEpisodes: episodes.length,
        playbackPosition: 0,
        duration: 0,
        timestamp: Date.now(),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, sourceKey, vodId, currentIndex, videoTitle, currentUrl]);

  // 播放中与暂停时的进度落盘逻辑一致，共用同一回调
  const handleProgress = useCallback(
    (position: number, duration: number) => {
      if (vodId) {
        saveProgress(sourceKey, vodId, currentIndex, position, duration).catch(() => {});
        updateHistoryProgress(sourceKey, vodId || currentUrl, position, duration).catch(() => {});
      }
    },
    [sourceKey, vodId, currentIndex, currentUrl]
  );

  // 自动连播的 800ms 延迟切集要在卸载时取消，避免离开页面后跳转
  const autoNextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (autoNextTimer.current) clearTimeout(autoNextTimer.current);
  }, []);

  const handleEnded = useCallback(() => {
    if (vodId) clearProgress(sourceKey, vodId, currentIndex).catch(() => {});
    if (store.autoplayNext && currentIndex < episodes.length - 1) {
      autoNextTimer.current = setTimeout(() => goEpisode(currentIndex + 1), 800);
    }
  }, [store.autoplayNext, currentIndex, episodes.length, goEpisode, sourceKey, vodId]);

  // 快捷键（Shift+I/O/S/E）记录片段：校验后写入
  const handleRecordSegment = useCallback(
    (raw: SkipSegment) => {
      const duration = playerApiRef.current?.getDuration() ?? 0;
      const existing = useAppStore.getState().skipMarks[markKey]?.segments ?? [];
      // 与面板同一套规则：片尾写入前先换算成「距结尾多长」，跨集才能各自倒算起点
      const segment = withEndingTail(raw, duration);
      const error = validateSegment(segment, duration, existing);
      if (error) {
        toast(error, 'error');
        return;
      }
      useAppStore.getState().setSkipMark(markKey, [...existing, segment]);
      const label =
        segment.type === 'opening' ? '片头结束' : segment.type === 'ending' ? '片尾开始' : '中段片段';
      const tail = endingTailSeconds(segment);
      // 中段命中时的表现取决于全局「自动跳过片段」，记完就说清楚，避免"标了却没反应"
      const hint =
        segment.type === 'middle'
          ? useAppStore.getState().autoSkipSegments
            ? '，命中时将自动跳过'
            : '，命中时显示跳过按钮'
          : segment.type === 'ending' && tail !== null
            ? `，最后 ${formatTime(tail)} 会被跳过（各集按本集时长倒算起点）`
            : '';
      toast(`已记录${label}${hint}`, 'success');
    },
    [markKey, toast]
  );

  // Alt+←/→ 集数切换快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        goEpisode(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && currentIndex < episodes.length - 1) {
        e.preventDefault();
        goEpisode(currentIndex + 1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [currentIndex, episodes.length, goEpisode]);

  const orderedEpisodes = reversed ? [...episodes].map((_, i) => episodes.length - 1 - i) : episodes.map((_, i) => i);

  if (!verified) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-faint text-sm">等待访问验证...</p>
      </div>
    );
  }

  if (!source) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <h1 className="text-content font-medium mb-2">点播源不存在</h1>
          <p className="text-sm text-muted mb-4">
            该视频来自点播源「{sourceKey}」，但它可能已被删除。请在设置中重新添加后重试。
          </p>
          <Link href="/" className="btn-primary">返回首页</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col page-enter">
      <header className="sticky top-0 z-40 glass-bar border-b border-line/60 pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 h-14 flex items-center gap-1.5 sm:gap-3">
          <BackButton />
          <HomeButton />
          <div className="min-w-0">
            <h1 className="text-sm font-medium text-content truncate">{videoTitle}</h1>
            <p className="text-xs text-faint">
              {source.name}
              {episodes.length > 0 && ` · 第 ${currentIndex + 1}/${episodes.length} 集`}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
            {vodId && (
              <FavoriteButton
                target={{
                  sourceKey,
                  sourceUrl: source?.url,
                  vodId,
                  title: videoTitle,
                  pic: detailQuery.data?.videoInfo?.cover,
                  typeName: detailQuery.data?.videoInfo?.typeName,
                  year: detailQuery.data?.videoInfo?.year,
                  episodeCount: episodes.length || undefined,
                }}
              />
            )}
            <button
              className="btn-ghost btn-sm"
              disabled={!currentUrl || offlineState.status === 'working'}
              onClick={() => {
                if (!currentUrl || !vodId) return;
                setOfflineState({ status: 'working', done: 0, total: 0 });
                void cacheEpisodeOffline(
                  {
                    episodeKey: `${sourceKey}:${vodId}:${currentIndex}`,
                    sourceKey,
                    sourceUrl: source?.url,
                    vodId,
                    title: videoTitle,
                    pic: detailQuery.data?.videoInfo?.cover,
                    episodeIndex: currentIndex,
                    url: currentUrl,
                  },
                  (p) => setOfflineState({ status: 'working', done: p.done, total: p.total })
                )
                  .then(({ segments, bytes }) => {
                    setOfflineState({ status: 'done', done: segments, total: segments });
                    toast(
                      `已离线缓存第 ${currentIndex + 1} 集（${segments} 个分片，${(bytes / 1024 / 1024).toFixed(1)} MB），断网打开本集即可播放`,
                      'success'
                    );
                  })
                  .catch((err: unknown) => {
                    setOfflineState({ status: 'error', done: 0, total: 0 });
                    toast(err instanceof Error ? err.message : '离线缓存失败', 'error');
                  });
              }}
            >
              <Icon name="download" className="w-3.5 h-3.5" />
              {offlineState.status === 'working'
                ? offlineState.total > 0
                  ? `缓存中 ${offlineState.done}/${offlineState.total}`
                  : '缓存中...'
                : offlineState.status === 'done'
                  ? '已缓存本集'
                  : '离线缓存'}
            </button>
            <button
              className="btn-ghost btn-sm"
              onClick={() => {
                if (!currentUrl) return;
                enqueueDownload({
                  url: currentUrl,
                  // 多集才带集数后缀；单集影片（含电影）文件名就是纯标题
                  title: `${videoTitle}${episodes.length > 1 ? ` 第${currentIndex + 1}集` : ''}`,
                  format: 'MP4',
                });
                // 「已加入下载队列」由 DownloadManager 在真正入队后提示：
                // 这里先提示的话，用户随后取消保存位置会出现「已加入→已取消」的矛盾
              }}
            >
              {/* 手机上顶栏放不下完整按钮：只留图标，aria-label 保证可访问性 */}
              <Icon name="download" className="w-4 h-4 sm:hidden" />
              <span className="hidden sm:inline">下载本集</span>
              <span className="sr-only sm:hidden">下载本集</span>
            </button>
            <button className="btn-ghost btn-sm" onClick={() => setSwitchOpen(true)}>
              切换资源
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-4">
          <div>
            <div ref={playerFrameRef} className="aspect-video bg-black rounded-lg overflow-hidden">
              {currentUrl ? (
                <PlayerShell
                  url={currentUrl}
                  title={videoTitle}
                  adFilter={store.adFilter}
                  autoplayNext={store.autoplayNext}
                  skipMark={skipMark}
                  autoSkipSegments={store.autoSkipSegments}
                  volumeBoost={store.volumeBoost}
                  miniProgressBar={store.miniProgressBar}
                  pendingStart={pendingStart}
                  onPendingStart={setPendingStart}
                  onPlayerApi={(api) => { playerApiRef.current = api; }}
                  onRecordSegment={handleRecordSegment}
                  episodeKey={`${sourceKey}:${vodId}:${currentIndex}`}
                  nextUrl={currentIndex + 1 < episodes.length ? episodes[currentIndex + 1] : undefined}
                  nextEpisodeKey={currentIndex + 1 < episodes.length ? `${sourceKey}:${vodId}:${currentIndex + 1}` : undefined}
                  getRestorePosition={getRestorePosition}
                  onTimeUpdate={handleProgress}
                  onPause={handleProgress}
                  onEnded={handleEnded}
                  onRequestSwitchSource={handleRequestSwitchSource}
                  danmakuTitle={videoTitle}
                  danmakuEpisode={currentIndex + 1}
                  danmakuEnabled={store.danmakuEnabled}
                  danmakuOpacity={store.danmakuOpacity}
                  onDanmakuToggle={() => {
                    const next = !store.danmakuEnabled;
                    store.updateSettings({ danmakuEnabled: next });
                    toast(next ? '弹幕已开启' : '弹幕已关闭', 'info');
                  }}
                  hasPrevEpisode={currentIndex > 0}
                  hasNextEpisode={episodes.length > 0 && currentIndex < episodes.length - 1}
                  onPrevEpisode={() => goEpisode(currentIndex - 1)}
                  onNextEpisode={() => goEpisode(currentIndex + 1)}
                  onQuality={(height) => {
                    // 播放实测是最权威的画质来源，回写后搜索列表里该「源 + 影片」直接显示
                    if (!sourceKey || !vodId) return;
                    useAppStore.getState().setQuality({
                      [qualityKey(sourceKey, vodId)]: { height, from: 'play', timestamp: Date.now() },
                    });
                  }}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  {detailQuery.isLoading ? (
                    <Spinner size="lg" />
                  ) : (
                    <p className="text-faint text-sm">
                      {detailQuery.isError ? '视频加载失败，请尝试其他资源' : '无可用播放地址'}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* 操作栏 */}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <button
                className="btn-ghost btn-sm"
                disabled={currentIndex <= 0}
                onClick={() => goEpisode(currentIndex - 1)}
              >
                上一集
              </button>
              <button
                className="btn-ghost btn-sm"
                disabled={episodes.length === 0 || currentIndex >= episodes.length - 1}
                onClick={() => goEpisode(currentIndex + 1)}
              >
                下一集
              </button>
              <button
                className={cn('btn-ghost btn-sm', skipPanelOpen && 'bg-chip text-content')}
                aria-expanded={skipPanelOpen}
                aria-haspopup="dialog"
                onClick={() => setSkipPanelOpen((v) => !v)}
                title={
                  markedCount > 0
                    ? `本剧已标记 ${markedCount} 段${skipMark?.enabled === false ? '（本剧跳过已关闭）' : ''}`
                    : '标记片头 / 中段 / 片尾，供本剧各集自动跳过'
                }
              >
                跳过标记{markedCount > 0 ? ` (${markedCount})` : ''}
                {markedCount > 0 && skipMark?.enabled === false && (
                  <span className="ml-1 inline-block size-1.5 rounded-full bg-faint" aria-label="本剧跳过已关闭" />
                )}
              </button>
              <label className="flex items-center gap-1.5 text-xs text-muted ml-auto cursor-pointer">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-[#2563eb]"
                  checked={store.autoplayNext}
                  onChange={(e) => store.updateSettings({ autoplayNext: e.target.checked })}
                />
                自动连播
              </label>
            </div>

            <SkipMarkPanel
              open={skipPanelOpen}
              onClose={() => setSkipPanelOpen(false)}
              markKey={markKey}
              pendingStart={pendingStart}
              onPendingStart={setPendingStart}
              mobileMaxHeight={sheetMaxHeight}
              getPlayerClock={() => {
                const api = playerApiRef.current;
                if (!api) return null;
                return {
                  currentTime: api.getCurrentTime(),
                  duration: api.getDuration(),
                  seek: (s) => api.seek(s),
                  pause: () => api.pause(),
                  isPaused: () => api.isPaused(),
                };
              }}
            />
          </div>

          {/* 剧集侧栏 */}
          <aside className="bg-surface-raised rounded-lg p-3 h-fit">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 className="text-sm font-semibold text-content">
                剧集列表{episodes.length > 0 && `（${episodes.length}）`}
              </h2>
              {/* 排列开关紧贴它所作用的列表：放在这里才看得出它管的是这一栏的顺序 */}
              {episodes.length > 1 && (
                <button
                  className="btn-ghost btn-sm shrink-0"
                  onClick={() => setReversed((v) => !v)}
                  aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
                  title="调整剧集列表的排列顺序"
                >
                  <Icon
                    name="arrowDown"
                    className={cn('w-3.5 h-3.5 transition-transform', reversed && 'rotate-180')}
                  />
                  {reversed ? '正序排列' : '倒序排列'}
                </button>
              )}
            </div>
            {episodes.length === 0 ? (
              detailQuery.isLoading ? (
                <LoadingState />
              ) : (
                <EmptyState variant="plain" title={detailQuery.isError ? '获取剧集失败' : '暂无剧集信息'} />
              )
            ) : (
              <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-4 gap-1.5 max-h-[65vh] overflow-y-auto scrollbar-thin pr-1">
                {orderedEpisodes.map((realIndex) => (
                  <EpisodeButton
                    key={realIndex}
                    index={realIndex}
                    active={realIndex === currentIndex}
                    onClick={() => goEpisode(realIndex)}
                  />
                ))}
              </div>
            )}
            <p className="hidden md:block text-[10px] text-faint mt-3 leading-relaxed">
              快捷键：空格 播放/暂停 · ←/→ 快退/快进 5s · ↑/↓ 音量 · F 全屏 · Alt+←/→ 切换集数
            </p>
          </aside>
        </div>
      </main>

      {switchOpen && (
        <SwitchSourceModal
          currentTitle={videoTitle}
          currentSourceKey={sourceKey}
          currentVodId={vodId}
          currentIndex={currentIndex}
          onClose={() => setSwitchOpen(false)}
        />
      )}
    </div>
  );
}

/** 集数按钮：激活时自动滚动进可视区（长剧列表） */
function EpisodeButton({ index, active, onClick }: { index: number; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  return (
    <button
      ref={ref}
      className={cn('btn btn-sm !px-1', active ? 'episode-active' : 'btn-ghost')}
      onClick={onClick}
    >
      {index + 1}
    </button>
  );
}

function BackButton() {
  const router = useRouter();
  return (
    <button
      className="p-2 -ml-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/');
      }}
      aria-label="返回"
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}

/** 首页按钮：直达首页，避免从外链进入时逐级 back */
function HomeButton() {
  return (
    <Link
      href="/"
      className="p-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      aria-label="回首页"
      title="回首页"
    >
      <Icon name="home" className="w-5 h-5" />
    </Link>
  );
}
