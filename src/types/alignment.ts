export type AlignmentFormat = 'fasta' | 'newick';

export interface AlignmentResult {
  format: AlignmentFormat;
  content: string;
}
