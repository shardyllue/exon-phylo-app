import type { AxiosInstance } from 'axios';
import type { GeneAlignmentInputType } from '../../core/GeneAlignment/types.js';

export type EbiMafftAlgorithm = 'default' | 'linsi' | 'ginsi' | 'einsi';

export interface EbiGeneAlignmentOptions {
  email: string;
  baseUrl?: string;
  timeoutMs?: number;
  sequenceType?: GeneAlignmentInputType;
  algorithm?: EbiMafftAlgorithm;
  buildTree?: boolean;
  client?: AxiosInstance;
}

export interface EbiJob {
  id: string;
  stage: 'alignment' | 'tree';
  alignment?: string;
  tree?: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  message?: string;
  transition?: Promise<void>;
}

export interface EbiResultType {
  identifier: string;
  label?: string;
  description?: string;
  mediaType?: string;
  fileSuffix?: string;
}
