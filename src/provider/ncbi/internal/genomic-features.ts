import { XMLParser } from 'fast-xml-parser';
import {
  genBankFeatureSchema,
  genBankRecordSchema,
  genBankXmlSchema,
} from '../types/schemas.js';
import { getFeatureQualifiers } from './feature-helpers.js';

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

export interface GenomicFeatureSet {
  features: Array<{
    feature: unknown;
    intervals: Array<{ start: number; end: number }>;
  }>;
  organism?: string;
  sequence?: string;
  accession?: string;
  definition?: string;
}

export function parseGenomicFeatures(
  xml: string,
  accession: string,
  geneId: string,
  geneSymbol: string | undefined,
  invalidPayload: (source: string, cause: unknown) => Error,
): GenomicFeatureSet {
  let parsedXml: unknown;
  try {
    parsedXml = xmlParser.parse(xml);
  } catch (error) {
    throw invalidPayload('EFetch genomic feature XML', error);
  }
  const root = genBankXmlSchema.safeParse(parsedXml);
  if (!root.success)
    throw invalidPayload('EFetch genomic feature XML', root.error);
  const records = Array.isArray(root.data.GBSet.GBSeq)
    ? root.data.GBSet.GBSeq
    : [root.data.GBSet.GBSeq];
  if (records.length !== 1) {
    throw invalidPayload(
      'EFetch genomic feature XML',
      new Error('Expected exactly one genomic record.'),
    );
  }
  const record = genBankRecordSchema.safeParse(records[0]);
  if (!record.success)
    throw invalidPayload('EFetch genomic feature record', record.error);

  const rawFeatures = asArray(record.data['GBSeq_feature-table']?.GBFeature);
  const features = rawFeatures.flatMap((rawFeature) => {
    const parsedFeature = genBankFeatureSchema.safeParse(rawFeature);
    if (
      !parsedFeature.success ||
      !['mRNA', 'CDS'].includes(parsedFeature.data.GBFeature_key)
    ) {
      return [];
    }
    const rawIntervals = asArray(
      parsedFeature.data.GBFeature_intervals?.GBInterval,
    );
    const intervals = rawIntervals
      .filter(
        (interval) =>
          !interval.GBInterval_accession ||
          interval.GBInterval_accession === accession,
      )
      .map((interval) => ({
        start: Math.min(interval.GBInterval_from, interval.GBInterval_to),
        end: Math.max(interval.GBInterval_from, interval.GBInterval_to),
      }));
    const qualifiers = getFeatureQualifiers(parsedFeature.data);
    const matchesGene = (qualifiers.db_xref ?? []).some(
      (xref) =>
        xref === `GeneID:${geneId}` ||
        xref.startsWith(`GeneID:${geneId}.`) ||
        xref.startsWith(`GeneID:${geneId};`),
    );
    const matchesSymbol = (qualifiers.gene ?? []).some((symbol) => {
      const normalized = symbol.toLowerCase();
      return (
        normalized === geneId.toLowerCase() ||
        (geneSymbol !== undefined && normalized === geneSymbol.toLowerCase())
      );
    });
    return matchesGene || matchesSymbol
      ? [{ feature: rawFeature, intervals }]
      : [];
  });

  return {
    features,
    organism: record.data.GBSeq_definition?.match(/^([A-Z][a-z]+ [a-z]+)/)?.[1],
    sequence: record.data.GBSeq_sequence,
    accession: record.data['GBSeq_accession-version'],
    definition: record.data.GBSeq_definition,
  };
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}
