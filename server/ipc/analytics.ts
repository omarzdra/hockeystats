import type { Analysis, Goalie, Summary } from './contracts.js';

function sum(games: Goalie['games'], key: 'shotsAgainst' | 'goalsAgainst' | 'saves' | 'minutesPlayed'): number | null {
  return games.every(g => g[key] !== null) ? games.reduce((total, g) => total + g[key]!, 0) : null;
}
function percentage(game: Goalie['games'][number]): number | null {
  return game.shotsAgainst && game.saves !== null ? game.saves / game.shotsAgainst * 100 : null;
}
function summarize(games: Goalie['games']): Summary {
  const shotsAgainst = sum(games, 'shotsAgainst');
  const totalSaves = sum(games, 'saves');
  const goalsAgainst = sum(games, 'goalsAgainst');
  const minutesPlayed = sum(games, 'minutesPlayed');
  const percentages = games.map(percentage).filter((value): value is number => value !== null);
  const mean = percentages.length ? percentages.reduce((a, b) => a + b, 0) / percentages.length : 0;
  const decisionsKnown = games.every(g => g.decision != null);
  const shutouts = games.map(g => g.shutout ?? (g.completeGame !== undefined ? g.completeGame && g.goalsAgainst === 0 : null));
  return {
    gamesPlayed: games.length, shotsAgainst, totalSaves, goalsAgainst, minutesPlayed,
    savePercentage: shotsAgainst && totalSaves !== null ? totalSaves / shotsAgainst * 100 : null,
    goalsAgainstAverage: minutesPlayed && goalsAgainst !== null ? goalsAgainst * 60 / minutesPlayed : null,
    averageSavesPerGame: games.length && totalSaves !== null ? totalSaves / games.length : null,
    shutouts: games.length && shutouts.every(v => v !== null) ? shutouts.filter(Boolean).length : null,
    wins: decisionsKnown ? games.filter(g => g.decision === 'W').length : null,
    losses: decisionsKnown ? games.filter(g => g.decision === 'L').length : null,
    overtimeLosses: decisionsKnown ? games.filter(g => g.decision === 'O').length : null,
    savePercentageStdDev: percentages.length >= 2 ? Math.sqrt(percentages.reduce((n, p) => n + (p - mean) ** 2, 0) / percentages.length) : null,
  };
}

export function analyze(goalie: Goalie): Analysis {
  const games = [...goalie.games].sort((a, b) => a.date.localeCompare(b.date) || a.gameId.localeCompare(b.gameId));
  const perGame = games.map(g => ({ ...g, savePercentage: percentage(g) }));
  const ranked = perGame.filter(g => g.savePercentage !== null).sort((a, b) => b.savePercentage! - a.savePercentage! || (b.saves ?? 0) - (a.saves ?? 0));
  const recent = summarize(games.slice(-5));
  const prior = summarize(games.slice(-10, -5));
  const delta = recent.savePercentage !== null && prior.savePercentage !== null
    ? recent.savePercentage - prior.savePercentage : null;
  return {
    ...summarize(games), goalieId: goalie.goalieId, season: goalie.season, perGame, lastFive: recent,
    bestGameId: ranked[0]?.gameId ?? null, worstGameId: ranked.at(-1)?.gameId ?? null,
    coverage: { shotsAgainst: games.filter(g => g.shotsAgainst !== null).length, saves: games.filter(g => g.saves !== null).length,
      goalsAgainst: games.filter(g => g.goalsAgainst !== null).length, minutesPlayed: games.filter(g => g.minutesPlayed !== null).length,
      decisions: games.filter(g => g.decision != null).length, savePercentage: perGame.filter(g => g.savePercentage !== null).length },
    trend: { direction: delta === null ? 'unavailable' : Math.abs(delta) < 0.1 ? 'stable' : delta > 0 ? 'improving' : 'declining', changePercentagePoints: delta },
  };
}

export function compare(firstGoalie: Goalie, secondGoalie: Goalie) {
  const first = analyze(firstGoalie);
  const second = analyze(secondGoalie);
  const keys: Array<keyof Summary> = ['gamesPlayed', 'shotsAgainst', 'totalSaves', 'goalsAgainst', 'minutesPlayed', 'savePercentage', 'goalsAgainstAverage', 'averageSavesPerGame', 'shutouts', 'wins', 'losses', 'overtimeLosses', 'savePercentageStdDev'];
  const differences = Object.fromEntries(keys.map(key => [key, first[key] === null || second[key] === null ? null : first[key]! - second[key]!])) as Record<keyof Summary, number | null>;
  return { kind: 'comparison' as const, first, second, differences, savePercentageDifference: differences.savePercentage };
}
