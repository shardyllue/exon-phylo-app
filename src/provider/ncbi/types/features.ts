export interface MrnaFeature {
  accession?: string;
  variant?: string;
  productNames: string[];
  intervals: Array<{ start: number; end: number }>;
}

export interface MatchedCds {
  key?: string;
  variant?: string;
  transcriptAccession?: string;
  mrnaIntervals: Array<{ start: number; end: number }>;
  cdsIntervals: Array<{ start: number; end: number }>;
}
