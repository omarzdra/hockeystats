import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { pipeRequest, PipeError } from './client.js';
import { NhlGoalieAdapter, NhlGoalieError } from '../nhl/goalies.js';
import { MAX_FRAME_BYTES } from './protocol.js';

const nhl = new NhlGoalieAdapter();
const seasonSchema = z.string().regex(/^\d{8}$/).refine(s => Number(s.slice(4)) === Number(s.slice(0, 4)) + 1 && Number(s.slice(0, 4)) >= 1917 && Number(s.slice(0, 4)) <= 2200);
const idSchema = z.string().regex(/^[1-9]\d{0,9}$/);
const filtersSchema = z.object({ season: seasonSchema, gameType: z.coerce.number().pipe(z.union([z.literal(2), z.literal(3)])) });
const comparisonSchema = filtersSchema.extend({ firstId: idSchema, secondId: idSchema, limit: z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(20)]), requestId: z.string().min(1).max(100).optional() }).refine(p => p.firstId !== p.secondId, 'Choose two different goalies');

export async function analyticsApi(req: IncomingMessage, res: ServerResponse, request = pipeRequest, adapter = nhl) {
  const send = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  try {
    if (path === '/api/v1/goalie-comparison/seasons' && req.method === 'GET') {
      send(200, await adapter.seasons()); return;
    }
    if (path === '/api/v1/goalie-comparison/goalies' && req.method === 'GET') {
      const filters = filtersSchema.safeParse(Object.fromEntries(url.searchParams));
      if (!filters.success) { send(400, { error: { code: 'INVALID_QUERY', message: 'Choose a valid season and game type.' } }); return; }
      send(200, await adapter.directory(filters.data.season, filters.data.gameType)); return;
    }
    const player = /^\/api\/v1\/goalie-comparison\/players\/(\d+)$/.exec(path);
    if (player && req.method === 'GET') {
      if (!idSchema.safeParse(player[1]).success) { send(400, { error: { code: 'INVALID_QUERY', message: 'Invalid player ID.' } }); return; }
      send(200, await adapter.profile(player[1])); return;
    }
    if (path === '/api/v1/goalie-comparison/status' && req.method === 'GET') {
      send(200, await request({ requestId: randomUUID(), action: 'PING' })); return;
    }
    if (path !== '/api/v1/goalie-comparison' || req.method !== 'POST') { send(404, { error: { code: 'NOT_FOUND', message: 'Unknown endpoint.' } }); return; }
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_FRAME_BYTES) { send(413, { error: { code: 'BODY_TOO_LARGE', message: 'Request too large.' } }); return; }
    }
    let raw: unknown;
    try { raw = JSON.parse(body); } catch { send(400, { error: { code: 'INVALID_JSON', message: 'Invalid JSON.' } }); return; }
    const parsed = comparisonSchema.safeParse(raw);
    if (!parsed.success) { send(400, { error: { code: 'INVALID_DATA', message: 'Choose two different goalies, a valid season, game type and range.' } }); return; }
    const input = parsed.data;
    const [firstProfile, secondProfile, firstLog, secondLog] = await Promise.all([
      adapter.profile(input.firstId), adapter.profile(input.secondId),
      adapter.games(input.firstId, input.season, input.gameType), adapter.games(input.secondId, input.season, input.gameType),
    ]);
    const first = { ...firstLog.data, games: input.limit ? firstLog.data.games.slice(-input.limit) : firstLog.data.games };
    const second = { ...secondLog.data, games: input.limit ? secondLog.data.games.slice(-input.limit) : secondLog.data.games };
    const response = await request({ requestId: input.requestId ?? randomUUID(), action: 'COMPARE_GOALIES', payload: { first, second } });
    send(response.success ? 200 : 422, { ...response,
      players: { first: firstProfile.data, second: secondProfile.data },
      sources: [...firstProfile.sources, ...secondProfile.sources, ...firstLog.sources, ...secondLog.sources],
      selection: { season: input.season, gameType: input.gameType, limit: input.limit, firstAvailable: firstLog.data.games.length, secondAvailable: secondLog.data.games.length },
    });
  } catch (error) {
    if (error instanceof NhlGoalieError) send(error.code === 'NHL_NOT_FOUND' ? 404 : 503, { error: { code: error.code, source: 'nhl', message: error.message } });
    else if (error instanceof PipeError) send(503, { error: { code: error.code, source: 'ipc', message: error.message } });
    else send(500, { error: { code: 'INTERNAL_ERROR', source: 'api', message: 'Local API could not complete the request.' } });
  }
}
