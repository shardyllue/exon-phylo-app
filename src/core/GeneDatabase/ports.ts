import type {
  ApiResult,
  AlignmentResult,
  GeneCdsBed,
  GeneInfo,
  GeneSearchHit,
  GeneSearchInput,
  GeneTranscript,
  SequenceRecord,
} from '../../types/index.js';

/** Provider-neutral contract for gene search and retrieval. */
export abstract class GeneDatabase {
  abstract searchGenes(
    input: GeneSearchInput,
  ): Promise<ApiResult<GeneSearchHit[]>>;
  abstract getGeneInfo(geneId: string): Promise<ApiResult<GeneInfo>>;
  abstract getGeneFasta(
    geneId: string | string[],
    subscribe?: boolean,
  ): Promise<ApiResult<SequenceRecord | SequenceRecord[]>>;
  abstract getGeneTranscripts(
    geneId: string,
  ): Promise<ApiResult<GeneTranscript[]>>;
  abstract getGeneCdsBed(
    geneId: string | string[],
    geneName?: string,
    geneNumber?: number,
  ): Promise<ApiResult<GeneCdsBed | GeneCdsBed[]>>;
}

/** Alignment capability boundary. No alignment algorithm is bundled here. */
export abstract class SequenceAligner {
  abstract align(
    sequences: SequenceRecord[],
  ): Promise<ApiResult<AlignmentResult>>;
}

export type { AlignmentResult } from '../../types/alignment.js';
