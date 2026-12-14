export interface NcbiConfig {
  baseUrl?: string;
  timeoutMs?: number;
  tool?: string;
  email?: string;
  apiKey?: string;
  requestsPerSecond?: number;
  defaultSearchLimit?: number;
  maxSearchLimit?: number;
  /** Optional caller-supplied delay implementation for deterministic tests. */
  scheduler?: RateLimitScheduler;
  now?: () => number;
}

export interface RateLimitScheduler {
  sleep(milliseconds: number): Promise<void>;
}

export const DEFAULT_NCBI_CONFIG: Required<
  Pick<
    NcbiConfig,
    | 'baseUrl'
    | 'timeoutMs'
    | 'tool'
    | 'requestsPerSecond'
    | 'defaultSearchLimit'
    | 'maxSearchLimit'
  >
> = {
  baseUrl: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
  timeoutMs: 15_000,
  tool: 'exon_phylo_api',
  requestsPerSecond: 3,
  defaultSearchLimit: 20,
  maxSearchLimit: 1_000,
};
