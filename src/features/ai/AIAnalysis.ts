import { z } from 'zod';

export const confidenceSchema = z.enum(['low', 'medium', 'high']);

export const aiAnalysisSchema = z.object({
  homeTeam: z.string().min(1),
  awayTeam: z.string().min(1),
  analysisType: z.string().min(1),
  summary: z.string().min(1),
  predictedWinner: z.string().min(1).nullable(),
  confidence: confidenceSchema,
  homeStrengths: z.array(z.string().min(1)),
  awayStrengths: z.array(z.string().min(1)),
  keyFactors: z.array(z.string().min(1)),
  goalieAnalysis: z.string().min(1).nullable(),
  disclaimer: z.string().min(1),
}).strict();

export type AIAnalysisJSON = z.infer<typeof aiAnalysisSchema>;

export class AIAnalysis {
  readonly homeTeam: string;
  readonly awayTeam: string;
  readonly analysisType: string;
  readonly summary: string;
  readonly predictedWinner: string | null;
  readonly confidence: AIAnalysisJSON['confidence'];
  readonly homeStrengths: string[];
  readonly awayStrengths: string[];
  readonly keyFactors: string[];
  readonly goalieAnalysis: string | null;
  readonly disclaimer: string;

  private constructor(value: AIAnalysisJSON) {
    this.homeTeam = value.homeTeam;
    this.awayTeam = value.awayTeam;
    this.analysisType = value.analysisType;
    this.summary = value.summary;
    this.predictedWinner = value.predictedWinner;
    this.confidence = value.confidence;
    this.homeStrengths = [...value.homeStrengths];
    this.awayStrengths = [...value.awayStrengths];
    this.keyFactors = [...value.keyFactors];
    this.goalieAnalysis = value.goalieAnalysis;
    this.disclaimer = value.disclaimer;
  }

  static fromJSON(value: unknown): AIAnalysis {
    return new AIAnalysis(aiAnalysisSchema.parse(value));
  }

  toJSON(): AIAnalysisJSON {
    return {
      homeTeam: this.homeTeam,
      awayTeam: this.awayTeam,
      analysisType: this.analysisType,
      summary: this.summary,
      predictedWinner: this.predictedWinner,
      confidence: this.confidence,
      homeStrengths: [...this.homeStrengths],
      awayStrengths: [...this.awayStrengths],
      keyFactors: [...this.keyFactors],
      goalieAnalysis: this.goalieAnalysis,
      disclaimer: this.disclaimer,
    };
  }
}

export function parseAIAnalysisResponse(text: string): AIAnalysis {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Gemini returned invalid JSON. Please try again.');
  }

  const validated = aiAnalysisSchema.safeParse(parsed);
  if (!validated.success) {
    throw new Error('Gemini response did not match the required analysis format.');
  }

  return AIAnalysis.fromJSON(validated.data);
}
