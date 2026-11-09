import { describe, expect, it } from 'vitest';

import { buildAnalysisPrompt } from '../src/features/ai/analysisPrompt';
import type { AnalysisInput, MatchStatistics } from '../src/features/ai/types';

const baseInput: AnalysisInput = {
  homeTeam: 'Boston Bruins',
  awayTeam: 'New York Rangers',
  analysisType: 'Match Prediction',
  statisticsPeriod: 'Last 5 games',
  customQuestion: '',
};

const missingStatistics: MatchStatistics = {
  home: null,
  away: null,
  retrievedAt: '2026-11-09T12:00:00.000Z',
  warnings: ['Statistics are unavailable.'],
};

describe('buildAnalysisPrompt', () => {
  it('includes every user selection and the supplied statistics state', () => {
    const prompt = buildAnalysisPrompt(
      { ...baseInput, customQuestion: 'Focus on defense.' },
      missingStatistics,
    );

    expect(prompt).toContain('Match Prediction');
    expect(prompt).toContain('Boston Bruins');
    expect(prompt).toContain('New York Rangers');
    expect(prompt).toContain('Last 5 games');
    expect(prompt).toContain('Focus on defense.');
    expect(prompt).toContain('Statistics are unavailable.');
    expect(prompt).toContain('lower confidence');
  });

  it('creates a different prompt for different user input', () => {
    const first = buildAnalysisPrompt(baseInput, missingStatistics);
    const second = buildAnalysisPrompt(
      {
        ...baseInput,
        analysisType: 'Goalie Analysis',
        statisticsPeriod: 'Current season',
        customQuestion: 'Compare save percentages.',
      },
      missingStatistics,
    );

    expect(second).not.toBe(first);
    expect(second).toContain('Goalie Analysis');
    expect(second).toContain('Compare save percentages.');
  });

  it('rejects the same team in both selections', () => {
    expect(() => buildAnalysisPrompt(
      { ...baseInput, awayTeam: baseInput.homeTeam },
      missingStatistics,
    )).toThrow('must be different');
  });

  it('keeps missing statistics explicit instead of inventing values', () => {
    const prompt = buildAnalysisPrompt(baseInput, missingStatistics);
    expect(prompt).toContain('"home": null');
    expect(prompt).toContain('Never invent');
  });
});
