import type { FastaRecord } from '../types/fasta-record.js';

export function parseFasta(
  raw: string,
  source: string,
  invalidPayload: (source: string, cause: unknown) => Error,
): FastaRecord {
  const normalized = raw.trim();
  const match = /^>([^\r\n]+)\r?\n([\s\S]+)$/.exec(normalized);
  if (!match)
    throw invalidPayload(
      source,
      new Error('Expected a FASTA header followed by sequence data.'),
    );
  const title = match[1]!.trim();
  const sequence = match[2]!.replace(/\s+/g, '').toUpperCase();
  if (!sequence || !/^[ACGTURYSWKMBDHVN*.-]+$/.test(sequence)) {
    throw invalidPayload(
      source,
      new Error('FASTA sequence is empty or contains invalid symbols.'),
    );
  }
  const accessionToken = title
    .split(/\s+/, 1)[0]!
    .replace(/^[^|]*\|([^|]+)\|$/, '$1');
  const accession =
    /^([^:]+):c?\d+-\d+$/.exec(accessionToken)?.[1] ?? accessionToken;
  return {
    accession,
    ...(title.length > accession.length ? { title } : {}),
    sequence,
    fasta: `>${title}\n${sequence}`,
  };
}

export function parseProteinFasta(
  raw: string,
  source: string,
  invalidPayload: (source: string, cause: unknown) => Error,
): FastaRecord {
  const normalized = raw.trim();
  const match = /^>([^\r\n]+)\r?\n([\s\S]+)$/.exec(normalized);
  if (!match)
    throw invalidPayload(
      source,
      new Error('Expected a FASTA header followed by protein sequence data.'),
    );
  const title = match[1]!.trim();
  const sequence = match[2]!.replace(/\s+/g, '').toUpperCase();
  if (!sequence || !/^[ABCDEFGHIKLMNPQRSTVWXYZUO*.-]+$/.test(sequence)) {
    throw invalidPayload(
      source,
      new Error('Protein FASTA sequence is empty or contains invalid symbols.'),
    );
  }
  const accessionToken = title
    .split(/\s+/, 1)[0]!
    .replace(/^[^|]*\|([^|]+)\|$/, '$1');
  const accession =
    /^([^:]+):c?\d+-\d+$/.exec(accessionToken)?.[1] ?? accessionToken;
  return {
    accession,
    ...(title.length > accession.length ? { title } : {}),
    sequence,
    fasta: `>${title}\n${sequence}`,
  };
}
