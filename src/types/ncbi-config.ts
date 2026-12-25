export interface NcbiConfig {
  baseUrl?: string;
  timeoutMs?: number;
  tool?: string;
  email?: string;
  apiKey?: string;
  requestsPerSecond?: number;
  defaultSearchLimit?: number;
  maxSearchLimit?: number;
  /** Optional delay implementation for deterministic tests. */
  scheduler?: RateLimitScheduler;
  now?: () => number;
}

export interface RateLimitScheduler {
  sleep(milliseconds: number): Promise<void>;
}

export interface NcbiConnectivityOptions {
  endpoint?: string;
  database?: string;
  timeoutMs?: number;
  client?: import('axios').AxiosInstance;
  limiter?: import('../provider/ncbi/rate-limiter.js').RequestRateLimiter;
}

export interface NcbiConnectivityResult {
  status: 'connected' | 'unavailable';
  endpoint: string;
  database: string;
  checkedAt: string;
  databases?: string[];
  error?: string;
}
