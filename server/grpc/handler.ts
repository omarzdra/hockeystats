import type { ConnectRouter } from '@connectrpc/connect';
import { connectNodeAdapter } from '@connectrpc/connect-node';

import { HockeyStatsService } from '../../src/grpc/generated/hockeystats_pb.js';
import { createHockeyStatsService } from './hockeyStatsService.js';
import { NhlAdapter } from './nhlAdapter.js';

export function createGrpcHandler(
  adapter = new NhlAdapter(),
  streamDelayMs?: number,
) {
  return connectNodeAdapter({
    requestPathPrefix: '/grpc',
    readMaxBytes: 1024 * 1024,
    routes(router: ConnectRouter) {
      router.service(
        HockeyStatsService,
        createHockeyStatsService(adapter, streamDelayMs),
      );
    },
  });
}
