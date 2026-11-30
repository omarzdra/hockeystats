import { createServer } from 'node:http';

import { createGrpcHandler } from './handler.js';
import { analyticsApi } from '../ipc/api.js';

const port = Number(process.env.GRPC_PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('GRPC_PORT must be an integer between 1 and 65535.');
}

const grpcHandler = createGrpcHandler();
const server = createServer((req, res) => {
  if (req.url?.startsWith('/api/')) void analyticsApi(req, res);
  else grpcHandler(req, res);
});
server.listen(port, () => {
  console.log(`HockeyStats API/gRPC-Web server PID ${process.pid} listening on http://localhost:${port} (/api, /grpc)`);
});

function shutdown(): void {
  server.close((error) => {
    if (error) {
      console.error('RPC server shutdown failed:', error.message);
      process.exitCode = 1;
    }
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
