import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import { analyze, compare } from './analytics.js';
import { pipePath } from './config.js';
import { requestSchema, type AnalyticsData, type AnalyticsResponse } from './contracts.js';
import { frames } from './protocol.js';

process.title = 'Hockey Statistics Worker';
const sockets = new Set<Socket>();
const server = createServer(socket => {
  sockets.add(socket);
  console.log(JSON.stringify({ event: 'connected', pid: process.pid }));
  socket.setEncoding('utf8');
  socket.setTimeout(30000, () => socket.destroy());
  const read = frames(line => {
    const start = performance.now();
    let requestId: string | null = null;
    let action = 'UNKNOWN';
    let response: AnalyticsResponse;
    try {
      let raw: unknown;
      try { raw = JSON.parse(line); } catch { throw new Error('INVALID_JSON'); }
      if (raw && typeof raw === 'object' && 'requestId' in raw && typeof raw.requestId === 'string') requestId = raw.requestId.slice(0, 100);
      const parsed = requestSchema.safeParse(raw);
      if (!parsed.success) throw new Error('INVALID_DATA');
      const request = parsed.data;
      requestId = request.requestId;
      action = request.action;
      let data: AnalyticsData;
      if (request.action === 'PING') data = { kind: 'ping', workerPid: process.pid };
      else if (request.action === 'ANALYZE_GOALIE') data = { kind: 'analysis', analysis: analyze(request.payload) };
      else {
        data = compare(request.payload.first, request.payload.second);
      }
      response = { requestId, success: true, transport: 'named-pipe', data,
        metadata: { processingTimeMs: performance.now() - start, workerPid: process.pid } };
    } catch (error) {
      const code = error instanceof Error ? error.message : 'INTERNAL_ERROR';
      response = { requestId, success: false, transport: 'named-pipe', error: { code, message: code === 'INVALID_JSON' ? 'Invalid JSON.' : 'Invalid analytics input.' },
        metadata: { processingTimeMs: performance.now() - start, workerPid: process.pid } };
    }
    console.log(JSON.stringify({ event: 'response', pid: process.pid, action, ...response }));
    socket.write(JSON.stringify(response) + '\n');
  });
  socket.on('data', chunk => {
    try { read(String(chunk)); } catch (error) {
      console.error(JSON.stringify({ event: 'protocol-error', message: String(error), pid: process.pid }));
      socket.destroy();
    }
  });
  socket.on('error', error => console.error(JSON.stringify({ event: 'socket-error', message: error.message, pid: process.pid })));
  socket.on('close', () => sockets.delete(socket));
});
server.on('error', error => { console.error(error); process.exitCode = 1; });
server.listen(pipePath, () => {
  console.log(JSON.stringify({ event: 'listening', name: process.title, pid: process.pid, pipePath }));
  process.send?.({ ready: true });
});
function shutdown() {
  for (const socket of sockets) socket.destroy();
  server.close(() => { if (process.connected) process.disconnect(); });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
process.on('message', message => { if (message === 'shutdown') shutdown(); });
