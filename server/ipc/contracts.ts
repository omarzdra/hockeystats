import { z } from 'zod';

const count = z.number().int().min(0).max(1000);
export const gameSchema = z.object({
  gameId: z.string().min(1).max(80), date: z.iso.date(), opponent: z.string().min(1).max(100),
  shotsAgainst: count.nullable(), goalsAgainst: count.nullable(), saves: count.nullable(),
  minutesPlayed: z.number().min(0).max(200).nullable(),
  decision: z.enum(['W', 'L', 'O', 'T', 'ND']).nullable().optional(),
  shutout: z.boolean().nullable().optional(),
  completeGame: z.boolean().optional(),
}).refine(g => g.saves === null || g.goalsAgainst === null || g.shotsAgainst === null || g.saves + g.goalsAgainst === g.shotsAgainst, 'Saves + goals must equal shots')
  .refine(g => g.shotsAgainst === null || g.goalsAgainst === null || g.goalsAgainst <= g.shotsAgainst, 'Goals cannot exceed shots')
  .refine(g => g.minutesPlayed !== 0 || !g.shotsAgainst, 'Shots require playing time')
  .refine(g => !g.completeGame || (g.minutesPlayed !== null && g.minutesPlayed >= 60), 'Complete game requires at least 60 minutes')
  .refine(g => !g.shutout || g.goalsAgainst === 0, 'Shutout requires zero goals against');
export const goalieSchema = z.object({
  goalieId: z.string().min(1).max(80), season: z.string().regex(/^\d{8}$/),
  games: z.array(gameSchema).max(100),
}).refine(g => new Set(g.games.map(x => x.gameId)).size === g.games.length, 'Duplicate games');
const requestId = z.string().min(1).max(100);
export const requestSchema = z.discriminatedUnion('action', [
  z.object({ requestId, action: z.literal('PING') }),
  z.object({ requestId, action: z.literal('ANALYZE_GOALIE'), payload: goalieSchema }),
  z.object({ requestId, action: z.literal('COMPARE_GOALIES'), payload: z.object({ first: goalieSchema, second: goalieSchema }) }),
]);
export type Goalie = z.infer<typeof goalieSchema>;
export type AnalyticsRequest = z.infer<typeof requestSchema>;
export interface Summary {
  gamesPlayed: number; shotsAgainst: number | null; totalSaves: number | null; goalsAgainst: number | null;
  minutesPlayed: number | null; savePercentage: number | null; goalsAgainstAverage: number | null;
  averageSavesPerGame: number | null; shutouts: number | null;
  wins: number | null; losses: number | null; overtimeLosses: number | null;
  savePercentageStdDev: number | null;
}
export interface Analysis extends Summary {
  goalieId: string; season: string;
  perGame: Array<Goalie['games'][number] & { savePercentage: number | null }>;
  lastFive: Summary; bestGameId: string | null; worstGameId: string | null;
  coverage: { shotsAgainst: number; saves: number; goalsAgainst: number; minutesPlayed: number; decisions: number; savePercentage: number };
  trend: { direction: 'improving' | 'declining' | 'stable' | 'unavailable'; changePercentagePoints: number | null };
}
export type AnalyticsData = { kind: 'ping'; workerPid: number } |
  { kind: 'analysis'; analysis: Analysis } |
  { kind: 'comparison'; first: Analysis; second: Analysis; savePercentageDifference: number | null; differences: Record<keyof Summary, number | null> };
export interface AnalyticsResponse {
  requestId: string | null; success: boolean; transport: 'named-pipe';
  data?: AnalyticsData; error?: { code: string; message: string };
  metadata: { processingTimeMs: number; workerPid: number };
}

export interface GoalieListItem { goalieId: string; name: string; team: string | null }
export interface GoalieProfile extends GoalieListItem { headshot: string | null; teamLogo: string | null }
export interface SourceSnapshot { url: string; refreshedAt: string; cacheHit: boolean; stale: boolean }
export interface ComparisonResponse extends AnalyticsResponse {
  players: { first: GoalieProfile; second: GoalieProfile };
  sources: SourceSnapshot[];
  selection: { season: string; gameType: number; limit: number; firstAvailable: number; secondAvailable: number };
}
