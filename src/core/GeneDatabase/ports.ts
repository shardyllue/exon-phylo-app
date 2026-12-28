import type {
  ApiResult,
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
  abstract getGeneProteinFasta(
    geneId: string | string[],
    subscribe?: boolean,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>>;
  abstract getGeneTranscripts(
    geneId: string,
  ): Promise<ApiResult<GeneTranscript[]>>;
  abstract getGeneCdsBed(
    geneId: string | string[],
    geneName?: string,
    geneNumber?: number,
  ): Promise<ApiResult<GeneCdsBed | GeneCdsBed[]>>;
}
