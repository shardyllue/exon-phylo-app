import type { AlignmentFormat, AlignmentResult } from '../../types/alignment.js';
import type { ApiResult } from '../../types/api-result.js';
import type { SequenceRecord } from '../../types/sequence.js';

export type GeneAlignmentStage = 'alignment' | 'tree' | 'complete' | 'none';

export type GeneAlignmentInputType = 'dna' | 'protein' | 'automatic';

export type GeneAlignmentStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface GeneAlignmentState {
  jobId: string;
  status: GeneAlignmentStatus;
  stage: GeneAlignmentStage;
  alignmentJobId?: string;
  treeJobId?: string;
  /** Percent is omitted because Job Dispatcher does not report progress values. */
  progress?: number;
  message?: string;
}

export type GeneAlignmentJob = GeneAlignmentState;

/** Independent service contract for alignment and phylogenetic tree jobs. */
export abstract class GeneAlignmentService {
  abstract startAlignment(
    sequences: SequenceRecord[],
  ): Promise<ApiResult<GeneAlignmentJob>>;

  abstract getStatus(jobId: string): Promise<ApiResult<GeneAlignmentState>>;

  abstract getResult(
    jobId: string,
    format: AlignmentFormat,
  ): Promise<ApiResult<AlignmentResult>>;

  abstract stop(jobId: string): Promise<ApiResult<GeneAlignmentState>>;
}
