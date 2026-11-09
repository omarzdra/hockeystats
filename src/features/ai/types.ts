export type AnalysisType =
  | 'Match Prediction'
  | 'Team Comparison'
  | 'Goalie Analysis';

export type StatisticsPeriod =
  | 'Last 5 games'
  | 'Last 10 games'
  | 'Current season';

export interface AnalysisInput {
  homeTeam: string;
  awayTeam: string;
  analysisType: AnalysisType;
  statisticsPeriod: StatisticsPeriod;
  customQuestion: string;
}

export interface NhlTeamOption {
  abbr: string;
  name: string;
  seasonId: string;
}

export interface NhlGoalieStatistics {
  name: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  overtimeLosses: number;
  goalsAgainstAverage: number | null;
  savePercentage: number | null;
  shutouts: number;
}

export interface NhlTeamStatistics {
  team: NhlTeamOption;
  period: StatisticsPeriod;
  gamesSampled: number;
  wins: number;
  losses: number;
  overtimeLosses: number;
  goalsFor: number;
  goalsAgainst: number;
  averageGoalsFor: number | null;
  averageGoalsAgainst: number | null;
  goalies: NhlGoalieStatistics[];
  notes: string[];
  source: 'NHL Web API';
}

export interface MatchStatistics {
  home: NhlTeamStatistics | null;
  away: NhlTeamStatistics | null;
  retrievedAt: string;
  warnings: string[];
}
