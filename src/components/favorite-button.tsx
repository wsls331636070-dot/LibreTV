'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { db, favoriteIdOf, putFavorite, removeFavorite } from '@/lib/db';
import { cn } from '@/lib/utils';
import { useToast } from './toast';
import { Icon } from './icon';

export interface FavoriteTarget {
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  title: string;
  pic?: string;
  typeName?: string;
  year?: string;
  /** 当前已知总集数（详情已加载时传入，作为更新基线） */
  episodeCount?: number;
}

/**
 * 收藏切换按钮（详情弹窗 / 播放页共用）。
 * 状态走 IndexedDB 实时查询，与收藏面板天然同步。
 */
export function FavoriteButton({
  target,
  className,
  withLabel = false,
}: {
  target: FavoriteTarget;
  className?: string;
  withLabel?: boolean;
}) {
  const { toast } = useToast();
  const id = favoriteIdOf(target.sourceKey, target.vodId);
  const existing = useLiveQuery(() => db.favorites.get(id), [id]);
  const active = Boolean(existing);

  const toggle = async () => {
    if (active) {
      await removeFavorite(target.sourceKey, target.vodId);
      toast('已取消收藏', 'info');
      return;
    }
    await putFavorite({
      sourceKey: target.sourceKey,
      sourceUrl: target.sourceUrl,
      vodId: target.vodId,
      title: target.title,
      pic: target.pic,
      typeName: target.typeName,
      year: target.year,
      // 收藏当下已知多少集就以此为基线：之后源站再更新才提醒，避免一收藏就误报
      episodeCount: target.episodeCount ?? existing?.episodeCount ?? 0,
      latestCount: target.episodeCount ?? undefined,
      lastCheckedAt: target.episodeCount != null ? Date.now() : undefined,
    });
    toast('已收藏，可在「我的收藏」里追更新', 'success');
  };

  return (
    <button
      type="button"
      className={cn(
        'btn-ghost btn-sm',
        active && 'text-danger border-danger/40 bg-danger/10 hover:bg-danger/15 hover:text-danger',
        className
      )}
      aria-pressed={active}
      aria-label={active ? '取消收藏' : '收藏'}
      title={active ? '取消收藏' : '收藏（更新时会在收藏页提醒）'}
      onClick={() => void toggle()}
    >
      <span className={cn(active && '[&_svg]:fill-current')}>
        <Icon name="heart" className="w-4 h-4" />
      </span>
      {withLabel && <span>{active ? '已收藏' : '收藏'}</span>}
    </button>
  );
}
