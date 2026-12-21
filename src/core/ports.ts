import type {
  GeneInfo,
  GeneCdsBed,
  GeneSearchHit,
  GeneSearchInput,
  GeneTranscript,
  SequenceRecord,
} from './models.js';
import type { ApiResult } from './result.js';

/** Provider-neutral port for gene search, metadata, and sequence retrieval. */
export abstract class GeneDatabase {
  abstract searchGenes(
    input: GeneSearchInput,
  ): Promise<ApiResult<GeneSearchHit[]>>;
  abstract getGeneInfo(geneId: string): Promise<ApiResult<GeneInfo>>;
  abstract getGeneFasta(geneId: string): Promise<ApiResult<SequenceRecord>>;
  abstract getGeneTranscripts(
    geneId: string,
  ): Promise<ApiResult<GeneTranscript[]>>;
  abstract getGeneCdsBed(
    geneId: string,
    geneName?: string,
  ): Promise<ApiResult<GeneCdsBed>>;
}

/** Alignment capability boundary. No alignment algorithm is bundled here. */
export abstract class SequenceAligner {
  abstract align(
    sequences: SequenceRecord[],
  ): Promise<ApiResult<AlignmentResult>>;
}

export interface AlignmentResult {
  format: string;
  content: string;
}
