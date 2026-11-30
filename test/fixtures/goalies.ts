import type { Goalie } from '../../server/ipc/contracts.js';

// Explicitly synthetic fixtures; no association with real NHL players/results.
export const demoGoalies: Array<Goalie & { name: string }> = ['Aurora', 'Borealis'].map((name, index) => ({
  name: `Demo ${name}`, goalieId: `demo-${index + 1}`, season: '20262027',
  games: Array.from({ length: 10 }, (_, i) => {
    const shotsAgainst = 22 + (i * 7 + index * 3) % 20;
    const goalsAgainst = index ? (i + 2) % 5 : (9 - i) % 4;
    return { gameId: `demo-game-${i + 1}`, date: `2026-10-${String(3 + i * 2).padStart(2, '0')}`,
      opponent: `Demo opponent ${i + 1}`, shotsAgainst, goalsAgainst,
      saves: shotsAgainst - goalsAgainst, minutesPlayed: 60, completeGame: true };
  }),
}));

