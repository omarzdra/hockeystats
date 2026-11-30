import type { ComparisonResponse, GoalieListItem, GoalieProfile, SourceSnapshot } from '../../../server/ipc/contracts';

export class GoalieApiError extends Error {
  constructor(message: string, public source: 'nhl' | 'ipc' | 'api', public code: string) { super(message); }
}
async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  try {
    const response = await fetch(`/api/v1/goalie-comparison${path}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok || result.success === false) throw new GoalieApiError(result.error?.message ?? 'Request failed.', result.error?.source ?? 'api', result.error?.code ?? 'REQUEST_FAILED');
    return result as T;
  } catch (error) {
    if (error instanceof GoalieApiError || signal.aborted) throw error;
    throw new GoalieApiError('Local API unavailable or request timed out. Check npm run grpc:server and retry.', 'api', 'API_UNAVAILABLE');
  }
}
export interface Snapshot<T> { data: T; sources: SourceSnapshot[] }
export const goalieApi = {
  seasons: (signal: AbortSignal) => request<Snapshot<{ seasons: string[]; currentSeason: string }>>('/seasons', signal),
  directory: (season: string, gameType: number, signal: AbortSignal) => request<Snapshot<GoalieListItem[]>>(`/goalies?season=${season}&gameType=${gameType}`, signal),
  profile: (id: string, signal: AbortSignal) => request<Snapshot<GoalieProfile>>(`/players/${id}`, signal),
  status: (signal: AbortSignal) => request<{ success: boolean }>('/status', signal),
  compare: (firstId: string, secondId: string, season: string, gameType: number, limit: number, signal: AbortSignal) => request<ComparisonResponse>('', signal, { firstId, secondId, season, gameType, limit, requestId: crypto.randomUUID() }),
};
