import { describe, expect, it, vi } from 'vitest';
import { NhlGoalieAdapter, mapGoalieGame, parseToi } from '../server/nhl/goalies.js';
import { analyze, compare } from '../server/ipc/analytics.js';
import { demoGoalies } from './fixtures/goalies.js';
import { readFileSync } from 'node:fs';

const rawGame = { gameId: 2026020416, gameDate: '2026-11-28', opponentAbbrev: 'FLA', teamAbbrev: 'TBL', shotsAgainst: 17, goalsAgainst: 1, toi: '59:57', decision: 'W', shutouts: 0 };
describe('NHL goalie normalization and worker calculations', () => {
  it('parses captured real regular-season, playoff shutout and relief appearances', () => {
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/nhl-goalie-samples.json', import.meta.url), 'utf8'));
    const games = fixture.samples.flatMap((s: { gameLog: unknown[] }) => s.gameLog.map(mapGoalieGame));
    expect(games).toHaveLength(4);
    expect(games.find((g: ReturnType<typeof mapGoalieGame>) => g.shutout)).toMatchObject({ goalsAgainst: 0, minutesPlayed: 69.05 });
    expect(games.some((g: ReturnType<typeof mapGoalieGame>) => g.decision === 'ND')).toBe(true);
  });
  it('converts seconds exactly, derives saves and preserves decisions/shutout evidence', () => {
    expect(parseToi('69:03')).toBe(69.05);
    const game = mapGoalieGame(rawGame);
    expect(game).toMatchObject({ saves: 16, minutesPlayed: 59.95, decision: 'W', shutout: false });
    expect(mapGoalieGame({ ...rawGame, toi: null, goalsAgainst: null })).toMatchObject({ minutesPlayed: null, saves: null });
    expect(mapGoalieGame({ ...rawGame, decision: undefined }).decision).toBe('ND');
  });
  it.each(['60:99', '-1:20', 'oops'])('rejects malformed time %s', value => expect(() => parseToi(value)).toThrow());
  it('rejects inconsistent counts, unknown decisions and impossible shutouts', () => {
    expect(() => mapGoalieGame({ ...rawGame, goalsAgainst: 18 })).toThrow();
    expect(() => mapGoalieGame({ ...rawGame, decision: 'Q' })).toThrow();
    expect(() => mapGoalieGame({ ...rawGame, shutouts: 1 })).toThrow();
  });
  it('computes wins, regulation losses, OT losses, population deviation and every difference in worker', () => {
    const games = [mapGoalieGame(rawGame), mapGoalieGame({ ...rawGame, gameId: 2, shotsAgainst: 10, goalsAgainst: 2, decision: 'O', toi: '30:00' })];
    const first = { ...demoGoalies[0], games };
    const result = analyze(first);
    expect(result).toMatchObject({ wins: 1, losses: 0, overtimeLosses: 1, totalSaves: 24, gamesPlayed: 2 });
    expect(result.savePercentage).toBeCloseTo(24 / 27 * 100);
    expect(result.goalsAgainstAverage).toBeCloseTo(3 * 60 / 89.95);
    expect(result.savePercentageStdDev).toBeCloseTo(Math.abs(16 / 17 * 100 - 80) / 2);
    const compared = compare(first, demoGoalies[1]);
    expect(compared.differences.totalSaves).toBe(compared.first.totalSaves! - compared.second.totalSaves!);
    expect(compared.differences.goalsAgainstAverage).toBeCloseTo(compared.first.goalsAgainstAverage! - compared.second.goalsAgainstAverage!);
  });
  it('does not fabricate missing counts, decisions or rates', () => {
    const game = mapGoalieGame({ ...rawGame, shotsAgainst: null, decision: null, shutouts: null });
    const result = analyze({ ...demoGoalies[0], games: [game] });
    expect(result).toMatchObject({ shotsAgainst: null, totalSaves: null, savePercentage: null, wins: null, losses: null, shutouts: null, savePercentageStdDev: null });
    expect(result.coverage.shotsAgainst).toBe(0);
  });
});

describe('NHL goalie adapter', () => {
  const response = (value: unknown) => Promise.resolve(Response.json(value));
  it('chooses the current season from live season options rather than a fixed ID', async () => {
    const adapter = new NhlGoalieAdapter({ now: () => Date.UTC(2026, 10, 30), fetchImpl: async () => Response.json([20252026, 20262027, 20272028]) });
    expect((await adapter.seasons()).data.currentSeason).toBe('20262027');
  });
  it('deduplicates concurrent upstream fetches', async () => {
    const fetcher = vi.fn(async () => Response.json({ data: [], total: 0 }));
    const adapter = new NhlGoalieAdapter({ fetchImpl: fetcher });
    await Promise.all([adapter.directory('20262027', 2), adapter.directory('20262027', 2)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('times out upstream requests with one bounded retry', async () => {
    const fetcher = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
    }));
    const adapter = new NhlGoalieAdapter({ fetchImpl: fetcher, timeoutMs: 10 });
    await expect(adapter.directory('20262027', 2)).rejects.toMatchObject({ code: 'NHL_UNAVAILABLE' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('paginates/deduplicates the dynamic directory and caches results with original timestamp', async () => {
    const fetcher = vi.fn().mockImplementation((url: string) => response(url.includes('start=0')
      ? { data: [{ playerId: 1, goalieFullName: 'Goalie A', teamAbbrevs: 'AAA' }], total: 2 }
      : { data: [{ playerId: 2, goalieFullName: 'Goalie B', teamAbbrevs: 'BBB' }], total: 2 }));
    const adapter = new NhlGoalieAdapter({ fetchImpl: fetcher, pageSize: 1 });
    const first = await adapter.directory('20262027', 2);
    const second = await adapter.directory('20262027', 2);
    expect(first.data).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(second.sources[0]).toMatchObject({ cacheHit: true, refreshedAt: first.sources[0].refreshedAt });
  });
  it('validates game-log identity, sorts games and excludes explicit zero-time DNP records', async () => {
    const fetcher = vi.fn(async () => Response.json({ seasonId: 20262027, gameTypeId: 2, gameLog: [rawGame, { ...rawGame, gameId: 2, gameDate: '2026-10-01', toi: '00:00', shotsAgainst: 0, goalsAgainst: 0 }] }));
    const adapter = new NhlGoalieAdapter({ fetchImpl: fetcher });
    expect((await adapter.games('8476883', '20262027', 2)).data.games).toHaveLength(1);
    await expect(adapter.games('8476883', '20252026', 2)).rejects.toMatchObject({ code: 'NHL_INVALID_DATA' });
  });
  it('returns genuine stale data after a transient failure, and never fake data on a cold failure', async () => {
    let now = 0;
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [], total: 0 })).mockRejectedValue(new Error('Offline'));
    const adapter = new NhlGoalieAdapter({ fetchImpl: fetcher, now: () => now, ttlMs: 10 });
    await adapter.directory('20262027', 2);
    now = 20;
    expect((await adapter.directory('20262027', 2)).sources[0].stale).toBe(true);
    await expect(adapter.directory('20252026', 2)).rejects.toMatchObject({ code: 'NHL_UNAVAILABLE' });
  });
  it('rejects changed upstream schemas and invalid player positions', async () => {
    const adapter = new NhlGoalieAdapter({ fetchImpl: async () => Response.json({ playerId: 1, position: 'C' }) });
    await expect(adapter.profile('1')).rejects.toMatchObject({ code: 'NHL_INVALID_DATA' });
    await expect(adapter.directory('20262027', 2)).rejects.toMatchObject({ code: 'NHL_INVALID_DATA' });
  });
});
