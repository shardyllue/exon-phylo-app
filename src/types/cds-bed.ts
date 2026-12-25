/** BED12 fields plus taxonomic metadata and CDS annotation. */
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
  /** BED12 columns followed by gene and taxonomy metadata. */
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
  bed: string;
  lines: string[];
  text: string;
}
