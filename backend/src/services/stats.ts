import type { Types } from 'mongoose';
import { QueryLogModel } from '../models/queryLog.js';

const RECENT_QUERIES = 10;

type Route = 'EARLY_EXIT' | 'ESCALATE';

export interface RouteStats {
  route: Route;
  count: number;
  meanMs: number;
  medianMs: number;
  p90Ms: number;
}

interface RouteRow {
  _id: Route;
  count: number;
  meanMs: number;
  percentiles: [number, number];
}

const round = (ms: number) => Math.round(ms * 100) / 100;

/** Numbers for the dashboard: totals for the whole team, recent questions of one user only. */
export async function workspaceStats(workspaceId: Types.ObjectId, userId: string) {
  // Without documents no search runs, so those questions would distort the times.
  const searched = { workspaceId, routerTelemetry: { $ne: null } };
  const [rows, llm, recent] = await Promise.all([
    QueryLogModel.aggregate<RouteRow>([
      { $match: searched },
      {
        $group: {
          _id: '$route',
          count: { $sum: 1 },
          meanMs: { $avg: '$timings.totalSearchMs' },
          percentiles: {
            $percentile: { input: '$timings.totalSearchMs', p: [0.5, 0.9], method: 'approximate' },
          },
        },
      },
    ]),
    QueryLogModel.aggregate<{ medianMs: number | null }>([
      { $match: { ...searched, 'timings.llmMs': { $ne: null } } },
      {
        $group: {
          _id: null,
          medianMs: { $median: { input: '$timings.llmMs', method: 'approximate' } },
        },
      },
    ]),
    // Conversations are private, so nobody sees what their colleagues asked.
    QueryLogModel.find({ ...searched, userId })
      .sort({ createdAt: -1 })
      .limit(RECENT_QUERIES),
  ]);

  const routes = (['EARLY_EXIT', 'ESCALATE'] as const).flatMap((route): RouteStats[] => {
    const row = rows.find((r) => r._id === route);
    if (!row) return [];
    const [medianMs, p90Ms] = row.percentiles;
    return [
      {
        route,
        count: row.count,
        meanMs: round(row.meanMs),
        medianMs: round(medianMs),
        p90Ms: round(p90Ms),
      },
    ];
  });
  return {
    total: routes.reduce((sum, route) => sum + route.count, 0),
    routes,
    llmMedianMs: llm[0]?.medianMs ?? null,
    saved: timeSaved(routes),
    recent: recent.map(({ id, query, route, timings, createdAt }) => ({
      id: id as string,
      query,
      route,
      searchMs: timings.totalSearchMs,
      llmMs: timings.llmMs,
      createdAt,
    })),
  };
}

/**
 * An estimate: if every fast question had needed the full search, it would have taken as long
 * as the average full search here. Null until both routes were used.
 */
export function timeSaved(routes: RouteStats[]): { ms: number; share: number } | null {
  const fast = routes.find((r) => r.route === 'EARLY_EXIT');
  const full = routes.find((r) => r.route === 'ESCALATE');
  if (!fast || !full) return null;
  const ms = fast.count * (full.meanMs - fast.meanMs);
  return { ms: Math.round(ms), share: ms / ((fast.count + full.count) * full.meanMs) };
}
