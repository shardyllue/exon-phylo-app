export interface GeneSearchInput {
  organism: string;
  gene: string;
  limit?: number;
  offset?: number;
}

export interface GeneSearchHit {
  id: string;
  symbol?: string;
  description?: string;
  organism?: string;
}

export interface GeneLocation {
  chromosome?: string;
  accession: string;
  /** One-based inclusive genomic coordinates, normalized low to high. */
  start: number;
  stop: number;
  strand: 'forward' | 'reverse' | 'unknown';
  exonCount?: number;
}

export interface GeneInfo {
  id: string;
  symbol?: string;
  name?: string;
  description?: string;
  organism?: { scientificName?: string; commonName?: string; taxId?: number };
  aliases?: string[];
  chromosome?: string;
  mapLocation?: string;
  summary?: string;
  genomicLocations: GeneLocation[];
  providerMetadata?: { mimIds?: string[]; nomenclatureStatus?: string };
}

export type MoleculeType = 'genomic DNA' | 'mRNA' | 'RNA' | 'unknown';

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
