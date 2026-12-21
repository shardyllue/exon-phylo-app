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

export interface BedRecord {
  chrom: string;
  /** BED uses zero-based, half-open coordinates. */
  chromStart: number;
  chromEnd: number;
  name: string;
  score: 0;
  strand: '+' | '-';
  thickStart: number;
  thickEnd: number;
  itemRgb: '0';
  blockCount: number;
  blockSizes: number[];
  blockStarts: number[];
  organism?: string;
  taxonomicClass?: string;
  taxonomicOrder?: string;
  geneId: string;
  geneSymbol?: string;
  transcriptAccession: string;
  feature: 'CDS';
  product?: string;
  /** BED12 fields followed by organism, taxonomy, gene IDs, transcript, feature, and product. */
  bed: string;
}

/** BED12 plus taxonomic and gene metadata for all annotated transcript CDSs. */
export interface GeneCdsBed {
  geneId: string;
  geneSymbol?: string;
  organism?: string;
  taxonomicClass?: string;
  taxonomicOrder?: string;
  records: BedRecord[];
  /** All tab-delimited BED lines joined by newlines, ready to save as a .bed file. */
  bed: string;
  /** Human-readable line per CDS exon after matching it to the mRNA transcript. */
  lines: string[];
  /** Human-readable lines joined by newlines, in the requested display order. */
  text: string;
}
