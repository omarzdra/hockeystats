/* global console, fetch, AbortSignal */
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import assert from 'node:assert/strict';
import { analyticsApi } from '../.grpc-dist/server/ipc/api.js';
import { pipeRequest } from '../.grpc-dist/server/ipc/client.js';

// Explicit live smoke: uses public NHL APIs, never a fixture or fallback dataset.
const path = process.platform === 'win32' ? String.raw`\\.\pipe\hs-live-${randomUUID()}` : join(tmpdir(), `hs-${randomUUID()}.sock`);
let worker;
const api = createServer((req, res) => void analyticsApi(req, res, request => pipeRequest(request, { path, retryDelays: [] })));
async function startWorker() {
  const child = fork('.grpc-dist/server/ipc/worker.js', [], { execArgv: [], env: { ...process.env, HOCKEYSTATS_PIPE_PATH: path }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  await new Promise((resolve, reject) => { child.once('message', resolve); child.once('error', reject); child.once('exit', code => reject(new Error(`Worker exited ${code}`))); });
  return child;
}
async function stopWorker() {
  if (worker?.exitCode === null && worker?.signalCode === null) await new Promise(resolve => { worker.once('exit', resolve); worker.send('shutdown'); });
}
try {
  worker = await startWorker();
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${api.address().port}/api/v1/goalie-comparison`;
  const get = async path => {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(45000) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  const seasons = await get('/seasons');
  const season = seasons.data.currentSeason;
  const directory = await get(`/goalies?season=${season}&gameType=2`);
  assert.ok(directory.data.length >= 2, 'NHL must have at least two goalies with appearances');
  const ids = directory.data.slice(0, 2).map(p => p.goalieId);
  console.log(`LIVE NHL directory: ${directory.data.length} goalies, season ${season}`);
  for (const limit of [0, 5, 10, 20]) {
    const response = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ firstId: ids[0], secondId: ids[1], season, gameType: 2, limit }), signal: AbortSignal.timeout(45000) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.metadata.workerPid, worker.pid);
    assert.notEqual(result.metadata.workerPid, process.pid);
    assert.equal(result.transport, 'named-pipe');
    assert.equal(result.data.kind, 'comparison');
    for (const key of ['first', 'second']) {
      assert.equal(result.data[key].gamesPlayed, limit ? Math.min(limit, result.selection[`${key}Available`]) : result.selection[`${key}Available`]);
    }
    if (limit) assert.ok(result.sources.every(s => s.cacheHit), 'Repeated player/log requests must use cache');
    console.log(JSON.stringify({ limit, players: result.players, first: { games: result.data.first.gamesPlayed, sv: result.data.first.savePercentage, gaa: result.data.first.goalsAgainstAverage }, second: { games: result.data.second.gamesPlayed, sv: result.data.second.savePercentage }, workerPid: result.metadata.workerPid, processingTimeMs: result.metadata.processingTimeMs, cacheHit: result.sources.every(s => s.cacheHit) }));
  }
  const playoffSeason = seasons.data.seasons.find(s => s < season);
  if (playoffSeason) {
    const playoffs = await get(`/goalies?season=${playoffSeason}&gameType=3`);
    assert.ok(playoffs.data.length >= 2);
    const response = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ firstId: playoffs.data[0].goalieId, secondId: playoffs.data[1].goalieId, season: playoffSeason, gameType: 3, limit: 0 }), signal: AbortSignal.timeout(45000) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.selection.gameType, 3);
    assert.ok(result.data.first.gamesPlayed > 0 && result.data.second.gamesPlayed > 0);
    console.log(`PASS live playoffs ${playoffSeason}: ${result.players.first.name} / ${result.players.second.name}`);
  }
  await stopWorker();
  assert.equal((await fetch(base + '/status')).status, 503);
  worker = await startWorker();
  assert.equal((await get('/status')).success, true);
  console.log('PASS live NHL -> local REST API -> actual named pipe -> separate worker, all ranges, cache, shutdown and reconnect');
} finally {
  await new Promise(resolve => api.close(resolve));
  await stopWorker();
}
