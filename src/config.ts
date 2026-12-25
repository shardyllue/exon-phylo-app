import type { NcbiConfig } from './types/index.js';

export type { NcbiConfig, RateLimitScheduler } from './types/index.js';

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
