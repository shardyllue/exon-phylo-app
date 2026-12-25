import type { AxiosInstance } from 'axios';
import type { NcbiConfig } from '../../../types/index.js';
import type { RequestRateLimiter } from '../rate-limiter.js';

export interface NcbiGeneDatabaseOptions extends NcbiConfig {
  client?: AxiosInstance;
  /** Supply one shared limiter when coordinating several adapter instances. */
  rateLimiter?: RequestRateLimiter;
}
