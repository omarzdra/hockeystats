import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { Code, ConnectError, createClient, type Client } from '@connectrpc/connect';
import { createGrpcWebTransport } from '@connectrpc/connect-web';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createGrpcHandler } from '../server/grpc/handler.js';
import { mapNhlGame, NhlAdapter } from '../server/grpc/nhlAdapter.js';
import { HockeyStatsService } from '../src/grpc/generated/hockeystats_pb.js';

const games = [
  {
    id: 2026020310,
    gameDate: '2026-11-13',
    gameState: 'FUT',
    awayTeam: { abbrev: 'NYR', logo: 'https://example.test/NYR.svg' },
    homeTeam: { abbrev: 'VAN', logo: 'https://example.test/VAN.svg' },
  },
  {
    id: 2026020311,
    gameDate: '2026-11-13',
    gameState: 'FINAL',
    awayTeam: { abbrev: 'NSH', score: 2, logo: 'https://example.test/NSH.svg' },
    homeTeam: { abbrev: 'VGK', score: 4, logo: 'https://example.test/VGK.svg' },
  },
];

const fetchImpl: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith('/standings/now')) {
    return Response.json({
      standings: [
        {
          teamAbbrev: { default: 'VAN' },
          teamName: { default: 'Vancouver Canucks' },
          teamLogo: 'https://example.test/VAN.svg',
        },
      ],
    });
  }
  if (url.endsWith('/score/2026-11-13')) return Response.json({ games });
  if (url.endsWith('/score/2026-11-14')) return Response.json({ games: [] });
  if (url.endsWith('/score/2026-11-15')) return Response.json({ unexpected: true });
  if (url.endsWith('/gamecenter/2026020311/boxscore')) return Response.json(games[1]);
  return new Response(null, { status: 404 });
};

describe('NHL to protobuf mapping', () => {
  it('preserves an unavailable scheduled score instead of inventing zero', () => {
    const mapped = mapNhlGame(games[0]);
    expect(mapped).toMatchObject({
      gameId: 2026020310n,
      awayTeam: 'NYR',
      homeTeam: 'VAN',
      gameState: 'FUT',
    });
    expect(mapped.awayScore).toBeUndefined();
    expect(mapped.homeScore).toBeUndefined();
  });
});

describe('HockeyStats gRPC-Web service', () => {
  let server: Server;
  let client: Client<typeof HockeyStatsService>;

  beforeAll(async () => {
    const adapter = new NhlAdapter({
      baseUrl: 'https://nhl.test/v1',
      fetchImpl,
      timeoutMs: 1000,
    });
    server = createServer(createGrpcHandler(adapter, 0));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    client = createClient(
      HockeyStatsService,
      createGrpcWebTransport({ baseUrl: `http://127.0.0.1:${port}/grpc` }),
    );
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });

  it('returns games by date and an empty result', async () => {
    const teams = await client.getTeams({});
    expect(teams.teams).toHaveLength(1);
    expect(teams.teams[0]).toMatchObject({ abbreviation: 'VAN' });

    const response = await client.getGamesByDate({ date: '2026-11-13' });
    expect(response.games).toHaveLength(2);
    expect(response.games[1].homeScore).toBe(4);

    const empty = await client.getGamesByDate({ date: '2026-11-14' });
    expect(empty.games).toEqual([]);
  });

  it('returns game details and reports a missing game', async () => {
    const game = await client.getGameDetails({ gameId: 2026020311n });
    expect(game).toMatchObject({ homeTeam: 'VGK', awayTeam: 'NSH' });

    await expect(client.getGameDetails({ gameId: 999n })).rejects.toMatchObject({
      code: Code.NotFound,
    });
  });

  it('streams every game as a separate protobuf message', async () => {
    const received = [];
    for await (const game of client.streamGamesByDate({ date: '2026-11-13' })) {
      received.push(game.gameId);
    }
    expect(received).toEqual([2026020310n, 2026020311n]);
  });

  it('rejects invalid input and malformed upstream data', async () => {
    await expect(client.getGamesByDate({ date: '2026-02-30' })).rejects.toMatchObject({
      code: Code.InvalidArgument,
    });
    await expect(client.getGameDetails({ gameId: 0n })).rejects.toBeInstanceOf(ConnectError);
    await expect(client.getGamesByDate({ date: '2026-11-15' })).rejects.toMatchObject({
      code: Code.Unavailable,
    });
  });
});
