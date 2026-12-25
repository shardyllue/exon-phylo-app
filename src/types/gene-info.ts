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
