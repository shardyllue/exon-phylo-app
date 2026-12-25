import type {
  GeneInfo,
  GeneCdsBed,
  GeneSearchHit,
  GeneSearchInput,
  GeneTranscript,
  SequenceRecord,
} from './models.js';
import type { ApiResult } from './result.js';
import type {
  AlignmentResult,
  GeneDatabase,
  SequenceAligner,
} from './ports.js';

/** Facade over provider-neutral database and optional alignment ports. */
export abstract class Exon {
  protected constructor(
    protected readonly geneDatabase: GeneDatabase,
    protected readonly sequenceAligner?: SequenceAligner,
  ) {}

  searchGenes(input: GeneSearchInput): Promise<ApiResult<GeneSearchHit[]>> {
    return this.geneDatabase.searchGenes(input);
  }

  getGeneInfo(geneId: string): Promise<ApiResult<GeneInfo>> {
    return this.geneDatabase.getGeneInfo(geneId);
  }

  getGeneFasta(geneId: string): Promise<ApiResult<SequenceRecord>> {
    return this.geneDatabase.getGeneFasta(geneId);
  }

  getGeneTranscripts(geneId: string): Promise<ApiResult<GeneTranscript[]>> {
    return this.geneDatabase.getGeneTranscripts(geneId);
  }

  getGeneCdsBed(
    geneId: string,
    geneName?: string,
    geneNumber?: number,
  ): Promise<ApiResult<GeneCdsBed>> {
    return this.geneDatabase.getGeneCdsBed(geneId, geneName, geneNumber);
  }

  align(sequences: SequenceRecord[]): Promise<ApiResult<AlignmentResult>> {
    if (!this.sequenceAligner) {
      return Promise.resolve({
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'No sequence alignment provider has been configured.',
          provider: 'core',
          requestId: 'core',
        },
      });
    }
    return this.sequenceAligner.align(sequences);
  }
}
