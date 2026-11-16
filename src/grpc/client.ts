import { createClient } from '@connectrpc/connect';
import { createGrpcWebTransport } from '@connectrpc/connect-web';

import { HockeyStatsService } from './generated/hockeystats_pb.js';

const configuredBaseUrl = import.meta.env.VITE_GRPC_BASE_URL?.replace(/\/$/, '');
const baseUrl = configuredBaseUrl || `${window.location.origin}/grpc`;

const grpcWebTransport = createGrpcWebTransport({
  baseUrl,
  useBinaryFormat: true,
  defaultTimeoutMs: 10_000,
});

export const hockeyStatsClient = createClient(HockeyStatsService, grpcWebTransport);
