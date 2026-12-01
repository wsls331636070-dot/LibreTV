'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';

/**
 * 按片名取豆瓣元数据（评分/年份/简介）。
 * 服务端已缓存 24h，客户端同样长缓存；失败/无匹配返回 null，UI 按缺省降级。
 * enabled=false 时不发请求（如卡片尚未进入视口）。
 */
export function useDoubanMeta(title: string | undefined, enabled = true) {
  const query = useQuery({
    queryKey: ['douban-meta', title ?? ''],
    queryFn: ({ signal }) => api.meta(title!, signal),
    enabled: enabled && Boolean(title?.trim()),
    staleTime: 24 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: false,
  });
  return query.data ?? null;
}
