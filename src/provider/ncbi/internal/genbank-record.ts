import { XMLParser } from 'fast-xml-parser';
import type { GeneTranscript, SequenceRecord } from '../../../types/index.js';
import {
  extractFeatureSequence,
  inferMoleculeType,
} from './sequence-parsing.js';
import {
  genBankFeatureSchema,
  genBankRecordSchema,
  genBankXmlSchema,
} from '../types/schemas.js';

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

export function parseGenBankRecord(
  xml: string,
  invalidPayload: (source: string, cause: unknown) => Error,
): GeneTranscript {
  let parsedXml: unknown;
  try {
    parsedXml = xmlParser.parse(xml);
  } catch (error) {
    throw invalidPayload('EFetch GenBank XML', error);
  }
  const root = genBankXmlSchema.safeParse(parsedXml);
  if (!root.success) throw invalidPayload('EFetch GenBank XML', root.error);
  const entries = Array.isArray(root.data.GBSet.GBSeq)
    ? root.data.GBSet.GBSeq
    : [root.data.GBSet.GBSeq];
  if (entries.length !== 1) {
    throw invalidPayload(
      'EFetch GenBank XML',
      new Error(`Expected one GBSeq record, received ${entries.length}.`),
    );
  }
  const recordResult = genBankRecordSchema.safeParse(entries[0]);
  if (!recordResult.success)
    throw invalidPayload('EFetch GenBank record', recordResult.error);

  const record = recordResult.data;
  const accession =
    record['GBSeq_accession-version'] ??
    record['GBSeq_primary-accession'] ??
    record.GBSeq_locus;
  const sequence = record.GBSeq_sequence?.replace(/\s+/g, '').toUpperCase();
  if (!accession || !sequence) {
    throw invalidPayload(
      'EFetch GenBank record',
      new Error('The record is missing its accession or nucleotide sequence.'),
    );
  }

  const moleculeType = inferMoleculeType(record.GBSeq_moltype);
  const sequenceRecord = buildSequenceRecord(
    accession,
    record.GBSeq_definition,
    sequence,
    moleculeType,
  );
  const cds = buildCdsRecord(
    record['GBSeq_feature-table']?.GBFeature,
    accession,
    record.GBSeq_definition,
    sequence,
  );

  return {
    accession,
    ...(record.GBSeq_definition ? { title: record.GBSeq_definition } : {}),
    moleculeType,
    ...(record.GBSeq_length !== undefined
      ? { length: record.GBSeq_length }
      : {}),
    sequence: sequenceRecord,
    ...(moleculeType === 'mRNA' ? { mrna: sequenceRecord } : {}),
    ...(cds ? { cds } : {}),
  };
}

function buildSequenceRecord(
  accession: string,
  definition: string | undefined,
  sequence: string,
  moleculeType: SequenceRecord['moleculeType'],
): SequenceRecord {
  const fastaTitle = [accession, definition].filter(Boolean).join(' ');
  return {
    accession,
    ...(definition ? { title: definition } : {}),
    sequence,
    moleculeType,
    length: sequence.length,
    fasta: `>${fastaTitle}\n${sequence}`,
  };
}

function buildCdsRecord(
  rawFeatures: unknown,
  accession: string,
  definition: string | undefined,
  sequence: string,
): SequenceRecord | undefined {
  const features =
    rawFeatures === undefined
      ? []
      : Array.isArray(rawFeatures)
        ? rawFeatures
        : [rawFeatures];
  const cdsFeature = features.find((feature) => {
    const parsed = genBankFeatureSchema.safeParse(feature);
    return parsed.success && parsed.data.GBFeature_key === 'CDS';
  });
  const parsedCds = genBankFeatureSchema.safeParse(cdsFeature);
  const location = parsedCds.success
    ? parsedCds.data.GBFeature_location
    : undefined;
  const cdsSequence = location
    ? extractFeatureSequence(sequence, location)
    : undefined;
  if (!cdsSequence) return undefined;

  return {
    accession,
    title: `${definition ?? accession} CDS`,
    sequence: cdsSequence,
    moleculeType: 'mRNA',
    length: cdsSequence.length,
    fasta: `>${accession} CDS\n${cdsSequence}`,
  };
}
