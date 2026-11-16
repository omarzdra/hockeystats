import type { MessageInitShape } from '@bufbuild/protobuf';
import { z } from 'zod';

import type { GameSchema, TeamSchema } from '../../src/grpc/generated/hockeystats_pb.js';

const localizedTextSchema = z.object({ default: z.string().min(1) }).passthrough();
const nhlTeamSchema = z.object({
  abbrev: z.string().min(2),
  score: z.number().int().nonnegative().optional(),
  logo: z.string().url().optional(),
}).passthrough();
const nhlGameSchema = z.object({
  id: z.number().int().positive(),
  gameDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gameState: z.string().min(1),
  awayTeam: nhlTeamSchema,
  homeTeam: nhlTeamSchema,
}).passthrough();
const scoreResponseSchema = z.object({ games: z.array(nhlGameSchema) }).passthrough();
const boxscoreResponseSchema = nhlGameSchema;
const standingSchema = z.object({
  teamAbbrev: localizedTextSchema,
  teamName: localizedTextSchema,
  teamLogo: z.string().url().optional(),
}).passthrough();
const standingsResponseSchema = z.object({
  standings: z.array(standingSchema),
}).passthrough();

type GrpcGame = MessageInitShape<typeof GameSchema>;
type GrpcTeam = MessageInitShape<typeof TeamSchema>;

export class NhlUpstreamError extends Error {
  constructor(message = 'NHL Web API is unavailable.') {
    super(message);
    this.name = 'NhlUpstreamError';
  }
}

export class NhlGameNotFoundError extends Error {
  constructor(gameId: bigint) {
    super(`NHL game ${gameId} was not found.`);
    this.name = 'NhlGameNotFoundError';
  }
}

export function mapNhlGame(game: z.infer<typeof nhlGameSchema>): GrpcGame {
  return {
    gameId: BigInt(game.id),
    date: game.gameDate,
    homeTeam: game.homeTeam.abbrev,
    awayTeam: game.awayTeam.abbrev,
    homeScore: game.homeTeam.score,
    awayScore: game.awayTeam.score,
    gameState: game.gameState,
  };
}

interface NhlAdapterOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class NhlAdapter {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: NhlAdapterOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.NHL_BASE_URL ?? 'https://api-web.nhle.com/v1').replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? Number(process.env.NHL_FETCH_TIMEOUT_MS ?? 8000);
  }

  async getTeams(signal?: AbortSignal): Promise<GrpcTeam[]> {
    const payload = await this.request('/standings/now', standingsResponseSchema, signal);
    const unique = new Map<string, GrpcTeam>();
    for (const standing of payload.standings) {
      unique.set(standing.teamAbbrev.default, {
        abbreviation: standing.teamAbbrev.default,
        name: standing.teamName.default,
        logo: standing.teamLogo ?? '',
      });
    }
    return [...unique.values()].sort((left, right) =>
      (left.name ?? '').localeCompare(right.name ?? ''));
  }

  async getGamesByDate(date: string, signal?: AbortSignal): Promise<GrpcGame[]> {
    const payload = await this.request(`/score/${encodeURIComponent(date)}`, scoreResponseSchema, signal);
    return payload.games.map(mapNhlGame);
  }

  async getGameDetails(gameId: bigint, signal?: AbortSignal): Promise<GrpcGame> {
    try {
      const game = await this.request(
        `/gamecenter/${gameId.toString()}/boxscore`,
        boxscoreResponseSchema,
        signal,
      );
      return mapNhlGame(game);
    } catch (error) {
      if (error instanceof NhlGameNotFoundError) throw error;
      if (error instanceof NhlUpstreamError && error.message.includes('(404)')) {
        throw new NhlGameNotFoundError(gameId);
      }
      throw error;
    }
  }

  private async request<T>(
    path: string,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const abortFromCaller = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abortFromCaller, { once: true });

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new NhlUpstreamError(`NHL Web API request failed (${response.status}).`);
      }
      const parsed = schema.safeParse(await response.json());
      if (!parsed.success) {
        throw new NhlUpstreamError('NHL Web API returned an unexpected response shape.');
      }
      return parsed.data;
    } catch (error) {
      if (error instanceof NhlUpstreamError) throw error;
      if (signal?.aborted) throw error;
      throw new NhlUpstreamError();
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abortFromCaller);
    }
  }
}
