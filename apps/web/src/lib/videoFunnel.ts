/** The video funnel (RPX-05): GET /api/v1/reports/video-funnel, refreshed like the reports. */
import type { VideoFunnel, VideoFunnelQuery, VideoFunnelResult } from '@adspherio/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/lib/api/client';
import { REFRESH_MS } from '@/lib/reports';

export const videoFunnelKey = (query: VideoFunnelQuery) => ['reports', 'video-funnel', query];

/** RPX-05: the video funnel of a campaign or one ad (same scope rules as the reports). */
export function useVideoFunnel(query: VideoFunnelQuery) {
  return useQuery({
    queryKey: videoFunnelKey(query),
    queryFn: () =>
      apiRequest<VideoFunnelResult>('/reports/video-funnel', {
        query: { ...query },
      }),
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}

/** "about 62% watched on average", plus "(about 9 s)" when the video length is known. */
export function averageWatchedText(funnel: VideoFunnel): string {
  if (funnel.averageWatchedShare === null) return '—';
  const share = `about ${String(Math.round(funnel.averageWatchedShare * 100))}%`;
  return funnel.averageWatchSeconds === null
    ? share
    : `${share} (about ${String(Math.round(funnel.averageWatchSeconds))} s)`;
}
