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
