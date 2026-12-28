export type MoleculeType =
  'genomic DNA' | 'mRNA' | 'RNA' | 'protein' | 'unknown';

export interface SequenceRecord {
  accession: string;
  title?: string;
  sequence: string;
  moleculeType: MoleculeType;
  length: number;
  fasta: string;
}

export interface GeneTranscript {
  accession: string;
  title?: string;
  moleculeType: MoleculeType;
  length?: number;
  /** Sequence for the transcript record, including non-coding RNA records. */
  sequence?: SequenceRecord;
  mrna?: SequenceRecord;
  cds?: SequenceRecord;
}
