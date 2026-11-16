import { createServer } from 'node:http';

import { createGrpcHandler } from './handler.js';

const port = Number(process.env.GRPC_PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('GRPC_PORT must be an integer between 1 and 65535.');
}

const server = createServer(createGrpcHandler());
server.listen(port, () => {
  console.log(`HockeyStats gRPC-Web server listening on http://localhost:${port}/grpc`);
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
