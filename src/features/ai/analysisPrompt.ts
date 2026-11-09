import type { AnalysisInput, MatchStatistics } from './types';

export function validateAnalysisInput(input: AnalysisInput): void {
  if (!input.homeTeam || !input.awayTeam) {
    throw new Error('Select both a home and an away team.');
  }
  if (input.homeTeam === input.awayTeam) {
    throw new Error('Home and away teams must be different.');
  }
}

export function buildAnalysisPrompt(
  input: AnalysisInput,
  statistics: MatchStatistics,
): string {
  validateAnalysisInput(input);

  const customFocus = input.customQuestion.trim()
    ? input.customQuestion.trim()
    : 'No additional focus was provided.';

  return [
    'You are an evidence-based NHL hockey analyst.',
    `Create a ${input.analysisType} for ${input.awayTeam} (away) at ${input.homeTeam} (home).`,
    `Statistics period requested: ${input.statisticsPeriod}.`,
    `Custom question or focus: ${customFocus}`,
    '',
    'Use only the NHL statistics supplied below. Never invent players, injuries, starters, results, or statistics.',
    'If data is missing, state that limitation and lower confidence. A prediction is an explanatory opinion, not betting advice or a guaranteed result.',
    'predictedWinner must be exactly one supplied team name or null. goalieAnalysis must be null when goalie data is unavailable.',
    'Return the required structured JSON only.',
    '',
    `Validated NHL statistics: ${JSON.stringify(statistics, null, 2)}`,
  ].join('\n');
}
