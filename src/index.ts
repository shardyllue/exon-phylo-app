export {
  checkNcbiConnectivity,
  NCBI_EINFO_ENDPOINT,
  type NcbiConnectivityOptions,
  type NcbiConnectivityResult,
} from './provider/ncbi/connectivity.js';
export { Exon } from './core/exon.js';
export { GeneDatabase, SequenceAligner } from './core/ports.js';
export type { AlignmentResult } from './types/alignment.js';
export type {
  GeneInfo,
  BedRecord,
  GeneCdsBed,
  GeneLocation,
  GeneSearchHit,
  GeneSearchInput,
  GeneTranscript,
  MoleculeType,
  SequenceRecord,
} from './types/index.js';
export type { ApiResult, ErrorCode, ResultMetadata } from './types/index.js';
export {
  DEFAULT_NCBI_CONFIG,
  type NcbiConfig,
  type RateLimitScheduler,
} from './config.js';
export {
  NcbiGeneDatabase,
  NcbiExon,
  type NcbiGeneDatabaseOptions,
} from './provider/ncbi/index.js';
export {
  RequestRateLimiter,
  defaultNcbiRateLimiter,
} from './provider/ncbi/index.js';
