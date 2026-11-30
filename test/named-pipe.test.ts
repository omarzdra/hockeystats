import { fork, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { pipeRequest } from '../server/ipc/client.js';
import { analyticsApi } from '../server/ipc/api.js';
import { demoGoalies } from './fixtures/goalies.js';
import { frames } from '../server/ipc/protocol.js';
import type { AnalyticsResponse } from '../server/ipc/contracts.js';
import { NhlGoalieAdapter } from '../server/nhl/goalies.js';

const children: ChildProcess[] = [];
const paths = () => process.platform === 'win32' ? String.raw`\\.\pipe\hs-test-${randomUUID()}` : join(tmpdir(), `hs-${randomUUID()}.sock`);
const ping = { requestId: 'test-ping', action: 'PING' as const };
async function worker(path: string) {
  const child = fork(resolve('.grpc-dist/server/ipc/worker.js'), [], {
    env: { ...process.env, HOCKEYSTATS_PIPE_PATH: path }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  children.push(child);
  await new Promise<void>((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error('Worker startup timeout')), 5000);
    child.once('message', () => { clearTimeout(timer); resolveReady(); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Worker exit ${code}`)); });
    child.once('error', reject);
  });
  return child;
}
afterEach(async () => {
  await Promise.all(children.splice(0).map(child => new Promise<void>(done => {
    if (child.exitCode !== null || child.signalCode !== null) { done(); return; }
    child.once('exit', () => done()); child.kill();
  })));
});

describe('real separate-process named pipe', () => {
  it('pings, analyzes, compares and reconnects with a different worker PID', async () => {
    const path = paths(); const child = await worker(path);
    const options = { path, retryDelays: [] };
    const pong = await pipeRequest(ping, options);
    expect(pong.metadata.workerPid).toBe(child.pid);
    expect(pong.metadata.workerPid).not.toBe(process.pid);
    const one = await pipeRequest({ requestId: 'analyze', action: 'ANALYZE_GOALIE', payload: demoGoalies[0] }, options);
    expect(one.data?.kind).toBe('analysis');
    const two = await pipeRequest({ requestId: 'compare', action: 'COMPARE_GOALIES', payload: { first: demoGoalies[0], second: demoGoalies[1] } }, options);
    expect(two.requestId).toBe('compare');
    if (two.data?.kind !== 'comparison') throw new Error('Expected comparison');
    expect(two.data.savePercentageDifference).toBeCloseTo(two.data.first.savePercentage! - two.data.second.savePercentage!);
    expect(two.metadata.processingTimeMs).toBeGreaterThanOrEqual(0);
    await new Promise<void>(done => { child.once('exit', () => done()); child.send('shutdown'); });
    const next = await worker(path);
    expect((await pipeRequest(ping, options)).metadata.workerPid).toBe(next.pid);
  });
  it('handles fragmented/coalesced requests, invalid JSON and invalid data on one connection', async () => {
    const path = paths(); await worker(path);
    const responses = await new Promise<AnalyticsResponse[]>((done, reject) => {
      const socket = connect(path); socket.setEncoding('utf8');
      const results: AnalyticsResponse[] = [];
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('Timed out')); }, 3000);
      socket.on('error', reject);
      socket.on('connect', () => {
        socket.write('{"request');
        setTimeout(() => socket.write('Id":"fragmented","action":"PING"}\nnot-json\n{"requestId":"bad","action":"ANALYZE_GOALIE","payload":{}}\n' + JSON.stringify(ping) + '\n'), 25);
      });
      const read = frames(line => {
        results.push(JSON.parse(line));
        if (results.length === 4) { clearTimeout(timer); socket.destroy(); done(results); }
      });
      socket.on('data', chunk => read(String(chunk)));
    });
    expect(responses.map(r => r.requestId)).toEqual(['fragmented', null, 'bad', 'test-ping']);
    expect(responses[1].error?.code).toBe('INVALID_JSON');
    expect(responses[2].error?.code).toBe('INVALID_DATA');
  });
  it('fails when unavailable after bounded attempts', async () => {
    await expect(pipeRequest(ping, { path: paths(), retryDelays: [10, 20, 40], connectTimeoutMs: 100 })).rejects.toMatchObject({ code: expect.stringMatching(/ENOENT|ECONNREFUSED/) });
  });
  it('recovers when the worker starts during retries', async () => {
    const path = paths();
    const request = pipeRequest(ping, { path, retryDelays: [100, 200, 400] });
    await delay(80); await worker(path);
    expect((await request).success).toBe(true);
  });
  it.each(['disconnect', 'timeout', 'fragmented'])('handles %s from a real fault-injection process', async mode => {
    const path = paths();
    const script = `const net=require('node:net'); const s=net.createServer(c=>{c.on('error',()=>{}); c.once('data',()=>{
      if(process.argv[2]==='disconnect') c.destroy();
      if(process.argv[2]==='fragmented') { const r=JSON.stringify({requestId:'test-ping',success:true,transport:'named-pipe',data:{kind:'ping',workerPid:process.pid},metadata:{processingTimeMs:0,workerPid:process.pid}})+'\\n'; c.write(r.slice(0,20));setTimeout(()=>c.end(r.slice(20)),20); }
    });});s.listen(process.argv[1],()=>process.send('ready'));`;
    const child = spawn(process.execPath, ['-e', script, path, mode], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    children.push(child);
    await new Promise<void>(done => child.once('message', () => done()));
    const request = pipeRequest(ping, { path, retryDelays: [], responseTimeoutMs: 100 });
    if (mode === 'fragmented') expect((await request).success).toBe(true);
    else await expect(request).rejects.toMatchObject({ code: mode === 'timeout' ? 'TIMEOUT' : 'ECONNRESET' });
  });
  it('fetches NHL through its adapter, sends normalized games through the real pipe and separates failures', async () => {
    const path = paths();
    const child = await worker(path);
    let nhlAvailable = true;
    const adapter = new NhlGoalieAdapter({ fetchImpl: async input => {
      if (!nhlAvailable) throw new Error('NHL offline');
      const url = String(input);
      if (url.endsWith('/landing')) return Response.json({ playerId: Number(url.split('/').at(-2)), position: 'G', firstName: { default: 'Test' }, lastName: { default: 'Goalie' } });
      if (url.includes('/game-log/')) return Response.json({ seasonId: 20262027, gameTypeId: 2, gameLog: [{ gameId: 1, gameDate: '2026-10-01', opponentAbbrev: 'ABC', shotsAgainst: 20, goalsAgainst: 2, toi: '59:57', decision: 'W', shutouts: 0 }] });
      if (url.endsWith('/season')) return Response.json([20252026, 20262027]);
      return Response.json({ data: [{ playerId: 1, goalieFullName: 'Test One' }, { playerId: 2, goalieFullName: 'Test Two' }], total: 2 });
    } });
    const server = createServer((req, res) => void analyticsApi(req, res, request => pipeRequest(request, { path, retryDelays: [] }), adapter));
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const addr = server.address(); if (!addr || typeof addr === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${addr.port}/api/v1/goalie-comparison`;
    try {
      expect((await fetch(base + '/demo')).status).toBe(404);
      expect((await (await fetch(base + '/goalies?season=20262027&gameType=2')).json()).data).toHaveLength(2);
      expect((await fetch(base + '/goalies?season=invalid')).status).toBe(400);
      expect((await fetch(base, { method: 'POST', body: 'bad' })).status).toBe(400);
      expect((await fetch(base, { method: 'POST', body: '{}' })).status).toBe(400);
      expect((await fetch(base + '/missing')).status).toBe(404);
      const response = await fetch(base, { method: 'POST', body: JSON.stringify({ requestId: 'http-through-pipe', firstId: '1', secondId: '2', season: '20262027', gameType: 2, limit: 5 }) });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ requestId: 'http-through-pipe', success: true, transport: 'named-pipe', metadata: { workerPid: child.pid }, data: { kind: 'comparison', first: { totalSaves: 18, savePercentage: 90 } }, selection: { firstAvailable: 1, limit: 5 } });
      expect((await fetch(base + '/status')).status).toBe(200);
      nhlAvailable = false;
      const nhlFailure = await fetch(base + '/goalies?season=20252026&gameType=2');
      expect(nhlFailure.status).toBe(503);
      expect((await nhlFailure.json()).error.source).toBe('nhl');
      await new Promise<void>(done => { child.once('exit', () => done()); child.send('shutdown'); });
      const pipeFailure = await fetch(base + '/status');
      expect(pipeFailure.status).toBe(503);
      expect((await pipeFailure.json()).error.source).toBe('ipc');
    } finally { await new Promise<void>(done => server.close(() => done())); }
  });
});

