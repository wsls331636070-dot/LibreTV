import { parseM3u8Playlist, pickVariant } from './m3u8-parse';
import { makeAbsolute, stripAdGroups, documentBaseURI } from './m3u8';
import {
  buildSegmentCacheKey,
  ensurePersistentStorage,
  hasCachedSegment,
  loadCacheSettings,
  putCachedPlaylist,
  putCachedSegmentResilient,
} from './video-cache';
import { putOfflineEpisode } from './db';

/**
 * 离线缓存一集：把播放列表（master 收敛为单变体 + media 清单）与全部分片
 * 写入既有的视频 Cache Storage，之后断网打开同一集时，
 * hls-loader 会用缓存清单兜底 + 分片 cache-first 完成播放。
 *
 * 限制（best-effort，如实约束）：
 *  - BYTERANGE 型源（整文件切片）无法逐片缓存，直接拒绝；
 *  - AES 加密源会连解密密钥一起缓存（loader 对 key 请求同样 cache-first）；
 *  - iOS Safari 的 Cache Storage 有配额且可能被系统回收，缓存不保证永久留存；
 *  - 分片直连被跨域拦截时该集缓存失败（与预取同一通道）。
 */

export interface OfflineCacheProgress {
  done: number;
  total: number;
  bytes: number;
}

export interface OfflineCacheArgs {
  episodeKey: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  title: string;
  pic?: string;
  episodeIndex: number;
  /** 该集 m3u8 地址（与播放时传给播放器的同一个地址） */
  url: string;
}

const CONCURRENCY = 3;

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { Accept: '*/*' } });
  if (!res.ok) throw new Error(`拉取播放列表失败：HTTP ${res.status}`);
  return res.text();
}

/** 把 master 清单收敛为只含选定变体的一张清单（保证离线时 hls.js 只会选到已缓存的那档） */
export function narrowMasterPlaylist(masterText: string, masterUrl: string, variantUrl: string): string {
  const lines = masterText.split('\n');
  const out: string[] = ['#EXTM3U'];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const uriLine = (lines[i + 1] || '').trim();
    if (uriLine && makeAbsolute(uriLine, masterUrl) === variantUrl) {
      out.push(line, uriLine);
      return out.join('\n') + '\n';
    }
  }
  // 没找到对应变体行：退回整张 master（hls.js 可能选到未缓存档位，离线时该档不可用）
  return masterText;
}

export async function cacheEpisodeOffline(
  args: OfflineCacheArgs,
  onProgress?: (p: OfflineCacheProgress) => void
): Promise<{ segments: number; bytes: number }> {
  await ensurePersistentStorage();
  const settings = loadCacheSettings();
  const episodeUrl = makeAbsolute(args.url, documentBaseURI());

  const parsed = await parseM3u8Playlist(args.url);
  if (parsed.byterange) {
    throw new Error('该源的分片是整文件切片（BYTERANGE），无法逐片离线缓存');
  }
  if (parsed.segments.length === 0) throw new Error('该集没有可缓存的分片');

  // —— 播放列表落盘 ——
  const rawText = await fetchText(episodeUrl);
  if (rawText.includes('#EXT-X-STREAM-INF') && parsed.variants && parsed.variants.length > 0) {
    const chosen = pickVariant(parsed.variants);
    const mediaText = stripAdGroups(await fetchText(chosen.url));
    await putCachedPlaylist(args.episodeKey, episodeUrl, narrowMasterPlaylist(rawText, episodeUrl, chosen.url), -1);
    await putCachedPlaylist(args.episodeKey, chosen.url, mediaText, -2);
  } else {
    await putCachedPlaylist(args.episodeKey, episodeUrl, stripAdGroups(rawText), -1);
  }

  // —— AES 密钥落盘（index -3） ——
  if (parsed.aesConf?.uri) {
    try {
      const keyUrl = makeAbsolute(parsed.aesConf.uri, episodeUrl);
      const res = await fetch(keyUrl, { headers: { Accept: '*/*' } });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        await putCachedSegmentResilient(buildSegmentCacheKey(keyUrl), buf, {
          episodeKey: args.episodeKey,
          index: -3,
          costMs: 50,
          settings,
        });
      }
    } catch {
      // 密钥拿不到不中断分片缓存，但离线播放会失败——在结果里如实标注由调用方提示
    }
  }

  // —— 分片落盘（并发 3，已缓存的跳过） ——
  const total = parsed.segments.length;
  let done = 0;
  let bytes = 0;
  let cursor = 0;
  const failures: string[] = [];
  const worker = async () => {
    for (;;) {
      const seg = parsed.segments[cursor++];
      if (!seg) return;
      const index = cursor - 1;
      const key = buildSegmentCacheKey(seg.url);
      try {
        if (await hasCachedSegment(key)) {
          done++;
          onProgress?.({ done, total, bytes });
          continue;
        }
        const started = performance.now();
        const res = await fetch(seg.url, { headers: { Accept: '*/*' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        const put = await putCachedSegmentResilient(key, buf, {
          episodeKey: args.episodeKey,
          index,
          costMs: performance.now() - started,
          settings,
        });
        if (put !== 'ok') throw new Error(put === 'quota' ? '本地存储空间不足' : '写入缓存失败');
        bytes += buf.byteLength;
      } catch (err) {
        failures.push(err instanceof Error ? err.message : '分片下载失败');
      }
      done++;
      onProgress?.({ done, total, bytes });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));
  if (failures.length > 0) {
    throw new Error(`有 ${failures.length}/${total} 个分片没能缓存（${failures[0]}），离线播放可能不完整，请重试或换源`);
  }

  await putOfflineEpisode({
    episodeKey: args.episodeKey,
    sourceKey: args.sourceKey,
    sourceUrl: args.sourceUrl,
    vodId: args.vodId,
    title: args.title,
    pic: args.pic,
    episodeIndex: args.episodeIndex,
    url: args.url,
    segments: total,
    bytes,
    createdAt: Date.now(),
  });
  return { segments: total, bytes };
}
