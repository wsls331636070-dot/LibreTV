'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import Link from 'next/link';
import { Drawer } from './drawer';
import { EmptyState, LoadingState } from './states';
import { Icon } from './icon';
import { SmartImage } from './smart-image';
import {
  db,
  markFavoriteSeen,
  removeFavorite,
  updateFavoriteCheck,
  type FavoriteEntry,
} from '@/lib/db';
import { api } from '@/lib/client-api';
import { favoriteNeedsCheck, favoriteUpdateLabel, hasFavoriteUpdate, sortFavorites } from '@/lib/favorites';
import { buildWatchUrl, cn, formatRelativeTime } from '@/lib/utils';
import { useToast } from './toast';
import { resolveSource, useAppStore } from '@/lib/store';

/**
 * 我的收藏面板：收藏列表 + 追剧更新提醒。
 * 打开时对「上次检查超过 30 分钟」的收藏逐个拉详情比对集数（并发 3），
 * 集数变多就在卡片上打「更新至第 X 集」红角标；点开后基线抬到最新，角标消失。
 */

const CHECK_CONCURRENCY = 3;

export function FavoritesPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const favorites = useLiveQuery(() => db.favorites.orderBy('addedAt').reverse().toArray(), [open]);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const checkRunRef = useRef(0);

  const sorted = useMemo(() => sortFavorites(favorites ?? []), [favorites]);
  const updateCount = useMemo(() => sorted.filter((f) => hasFavoriteUpdate(f)).length, [sorted]);

  const runCheck = async (onlyStale: boolean) => {
    const all = (await db.favorites.toArray()).filter((f) => !onlyStale || favoriteNeedsCheck(f));
    if (all.length === 0) return;
    const runId = ++checkRunRef.current;
    setChecking(true);
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        if (checkRunRef.current !== runId) return;
        const fav = all[cursor++];
        if (!fav) return;
        const source = resolveSource({ customAPIs, envSources }, fav.sourceKey, { url: fav.sourceUrl });
        if (!source) continue;
        try {
          const detail = await api.detail(fav.vodId, source);
          if (checkRunRef.current !== runId) return;
          await updateFavoriteCheck(fav.id, detail.episodes.length);
        } catch {
          // 单个源失败不影响其余检查，也不更新时间戳以便下次重试
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, all.length) }, worker));
    if (checkRunRef.current === runId) setChecking(false);
  };

  // 打开面板时自动检查一轮（仅过期的），用户无感
  useEffect(() => {
    if (!open) {
      checkRunRef.current++;
      setChecking(false);
      return;
    }
    void runCheck(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="我的收藏"
      width="max-w-lg"
      subheader={
        favorites && favorites.length > 0 ? (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-faint">
              共 {favorites.length} 部{updateCount > 0 && <span className="text-danger"> · {updateCount} 部有更新</span>}
            </span>
            <button
              className="ml-auto btn-ghost btn-sm"
              disabled={checking}
              onClick={() => void runCheck(false).then(() => toast('已检查全部收藏的更新', 'success'))}
            >
              <Icon name="refresh" className={cn('w-3.5 h-3.5', checking && 'animate-spin')} />
              {checking ? '检查中...' : '检查更新'}
            </button>
          </div>
        ) : undefined
      }
    >
      {!favorites ? (
        <LoadingState />
      ) : favorites.length === 0 ? (
        <EmptyState
          variant="plain"
          title="还没有收藏"
          description="在详情或播放页点「收藏」，追的剧更新了这里会有红角标提醒"
        />
      ) : (
        <ul className="space-y-2">
          {sorted.map((fav) => (
            <FavoriteItem key={fav.id} fav={fav} />
          ))}
        </ul>
      )}
    </Drawer>
  );
}

function FavoriteItem({ fav }: { fav: FavoriteEntry }) {
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const { toast } = useToast();
  const [imgFailed, setImgFailed] = useState(false);
  const source = resolveSource({ customAPIs, envSources }, fav.sourceKey, { url: fav.sourceUrl });
  const update = hasFavoriteUpdate(fav);
  const updateLabel = favoriteUpdateLabel(fav);

  // 点开的落点：有更新 → 第一集新集；否则从第 1 集（续看由播放页历史进度接管）
  const targetIndex = update ? Math.min(fav.episodeCount, (fav.latestCount ?? 1) - 1) : 0;
  const href = buildWatchUrl({
    sourceKey: fav.sourceKey,
    vodId: fav.vodId,
    index: targetIndex,
    title: fav.title,
    sourceUrl: source?.url,
    detail: source?.detail,
  });

  return (
    <li className="relative group">
      <Link
        href={href}
        onClick={() => {
          // 点开即视为已确认更新：基线抬到最新，角标消失
          if (fav.latestCount != null) void markFavoriteSeen(fav.id, fav.latestCount);
        }}
        className="block bg-card hover:bg-hover rounded-lg p-3 pr-10 transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="relative shrink-0">
            {fav.pic && !imgFailed ? (
              <SmartImage
                url={fav.pic}
                mode={imageProxyMode}
                customProxy={customImageProxy}
                alt=""
                className="w-10 h-14 object-cover rounded bg-chip"
                posterCrop
                onExhausted={() => setImgFailed(true)}
              />
            ) : (
              <div className="w-10 h-14 rounded bg-chip flex items-center justify-center">
                <Icon name="heart" className="w-4 h-4 text-faint" />
              </div>
            )}
            {update && (
              <span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-danger ring-2 ring-card" aria-label="有更新" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-content truncate">{fav.title}</div>
            <div className="text-xs text-faint mt-0.5 flex items-center gap-1.5 flex-wrap">
              {fav.typeName && <span>{fav.typeName}</span>}
              {fav.year && <span>· {fav.year}</span>}
              <span>· 收藏于 {formatRelativeTime(fav.addedAt)}</span>
            </div>
            {update && updateLabel ? (
              <span className="tag bg-danger/15 text-danger font-medium mt-1.5">{updateLabel}</span>
            ) : (
              fav.latestCount != null && (
                <span className="text-xs text-faint mt-1.5 inline-block">共 {fav.latestCount} 集</span>
              )
            )}
          </div>
        </div>
      </Link>
      <button
        className={cn(
          'absolute right-2 top-2 p-2 rounded-full text-faint hover:text-danger',
          'opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity'
        )}
        aria-label="取消收藏"
        title="取消收藏"
        onClick={() => {
          void removeFavorite(fav.sourceKey, fav.vodId).then(() => toast('已取消收藏', 'info'));
        }}
      >
        <Icon name="close" className="w-4 h-4" />
      </button>
    </li>
  );
}
