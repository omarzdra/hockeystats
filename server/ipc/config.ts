import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const pipePath = process.env.HOCKEYSTATS_PIPE_PATH ?? (process.platform === 'win32'
  ? String.raw`\\.\pipe\hockeystats-analytics`
  : join(tmpdir(), 'hockeystats-analytics.sock'));
