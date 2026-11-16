import { Code, ConnectError, type HandlerContext, type ServiceImpl } from '@connectrpc/connect';

import { HockeyStatsService } from '../../src/grpc/generated/hockeystats_pb.js';
import { NhlAdapter, NhlGameNotFoundError, NhlUpstreamError } from './nhlAdapter.js';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function validateDate(date: string): void {
  if (!datePattern.test(date)) {
    throw new ConnectError('Date must use the YYYY-MM-DD format.', Code.InvalidArgument);
  }
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new ConnectError('Date is not a valid calendar date.', Code.InvalidArgument);
  }
}

export function validateGameId(gameId: bigint): void {
  if (gameId <= 0n || gameId > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ConnectError('gameId must be a positive integer.', Code.InvalidArgument);
  }
}

function toRpcError(error: unknown, context: HandlerContext): ConnectError {
  if (error instanceof ConnectError) return error;
  if (context.signal.aborted) return new ConnectError('RPC request was cancelled.', Code.Canceled);
  if (error instanceof NhlGameNotFoundError) return new ConnectError(error.message, Code.NotFound);
  if (error instanceof NhlUpstreamError) {
    return new ConnectError('NHL data is currently unavailable.', Code.Unavailable);
  }
  return new ConnectError('The RPC request could not be completed.', Code.Internal);
}

function waitForDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0) return Promise.resolve();
  if (signal.aborted) {
    return Promise.reject(new ConnectError('RPC stream was cancelled.', Code.Canceled));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ConnectError('RPC stream was cancelled.', Code.Canceled));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createHockeyStatsService(
  adapter: NhlAdapter,
  streamDelayMs = Number(process.env.GRPC_STREAM_DELAY_MS ?? 300),
): ServiceImpl<typeof HockeyStatsService> {
  return {
    async getTeams(_request, context) {
      try {
        return { teams: await adapter.getTeams(context.signal) };
      } catch (error) {
        throw toRpcError(error, context);
      }
    },

    async getGamesByDate(request, context) {
      validateDate(request.date);
      try {
        return { games: await adapter.getGamesByDate(request.date, context.signal) };
      } catch (error) {
        throw toRpcError(error, context);
      }
    },

    async getGameDetails(request, context) {
      validateGameId(request.gameId);
      try {
        return await adapter.getGameDetails(request.gameId, context.signal);
      } catch (error) {
        throw toRpcError(error, context);
      }
    },

    async *streamGamesByDate(request, context) {
      validateDate(request.date);
      let games;
      try {
        games = await adapter.getGamesByDate(request.date, context.signal);
      } catch (error) {
        throw toRpcError(error, context);
      }

      for (const [index, game] of games.entries()) {
        if (context.signal.aborted) {
          throw new ConnectError('RPC stream was cancelled.', Code.Canceled);
        }
        yield game;
        if (index < games.length - 1) {
          await waitForDelay(streamDelayMs, context.signal);
        }
      }
    },
  };
}
