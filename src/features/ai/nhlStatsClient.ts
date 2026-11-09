import { z } from 'zod';

import type {
  MatchStatistics,
  NhlGoalieStatistics,
  NhlTeamOption,
  NhlTeamStatistics,
  StatisticsPeriod,
} from './types';

// Same-origin URL handled by the local Vite proxy. The NHL API does not send
// browser CORS headers, so a direct fetch from React would be blocked.
const NHL_BASE_URL = '/nhl-api/v1';
const finalStates = new Set(['FINAL', 'OFF']);

const localizedTextSchema = z.object({ default: z.string().min(1) }).passthrough();
const standingSchema = z.object({
  teamAbbrev: localizedTextSchema,
  teamName: localizedTextSchema,
  seasonId: z.number().int().or(z.string().min(1)),
  gamesPlayed: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  otLosses: z.number().int().nonnegative(),
  goalFor: z.number().int().nonnegative(),
  goalAgainst: z.number().int().nonnegative(),
}).passthrough();
const standingsResponseSchema = z.object({
  standings: z.array(standingSchema).min(1),
}).passthrough();

const gameTeamSchema = z.object({
  abbrev: z.string().min(2),
  score: z.number().int().nonnegative().optional(),
}).passthrough();
const scheduleGameSchema = z.object({
  id: z.number().int().positive(),
  gameDate: z.string().min(1),
  gameType: z.number().int(),
  gameState: z.string().min(1),
  awayTeam: gameTeamSchema,
  homeTeam: gameTeamSchema,
  gameOutcome: z.object({ lastPeriodType: z.string().optional() }).passthrough().optional(),
}).passthrough();
const scheduleResponseSchema = z.object({
  games: z.array(scheduleGameSchema),
}).passthrough();

const goalieSchema = z.object({
  firstName: localizedTextSchema,
  lastName: localizedTextSchema,
  gamesPlayed: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  overtimeLosses: z.number().int().nonnegative(),
  goalsAgainstAverage: z.number().nonnegative().nullable().optional(),
  savePercentage: z.number().min(0).max(1).nullable().optional(),
  shutouts: z.number().int().nonnegative(),
}).passthrough();
const clubStatsResponseSchema = z.object({
  goalies: z.array(goalieSchema),
}).passthrough();

let standingsCache: z.infer<typeof standingsResponseSchema> | null = null;

async function fetchValidated<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${NHL_BASE_URL}${path}`, { signal });
  if (!response.ok) {
    throw new Error(`NHL API request failed (${response.status}).`);
  }
  return schema.parse(await response.json());
}

async function getStandings(signal?: AbortSignal) {
  if (standingsCache) return standingsCache;
  standingsCache = await fetchValidated('/standings/now', standingsResponseSchema, signal);
  return standingsCache;
}

export async function loadNhlTeams(signal?: AbortSignal): Promise<NhlTeamOption[]> {
  const response = await getStandings(signal);
  return response.standings
    .map((standing) => ({
      abbr: standing.teamAbbrev.default,
      name: standing.teamName.default,
      seasonId: String(standing.seasonId),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

function toGoalies(
  response: z.infer<typeof clubStatsResponseSchema>,
): NhlGoalieStatistics[] {
  return response.goalies.map((goalie) => ({
    name: `${goalie.firstName.default} ${goalie.lastName.default}`,
    gamesPlayed: goalie.gamesPlayed,
    wins: goalie.wins,
    losses: goalie.losses,
    overtimeLosses: goalie.overtimeLosses,
    goalsAgainstAverage: goalie.goalsAgainstAverage ?? null,
    savePercentage: goalie.savePercentage ?? null,
    shutouts: goalie.shutouts,
  }));
}

function withAverages(
  value: Omit<NhlTeamStatistics, 'averageGoalsFor' | 'averageGoalsAgainst'>,
): NhlTeamStatistics {
  return {
    ...value,
    averageGoalsFor: value.gamesSampled > 0 ? value.goalsFor / value.gamesSampled : null,
    averageGoalsAgainst: value.gamesSampled > 0 ? value.goalsAgainst / value.gamesSampled : null,
  };
}

async function loadTeamStatistics(
  team: NhlTeamOption,
  period: StatisticsPeriod,
  signal?: AbortSignal,
): Promise<NhlTeamStatistics> {
  const goaliePromise = fetchValidated(
    `/club-stats/${encodeURIComponent(team.abbr)}/${encodeURIComponent(team.seasonId)}/2`,
    clubStatsResponseSchema,
    signal,
  ).then(toGoalies).catch(() => []);

  if (period === 'Current season') {
    const standings = await getStandings(signal);
    const row = standings.standings.find(
      (standing) => standing.teamAbbrev.default === team.abbr,
    );
    if (!row) throw new Error(`NHL standings do not contain ${team.abbr}.`);

    return withAverages({
      team,
      period,
      gamesSampled: row.gamesPlayed,
      wins: row.wins,
      losses: row.losses,
      overtimeLosses: row.otLosses,
      goalsFor: row.goalFor,
      goalsAgainst: row.goalAgainst,
      goalies: await goaliePromise,
      notes: ['Goalie statistics cover the current regular season.'],
      source: 'NHL Web API',
    });
  }

  const requestedGames = period === 'Last 5 games' ? 5 : 10;
  const schedule = await fetchValidated(
    `/club-schedule-season/${encodeURIComponent(team.abbr)}/${encodeURIComponent(team.seasonId)}`,
    scheduleResponseSchema,
    signal,
  );
  const games = schedule.games
    .filter((game) =>
      game.gameType === 2 &&
      finalStates.has(game.gameState) &&
      typeof game.homeTeam.score === 'number' &&
      typeof game.awayTeam.score === 'number')
    .sort((left, right) => left.gameDate.localeCompare(right.gameDate))
    .slice(-requestedGames);

  let wins = 0;
  let losses = 0;
  let overtimeLosses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;

  for (const game of games) {
    const isHome = game.homeTeam.abbrev === team.abbr;
    const teamScore = (isHome ? game.homeTeam.score : game.awayTeam.score) ?? 0;
    const opponentScore = (isHome ? game.awayTeam.score : game.homeTeam.score) ?? 0;
    goalsFor += teamScore;
    goalsAgainst += opponentScore;
    if (teamScore > opponentScore) wins += 1;
    else if (game.gameOutcome?.lastPeriodType && game.gameOutcome.lastPeriodType !== 'REG') {
      overtimeLosses += 1;
    } else losses += 1;
  }

  return withAverages({
    team,
    period,
    gamesSampled: games.length,
    wins,
    losses,
    overtimeLosses,
    goalsFor,
    goalsAgainst,
    goalies: await goaliePromise,
    notes: [
      games.length < requestedGames
        ? `Only ${games.length} completed regular-season games were available.`
        : `Aggregated from the latest ${requestedGames} completed regular-season games.`,
      'Goalie statistics cover the current regular season, not only the selected recent-game window.',
    ],
    source: 'NHL Web API',
  });
}

export async function loadMatchStatistics(
  home: NhlTeamOption,
  away: NhlTeamOption,
  period: StatisticsPeriod,
  signal?: AbortSignal,
): Promise<MatchStatistics> {
  const results = await Promise.allSettled([
    loadTeamStatistics(home, period, signal),
    loadTeamStatistics(away, period, signal),
  ]);
  const homeStats = results[0].status === 'fulfilled' ? results[0].value : null;
  const awayStats = results[1].status === 'fulfilled' ? results[1].value : null;
  const warnings: string[] = [];
  if (!homeStats) warnings.push(`Statistics for ${home.name} are unavailable.`);
  if (!awayStats) warnings.push(`Statistics for ${away.name} are unavailable.`);

  return {
    home: homeStats,
    away: awayStats,
    retrievedAt: new Date().toISOString(),
    warnings,
  };
}

export function clearNhlStandingsCache(): void {
  standingsCache = null;
}
