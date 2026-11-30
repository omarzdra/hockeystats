import { describe, expect, it } from 'vitest';
import { analyze } from '../server/ipc/analytics.js';
import { goalieSchema, requestSchema } from '../server/ipc/contracts.js';
import { demoGoalies } from './fixtures/goalies.js';
import { frames } from '../server/ipc/protocol.js';

describe('goalie analytics', () => {
  const goalie = { goalieId: 'demo', season: '20262027', games: [
    { gameId: '1', date: '2026-10-01', opponent: 'Demo', shotsAgainst: 10, saves: 9, goalsAgainst: 1, minutesPlayed: 30 },
    { gameId: '2', date: '2026-10-02', opponent: 'Demo', shotsAgainst: 30, saves: 24, goalsAgainst: 6, minutesPlayed: 60 },
  ] };
  it('uses weighted SV%, actual minutes, ranks and chronological recent games', () => {
    const result = analyze(goalie);
    expect(result.savePercentage).toBe(82.5);
    expect(result.goalsAgainstAverage).toBeCloseTo(7 * 60 / 90);
    expect(result.averageSavesPerGame).toBe(16.5);
    expect(result.bestGameId).toBe('1');
    expect(result.worstGameId).toBe('2');
    expect(result.shutouts).toBeNull();
    const recent = analyze({ ...demoGoalies[0], games: [...demoGoalies[0].games].reverse() });
    expect(recent.lastFive.gamesPlayed).toBe(5);
    expect(recent.perGame[0].date).toBe('2026-10-03');
    expect(recent.trend.direction).not.toBe('unavailable');
  });
  it('returns null for unavailable rates and empty data', () => {
    expect(analyze({ ...goalie, games: [] })).toMatchObject({ gamesPlayed: 0, savePercentage: null, goalsAgainstAverage: null, shutouts: null });
    expect(analyze({ ...goalie, games: [{ ...goalie.games[0], shotsAgainst: 0, goalsAgainst: 0, saves: 0, minutesPlayed: 0 }] }).savePercentage).toBeNull();
  });
  it.each([
    { shotsAgainst: -1 }, { saves: 50 }, { minutesPlayed: -1 }, { date: '2026-02-30' },
    { saves: undefined }, { minutesPlayed: 0 }, { completeGame: true },
  ])('rejects inconsistent, missing or negative input %j', patch => {
    expect(goalieSchema.safeParse({ ...goalie, games: [{ ...goalie.games[0], ...patch }] }).success).toBe(false);
  });
  it('rejects duplicate games and unknown actions', () => {
    expect(goalieSchema.safeParse({ ...goalie, games: [goalie.games[0], goalie.games[0]] }).success).toBe(false);
    expect(requestSchema.safeParse({ requestId: 'x', action: 'UNKNOWN' }).success).toBe(false);
  });
  it('buffers split and coalesced frames and limits size', () => {
    const lines: string[] = [];
    const read = frames(line => lines.push(line));
    read('{"a":'); read('1}\n{"b":2}\n');
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
    expect(() => read('x'.repeat(300000))).toThrow('FRAME_TOO_LARGE');
  });
});

