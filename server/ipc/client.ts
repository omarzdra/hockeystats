import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { pipePath } from './config.js';
import { requestSchema, type AnalyticsRequest, type AnalyticsResponse } from './contracts.js';
import { frames } from './protocol.js';

export class PipeError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
interface Options { path?: string; connectTimeoutMs?: number; responseTimeoutMs?: number; retryDelays?: number[] }
function attempt(request: AnalyticsRequest, options: Options): Promise<AnalyticsResponse> {
  return new Promise((resolve, reject) => {
    const socket = connect(options.path ?? pipePath);
    let settled = false;
    let timer = setTimeout(() => fail('TIMEOUT'), options.connectTimeoutMs ?? 1000);
    function finish(error?: Error, response?: AnalyticsResponse) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error); else resolve(response!);
    }
    function fail(code: string) { finish(new PipeError(code, 'Statistics Worker ni dosegljiv. Zaženite npm run ipc:server in kliknite Retry.')); }
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail('TIMEOUT'), options.responseTimeoutMs ?? 3000);
      socket.write(JSON.stringify(request) + '\n');
    });
    const read = frames(line => {
      const response = JSON.parse(line) as AnalyticsResponse;
      if (response.requestId !== request.requestId || response.transport !== 'named-pipe' || typeof response.success !== 'boolean' ||
        !response.metadata || !Number.isFinite(response.metadata.processingTimeMs) ||
        (response.success ? !response.data : !response.error)) throw new Error('INVALID_RESPONSE');
      finish(undefined, response);
    });
    socket.on('data', chunk => { try { read(String(chunk)); } catch { fail('INVALID_RESPONSE'); } });
    socket.on('error', (error: NodeJS.ErrnoException) => fail(error.code ?? 'PIPE_ERROR'));
    socket.on('close', () => { if (!settled) fail('ECONNRESET'); });
  });
}
export async function pipeRequest(input: AnalyticsRequest, options: Options = {}): Promise<AnalyticsResponse> {
  const request = requestSchema.parse(input);
  const retries = (options.retryDelays ?? [500, 1000, 2000]).slice(0, 3);
  for (let index = 0; ; index++) {
    try { return await attempt(request, options); } catch (error) {
      if (index >= retries.length || !(error instanceof PipeError) || error.code === 'INVALID_RESPONSE') throw error;
      await delay(retries[index]);
    }
  }
}
