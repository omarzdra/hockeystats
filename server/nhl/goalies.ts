import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { NhlUpstreamError } from '../grpc/nhlAdapter.js';
import { gameSchema, goalieSchema, type GoalieListItem, type GoalieProfile, type SourceSnapshot } from '../ipc/contracts.js';

const seasonId = z.number().int().min(19171918).max(22002201).refine(n => n % 10000 === Math.floor(n / 10000) + 1);
const nullableCount = z.number().int().nonnegative().nullable().optional();
const rawGameSchema = z.object({
  gameId: z.number().int().positive(), gameDate: z.iso.date(), opponentAbbrev: z.string().min(1),
  teamAbbrev: z.string().optional(), shotsAgainst: nullableCount, goalsAgainst: nullableCount,
  toi: z.string().nullable().optional(), decision: z.enum(['W', 'L', 'O', 'T', '']).nullable().optional(),
  shutouts: z.number().int().min(0).max(1).nullable().optional(),
});
const logSchema = z.object({ seasonId, gameTypeId: z.union([z.literal(2), z.literal(3)]), gameLog: z.array(rawGameSchema).max(100) });
const directorySchema = z.object({ data: z.array(z.object({ playerId: z.number().int().positive(), goalieFullName: z.string().min(1), teamAbbrevs: z.string().nullable().optional() })), total: z.number().int().nonnegative().max(2000) });
const profileSchema = z.object({ playerId: z.number().int().positive(), position: z.literal('G'), firstName: z.object({ default: z.string() }), lastName: z.object({ default: z.string() }), currentTeamAbbrev: z.string().nullable().optional(), headshot: z.url().nullable().optional(), teamLogo: z.url().nullable().optional() });

export class NhlGoalieError extends NhlUpstreamError {
  constructor(public code: 'NHL_UNAVAILABLE' | 'NHL_INVALID_DATA' | 'NHL_NOT_FOUND', message: string) { super(message); }
}
export function parseToi(value: string | null | undefined): number | null {
  if (value == null) return null;
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(value);
  if (!match) throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL returned invalid time on ice.');
  return Number(match[1]) + Number(match[2]) / 60;
}
export function mapGoalieGame(input: unknown) {
  const g = rawGameSchema.parse(input);
  const shots = g.shotsAgainst ?? null;
  const goals = g.goalsAgainst ?? null;
  return gameSchema.parse({
    gameId: String(g.gameId), date: g.gameDate, opponent: g.opponentAbbrev,
    shotsAgainst: shots, goalsAgainst: goals, saves: shots !== null && goals !== null ? shots - goals : null,
    minutesPlayed: parseToi(g.toi), decision: g.decision === undefined || g.decision === '' ? 'ND' : g.decision,
    shutout: g.shutouts == null ? null : g.shutouts === 1,
  });
}

interface Snapshot<T> { data: T; sources: SourceSnapshot[] }
interface Options { fetchImpl?: typeof fetch; timeoutMs?: number; ttlMs?: number; now?: () => number; pageSize?: number }
export class NhlGoalieAdapter {
  private cache = new Map<string, { data: unknown; time: number }>();
  private pending = new Map<string, Promise<Snapshot<unknown>>>();
  private fetchImpl: typeof fetch;
  private now: () => number;
  private timeoutMs: number;
  private ttlMs: number;
  private pageSize: number;
  private baseUrl = (process.env.NHL_BASE_URL ?? 'https://api-web.nhle.com/v1').replace(/\/$/, '');
  private statsUrl = 'https://api.nhle.com/stats/rest/en';
  constructor(options: Options = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.ttlMs = options.ttlMs ?? 5 * 60_000;
    this.pageSize = options.pageSize ?? 100;
  }
  private async load<T>(url: string, schema: z.ZodType<T>): Promise<Snapshot<T>> {
    const cached = this.cache.get(url);
    const snapshot = (data: T, time: number, cacheHit: boolean, stale = false): Snapshot<T> => ({ data, sources: [{ url, refreshedAt: new Date(time).toISOString(), cacheHit, stale }] });
    if (cached && this.now() - cached.time < this.ttlMs) return snapshot(cached.data as T, cached.time, true);
    const pending = this.pending.get(url);
    if (pending) return pending as Promise<Snapshot<T>>;
    const task = (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await this.fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(this.timeoutMs) });
          if (response.status === 404) throw new NhlGoalieError('NHL_NOT_FOUND', 'NHL player or season data was not found.');
          if (!response.ok) throw new NhlGoalieError('NHL_UNAVAILABLE', 'NHL API is unavailable. Please retry.');
          const text = await response.text();
          if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL response is too large.');
          let data: T;
          try { data = schema.parse(JSON.parse(text)); } catch { throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL returned an unexpected data format.'); }
          const time = this.now();
          this.cache.delete(url);
          if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(url, { data, time });
          return snapshot(data, time, false);
        } catch (error) {
          const failure = error instanceof NhlGoalieError ? error : new NhlGoalieError('NHL_UNAVAILABLE', 'NHL API is unavailable or timed out. Please retry.');
          if (failure.code === 'NHL_UNAVAILABLE' && attempt === 0) { await delay(250); continue; }
          if (failure.code === 'NHL_UNAVAILABLE' && cached && this.now() - cached.time <= 24 * 60 * 60_000) return snapshot(cached.data as T, cached.time, true, true);
          throw failure;
        }
      }
    })();
    this.pending.set(url, task);
    try { return await task; } finally { this.pending.delete(url); }
  }
  async seasons() {
    const result = await this.load(`${this.baseUrl}/season`, z.array(seasonId).min(1));
    const seasons = [...new Set(result.data)].sort((a, b) => b - a).map(String);
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric' }).formatToParts(new Date(this.now()));
    const year = Number(parts.find(p => p.type === 'year')?.value);
    const start = Number(parts.find(p => p.type === 'month')?.value) >= 9 ? year : year - 1;
    return { data: { seasons, currentSeason: seasons.find(s => Number(s.slice(0, 4)) <= start) ?? seasons[0] }, sources: result.sources };
  }
  async directory(season: string, gameType: number): Promise<Snapshot<GoalieListItem[]>> {
    const players = new Map<string, GoalieListItem>();
    const sources: SourceSnapshot[] = [];
    for (let start = 0; ; start += this.pageSize) {
      const params = new URLSearchParams({ isAggregate: 'false', isGame: 'false', start: String(start), limit: String(this.pageSize), cayenneExp: `seasonId=${season} and gameTypeId=${gameType}` });
      const page = await this.load(`${this.statsUrl}/goalie/summary?${params}`, directorySchema);
      sources.push(...page.sources);
      for (const p of page.data.data) {
        const id = String(p.playerId);
        const previous = players.get(id);
        const teams = [...new Set([...(previous?.team?.split(',') ?? []), ...(p.teamAbbrevs?.split(',') ?? [])])].join(',');
        players.set(id, { goalieId: id, name: p.goalieFullName, team: teams || null });
      }
      if (start + page.data.data.length >= page.data.total) break;
      if (!page.data.data.length || start + this.pageSize >= 2000) throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL directory pagination is incomplete.');
    }
    return { data: [...players.values()].sort((a, b) => a.name.localeCompare(b.name)), sources };
  }
  async profile(id: string): Promise<Snapshot<GoalieProfile>> {
    const result = await this.load(`${this.baseUrl}/player/${id}/landing`, profileSchema);
    if (String(result.data.playerId) !== id) throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL returned a different player.');
    const p = result.data;
    return { data: { goalieId: id, name: `${p.firstName.default} ${p.lastName.default}`, team: p.currentTeamAbbrev ?? null, headshot: p.headshot ?? null, teamLogo: p.teamLogo ?? null }, sources: result.sources };
  }
  async games(id: string, season: string, gameType: number) {
    const result = await this.load(`${this.baseUrl}/player/${id}/game-log/${season}/${gameType}`, logSchema);
    if (String(result.data.seasonId) !== season || result.data.gameTypeId !== gameType) throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL returned a different season or game type.');
    try {
      const games = result.data.gameLog.map(mapGoalieGame).filter(g => g.minutesPlayed !== 0).sort((a, b) => a.date.localeCompare(b.date) || a.gameId.localeCompare(b.gameId));
      return { data: goalieSchema.parse({ goalieId: id, season, games }), sources: result.sources };
    } catch { throw new NhlGoalieError('NHL_INVALID_DATA', 'NHL game statistics are inconsistent.'); }
  }
}
