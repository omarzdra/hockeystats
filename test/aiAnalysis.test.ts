import { describe, expect, it } from 'vitest';

import {
  AIAnalysis,
  aiAnalysisSchema,
  parseAIAnalysisResponse,
} from '../src/features/ai/AIAnalysis';

const validAnalysis = {
  homeTeam: 'Boston Bruins',
  awayTeam: 'New York Rangers',
  analysisType: 'Match Prediction',
  summary: 'A close matchup based on the supplied team form.',
  predictedWinner: 'Boston Bruins',
  confidence: 'medium' as const,
  homeStrengths: ['Home scoring form'],
  awayStrengths: ['Recent defense'],
  keyFactors: ['Goal differential'],
  goalieAnalysis: null,
  disclaimer: 'This statistical analysis is not a guarantee or betting advice.',
};

describe('AIAnalysis', () => {
  it('validates, deserializes, and serializes a structured response', () => {
    const instance = AIAnalysis.fromJSON(validAnalysis);

    expect(instance).toBeInstanceOf(AIAnalysis);
    expect(instance.toJSON()).toEqual(validAnalysis);
    expect(aiAnalysisSchema.parse(instance.toJSON())).toEqual(validAnalysis);
  });

  it('rejects an invalid confidence value', () => {
    expect(() => AIAnalysis.fromJSON({ ...validAnalysis, confidence: 'certain' }))
      .toThrow();
  });

  it('handles invalid JSON without exposing a parser exception', () => {
    expect(() => parseAIAnalysisResponse('{not-json'))
      .toThrow('Gemini returned invalid JSON');
  });

  it('rejects valid JSON with a missing required property', () => {
    const incomplete: Record<string, unknown> = { ...validAnalysis };
    delete incomplete.disclaimer;
    expect(() => parseAIAnalysisResponse(JSON.stringify(incomplete)))
      .toThrow('required analysis format');
  });
});
