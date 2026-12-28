import type {
  GeneInfo,
  GeneCdsBed,
  GeneSearchHit,
  GeneSearchInput,
  GeneTranscript,
  SequenceRecord,
} from './models.js';
import type { ApiResult } from './result.js';
import type { GeneDatabase } from './ports.js';

/** Facade over the provider-neutral gene database port. */
export abstract class Exon {
  protected constructor(protected readonly geneDatabase: GeneDatabase) {}

  searchGenes(input: GeneSearchInput): Promise<ApiResult<GeneSearchHit[]>> {
    return this.geneDatabase.searchGenes(input);
  }

  getGeneInfo(geneId: string): Promise<ApiResult<GeneInfo>> {
    return this.geneDatabase.getGeneInfo(geneId);
  }

  getGeneFasta(
    geneId: string,
    subscribe?: boolean,
  ): Promise<ApiResult<SequenceRecord>>;
  getGeneFasta(
    geneIds: string[],
    subscribe?: boolean,
  ): Promise<ApiResult<SequenceRecord[]>>;
  getGeneFasta(
    geneId: string | string[],
    subscribe = false,
  ): Promise<ApiResult<SequenceRecord | SequenceRecord[]>> {
    return this.geneDatabase.getGeneFasta(geneId, subscribe);
  }

  getGeneProteinFasta(
    geneId: string,
    subscribe?: boolean,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>>;
  getGeneProteinFasta(
    geneIds: string[],
    subscribe?: boolean,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>>;
  getGeneProteinFasta(
    geneId: string | string[],
    subscribe = false,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>> {
    return this.geneDatabase.getGeneProteinFasta(geneId, subscribe, geneName);
  }

  getGeneTranscripts(geneId: string): Promise<ApiResult<GeneTranscript[]>> {
    return this.geneDatabase.getGeneTranscripts(geneId);
  }

  getGeneCdsBed(
    geneId: string,
    geneName?: string,
    geneNumber?: number,
  ): Promise<ApiResult<GeneCdsBed>>;
  getGeneCdsBed(
    geneIds: string[],
    geneName?: string,
  ): Promise<ApiResult<GeneCdsBed[]>>;
  getGeneCdsBed(
    geneId: string | string[],
    geneName?: string,
    geneNumber?: number,
  ): Promise<ApiResult<GeneCdsBed | GeneCdsBed[]>> {
    return this.geneDatabase.getGeneCdsBed(geneId, geneName, geneNumber);
  }
}
