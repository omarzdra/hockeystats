import { describe, expect, it, vi } from 'vitest';

import {
  generateAnalysis,
  toGeminiErrorMessage,
  type GeminiTextGenerator,
} from '../src/features/ai/geminiClient';
import type { AnalysisInput, MatchStatistics } from '../src/features/ai/types';

const input: AnalysisInput = {
  homeTeam: 'Boston Bruins',
  awayTeam: 'New York Rangers',
  analysisType: 'Team Comparison',
  statisticsPeriod: 'Last 10 games',
  customQuestion: 'Compare scoring form.',
};
const statistics: MatchStatistics = {
  home: null,
  away: null,
  retrievedAt: '2026-11-09T12:00:00.000Z',
  warnings: ['Mocked test data'],
};
const response = {
  homeTeam: input.homeTeam,
  awayTeam: input.awayTeam,
  analysisType: input.analysisType,
  summary: 'Mocked comparison.',
  predictedWinner: null,
  confidence: 'low',
  homeStrengths: [],
  awayStrengths: [],
  keyFactors: ['Missing statistics'],
  goalieAnalysis: null,
  disclaimer: 'Not a guarantee or betting advice.',
};

describe('generateAnalysis', () => {
  it('uses a mocked Gemini response and returns an AIAnalysis instance', async () => {
    const generate = vi.fn().mockResolvedValue(JSON.stringify(response));
    const generator: GeminiTextGenerator = { generate };

    const result = await generateAnalysis(input, statistics, generator);

    expect(result.toJSON()).toEqual(response);
    expect(generate).toHaveBeenCalledOnce();
    expect(generate.mock.calls[0][0]).toContain('Compare scoring form.');
  });

  it('safely rejects a mocked invalid API response', async () => {
    const generator: GeminiTextGenerator = {
      generate: vi.fn().mockResolvedValue('```json\n{}\n```'),
    };

    await expect(generateAnalysis(input, statistics, generator))
      .rejects.toThrow('invalid JSON');
  });

  it('provides a useful quota message', () => {
    expect(toGeminiErrorMessage({ status: 429, message: 'RESOURCE_EXHAUSTED' }))
      .toContain('quota or rate limit');
  });

  it('provides a useful message for a retired model', () => {
    expect(toGeminiErrorMessage({
      status: 404,
      message: 'This model gemini-2.5-flash is no longer available.',
    })).toContain('gemini-3.8-flash');
  });
});
