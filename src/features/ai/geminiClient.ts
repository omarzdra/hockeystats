import { AIAnalysis, parseAIAnalysisResponse } from './AIAnalysis';
import { buildAnalysisPrompt, validateAnalysisInput } from './analysisPrompt';
import type { AnalysisInput, MatchStatistics } from './types';

export const analysisJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    homeTeam: { type: 'string' },
    awayTeam: { type: 'string' },
    analysisType: { type: 'string' },
    summary: { type: 'string' },
    predictedWinner: { type: ['string', 'null'] },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    homeStrengths: { type: 'array', items: { type: 'string' } },
    awayStrengths: { type: 'array', items: { type: 'string' } },
    keyFactors: { type: 'array', items: { type: 'string' } },
    goalieAnalysis: { type: ['string', 'null'] },
    disclaimer: { type: 'string' },
  },
  required: [
    'homeTeam', 'awayTeam', 'analysisType', 'summary', 'predictedWinner',
    'confidence', 'homeStrengths', 'awayStrengths', 'keyFactors',
    'goalieAnalysis', 'disclaimer',
  ],
} as const;

export interface GeminiTextGenerator {
  generate(prompt: string): Promise<string>;
}

function createBrowserGenerator(): GeminiTextGenerator {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY?.trim();
  const model = import.meta.env.VITE_GEMINI_MODEL?.trim() || 'gemini-3.8-flash';
  if (!apiKey) {
    throw new Error('VITE_GEMINI_API_KEY is missing. Add it to the root .env file and restart Vite.');
  }

  return {
    async generate(prompt: string) {
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: analysisJsonSchema,
        },
      });
      if (!response.text) throw new Error('Gemini returned an empty response.');
      return response.text;
    },
  };
}

export async function generateAnalysis(
  input: AnalysisInput,
  statistics: MatchStatistics,
  generator?: GeminiTextGenerator,
): Promise<AIAnalysis> {
  validateAnalysisInput(input);
  const prompt = buildAnalysisPrompt(input, statistics);
  const responseText = await (generator ?? createBrowserGenerator()).generate(prompt);
  return parseAIAnalysisResponse(responseText);
}

export function toGeminiErrorMessage(reason: unknown): string {
  const error = reason as { status?: number; code?: number | string; message?: string };
  const message = error?.message ?? '';
  if (error?.status === 429 || error?.code === 429 || /quota|rate limit|resource exhausted/i.test(message)) {
    return 'Gemini quota or rate limit was reached. Wait a moment, verify the Free Tier quota, and try again.';
  }
  if (error?.status === 404 || error?.code === 404 || /no longer available|model.*not found|NOT_FOUND/i.test(message)) {
    return 'The configured Gemini model is unavailable. Set VITE_GEMINI_MODEL to a currently supported model such as gemini-3.8-flash, then restart Vite.';
  }
  if (/api key|permission|403|401/i.test(message)) {
    return 'Gemini rejected the browser request. Verify the API key and its browser/API restrictions.';
  }
  return message || 'The AI analysis could not be generated. Please try again.';
}
