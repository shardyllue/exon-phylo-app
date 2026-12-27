export interface SearchIssue {
  query: string;
  message: string;
}

export interface BedResultItem {
  id?: string;
  title: string;
  rows: BedRow[];
  cdsLines: string[];
  messages: string[];
  succeeded: boolean;
}

export interface FastaResultItem {
  id?: string;
  title: string;
  entry: FastaEntry | null;
  messages: string[];
  succeeded: boolean;
}

export interface ProgressState {
  processed: number;
  total: number;
  elapsedMs: number;
  current: string;
}

export interface BedRow {
  organism: string;
  gene: string;
  accession: string;
  chromosome: string;
  start: number;
  end: number;
  strand: string;
  blocks: number;
  bed: string;
}

export interface FastaEntry {
  organism: string;
  gene: string;
  title: string;
  accession: string;
  sequence: string;
}
