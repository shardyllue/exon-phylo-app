import type { BedRecord, GeneLocation } from '../../../types/index.js';
import type { MatchedCds, MrnaFeature } from '../types/features.js';
import { genBankFeatureSchema } from '../types/schemas.js';
import type { GenomicFeatureSet } from './genomic-features.js';
import { getFeatureQualifiers, getIntervalKey } from './feature-helpers.js';
import {
  featureKey,
  findContainingMrna,
  findUniqueMrnaByProduct,
  pickMrnaCandidate,
  resolveMatchedMrna,
  resolveTranscriptAccession,
  selectPrimaryMrna,
} from './cds-matching.js';
import { getTranscriptVariant } from './product-matching.js';
import {
  buildTaxonomicGeneLabel,
  buildGeneRelativeCdsLines,
} from './cds-format.js';

type GenomicFeatures = GenomicFeatureSet['features'];

interface CdsRecordInput {
  features: GenomicFeatures;
  location: GeneLocation;
  geneId: string;
  geneSymbol?: string;
  organism?: string;
  taxonomicClass?: string;
  taxonomicOrder?: string;
}

interface CdsRecordOutput {
  records: BedRecord[];
  matchedCds: MatchedCds[];
  mrnaFeatures: MrnaFeature[];
  biologicalCdsCount: number;
}

export function buildCdsRecords(input: CdsRecordInput): CdsRecordOutput {
  const {
    features,
    location,
    geneId,
    geneSymbol,
    organism,
    taxonomicClass,
    taxonomicOrder,
  } = input;
  const mrnaByAccession = new Map<string, MrnaFeature>();
  const mrnaByVariant = new Map<
    string,
    { accession?: string; intervals: Array<{ start: number; end: number }> }
  >();
  const mrnaByIntervals = new Map<string, MrnaFeature[]>();
  const mrnaFeatures = getMrnaFeatures(
    features,
    mrnaByAccession,
    mrnaByVariant,
    mrnaByIntervals,
  );
  const cdsFeatures = getUniqueCdsFeatures(features);
  const biologicalCdsCount = features.filter(
    ({ feature }) => featureKey(feature) === 'CDS',
  ).length;
  const matchedCds: MatchedCds[] = [];
  const seenMatchedCds = new Set<string>();
  const seenBedRecords = new Set<string>();
  const records = cdsFeatures.flatMap(({ feature, intervals }) => {
    const parsedFeature = genBankFeatureSchema.safeParse(feature);
    if (!parsedFeature.success) return [];
    const qualifiers = getFeatureQualifiers(parsedFeature.data);
    const variant = getTranscriptVariant(
      qualifiers.product?.[0] ?? qualifiers.gene?.[0],
    );
    const matchingMrnas = mrnaByIntervals.get(getIntervalKey(intervals));
    const intervalMatch = matchingMrnas?.length
      ? pickMrnaCandidate(matchingMrnas, qualifiers)
      : undefined;
    const productMatch = findUniqueMrnaByProduct(
      qualifiers.product?.[0],
      mrnaByAccession,
    );
    const matchedMrna =
      resolveMatchedMrna(
        qualifiers.transcript_id?.[0],
        variant,
        mrnaByAccession,
        mrnaByVariant,
        intervalMatch,
        productMatch,
      ) ?? findContainingMrna(intervals, mrnaFeatures, variant);
    const transcriptAccession =
      resolveTranscriptAccession(
        qualifiers,
        variant,
        mrnaByVariant,
        intervalMatch,
        productMatch,
        matchedMrna,
      ) ??
      qualifiers.protein_id?.[0] ??
      qualifiers.locus_tag?.[0] ??
      `${geneId}:CDS`;
    if (intervals.length === 0) return [];
    const cdsKey = [transcriptAccession, getIntervalKey(intervals)].join('|');
    if (matchedMrna && !seenMatchedCds.has(cdsKey)) {
      seenMatchedCds.add(cdsKey);
      matchedCds.push({
        key: cdsKey,
        ...(variant ? { variant } : {}),
        transcriptAccession,
        mrnaIntervals: matchedMrna.intervals,
        cdsIntervals: intervals,
      });
    }
    if (seenBedRecords.has(cdsKey)) return [];
    seenBedRecords.add(cdsKey);
    return [
      buildBedRecord({
        intervals,
        location,
        geneId,
        geneSymbol,
        transcriptAccession,
        product: qualifiers.product?.[0],
        organism,
        taxonomicClass,
        taxonomicOrder,
      }),
    ];
  });

  if (mrnaFeatures.length === 0) {
    addUnsplicedCdsMatches(cdsFeatures, geneId, matchedCds);
  }
  return { records, matchedCds, mrnaFeatures, biologicalCdsCount };
}

export function buildGeneCdsLines(input: {
  features: GenomicFeatures;
  mrnaFeatures: MrnaFeature[];
  location: GeneLocation;
  geneId: string;
  geneName?: string;
  geneSymbol?: string;
  geneDescription?: string;
  geneNumber: number;
  biologicalCdsCount: number;
  organism?: string;
  taxonomicClass?: string;
  taxonomicOrder?: string;
}): string[] {
  const {
    features,
    mrnaFeatures,
    location,
    geneId,
    geneName,
    geneSymbol,
    geneDescription,
    geneNumber,
    biologicalCdsCount,
  } = input;
  if (biologicalCdsCount === 0) return [];
  const primaryMrna = selectPrimaryMrna(mrnaFeatures);
  const annotatedCdsIntervals = features.flatMap(({ feature, intervals }) => {
    const parsed = genBankFeatureSchema.safeParse(feature);
    if (!parsed.success || parsed.data.GBFeature_key !== 'CDS') return [];
    const qualifiers = getFeatureQualifiers(parsed.data);
    const accession = qualifiers.transcript_id?.[0];
    const variant = getTranscriptVariant(
      qualifiers.product?.[0] ?? qualifiers.gene?.[0],
    );
    if (
      accession &&
      primaryMrna?.accession &&
      accession !== primaryMrna.accession
    ) {
      return [];
    }
    if (variant && primaryMrna?.variant && variant !== primaryMrna.variant) {
      return [];
    }
    if (!accession && !variant && primaryMrna && mrnaFeatures.length > 1) {
      return [];
    }
    return intervals;
  });
  if (annotatedCdsIntervals.length === 0) return [];

  const label = buildTaxonomicGeneLabel({
    taxonomicClass: input.taxonomicClass,
    taxonomicOrder: input.taxonomicOrder,
    organism: input.organism,
    geneName,
    geneDescription,
    geneSymbol,
    geneId,
    geneNumber,
  });
  const geneLength = location.stop - location.start + 1;
  return buildGeneRelativeCdsLines(
    geneLength,
    annotatedCdsIntervals,
    primaryMrna?.intervals ?? [],
    label,
  );
}

function getMrnaFeatures(
  features: GenomicFeatures,
  mrnaByAccession: Map<string, MrnaFeature>,
  mrnaByVariant: Map<
    string,
    { accession?: string; intervals: Array<{ start: number; end: number }> }
  >,
  mrnaByIntervals: Map<string, MrnaFeature[]>,
): MrnaFeature[] {
  const mrnaFeatures: MrnaFeature[] = [];
  for (const { feature, intervals } of features) {
    const parsed = genBankFeatureSchema.safeParse(feature);
    if (!parsed.success || parsed.data.GBFeature_key !== 'mRNA') continue;
    if (intervals.length === 0) continue;
    const qualifiers = getFeatureQualifiers(parsed.data);
    const accession = qualifiers.transcript_id?.[0];
    const variant = getTranscriptVariant(
      qualifiers.product?.[0] ?? qualifiers.gene?.[0],
    );
    const mrna: MrnaFeature = {
      ...(accession ? { accession } : {}),
      ...(variant ? { variant } : {}),
      productNames: qualifiers.product ?? [],
      intervals,
    };
    mrnaFeatures.push(mrna);
    if (accession) mrnaByAccession.set(accession, mrna);
    const intervalKey = getIntervalKey(intervals);
    if (intervalKey) {
      const matchingMrnas = mrnaByIntervals.get(intervalKey) ?? [];
      matchingMrnas.push(mrna);
      mrnaByIntervals.set(intervalKey, matchingMrnas);
    }
    if (variant) mrnaByVariant.set(variant, { accession, intervals });
  }
  return mrnaFeatures;
}

function getUniqueCdsFeatures(features: GenomicFeatures): GenomicFeatures {
  const seen = new Set<string>();
  return features.filter(({ feature, intervals }) => {
    const parsed = genBankFeatureSchema.safeParse(feature);
    if (!parsed.success || parsed.data.GBFeature_key !== 'CDS') return false;
    if (intervals.length === 0) return false;
    const qualifiers = getFeatureQualifiers(parsed.data);
    const key = [
      qualifiers.transcript_id?.[0] ?? qualifiers.protein_id?.[0] ?? '',
      qualifiers.product?.[0],
      getIntervalKey(intervals),
    ].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildBedRecord(input: {
  intervals: Array<{ start: number; end: number }>;
  location: GeneLocation;
  geneId: string;
  geneSymbol?: string;
  transcriptAccession: string;
  product?: string;
  organism?: string;
  taxonomicClass?: string;
  taxonomicOrder?: string;
}): BedRecord {
  const genomicIntervals = input.intervals.map((interval) => ({
    start: input.location.start + interval.start - 1,
    end: input.location.start + interval.end - 1,
  }));
  const start = Math.min(...genomicIntervals.map((interval) => interval.start));
  const end = Math.max(...genomicIntervals.map((interval) => interval.end));
  const sorted = [...genomicIntervals].sort(
    (left, right) => left.start - right.start,
  );
  const chromStart = start - 1;
  const chromEnd = end;
  const blockSizes = sorted.map(
    (interval) => interval.end - interval.start + 1,
  );
  const blockStarts = sorted.map((interval) => interval.start - start);
  const strand = input.location.strand === 'reverse' ? '-' : '+';
  const name = [
    input.geneId,
    input.geneSymbol ?? 'gene',
    input.transcriptAccession,
    'CDS',
  ].join('|');
  const bedFields = [
    input.location.accession,
    chromStart,
    chromEnd,
    name,
    0,
    strand,
    chromStart,
    chromEnd,
    '0',
    sorted.length,
    blockSizes.join(','),
    blockStarts.join(','),
    input.organism,
    input.taxonomicClass,
    input.taxonomicOrder,
    input.geneId,
    input.geneSymbol ?? '',
    input.transcriptAccession,
    'CDS',
    input.product ?? '',
  ];
  return {
    chrom: input.location.accession,
    chromStart,
    chromEnd,
    name,
    score: 0,
    strand,
    thickStart: chromStart,
    thickEnd: chromEnd,
    itemRgb: '0',
    blockCount: sorted.length,
    blockSizes,
    blockStarts,
    ...(input.organism ? { organism: input.organism } : {}),
    ...(input.taxonomicClass ? { taxonomicClass: input.taxonomicClass } : {}),
    ...(input.taxonomicOrder ? { taxonomicOrder: input.taxonomicOrder } : {}),
    geneId: input.geneId,
    ...(input.geneSymbol ? { geneSymbol: input.geneSymbol } : {}),
    transcriptAccession: input.transcriptAccession,
    feature: 'CDS',
    ...(input.product ? { product: input.product } : {}),
    bed: bedFields.join('\t'),
  };
}

function addUnsplicedCdsMatches(
  cdsFeatures: GenomicFeatures,
  geneId: string,
  matchedCds: MatchedCds[],
): void {
  const seen = new Set<string>();
  for (const { feature, intervals } of cdsFeatures) {
    const parsed = genBankFeatureSchema.safeParse(feature);
    if (!parsed.success) continue;
    const qualifiers = getFeatureQualifiers(parsed.data);
    const proteinId = qualifiers.protein_id?.[0];
    const locusTag = qualifiers.locus_tag?.[0];
    const accession =
      qualifiers.transcript_id?.[0] ?? proteinId ?? locusTag ?? `${geneId}:CDS`;
    const key = [accession, getIntervalKey(intervals)].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const variant = getTranscriptVariant(qualifiers.product?.[0]);
    matchedCds.push({
      key,
      ...(variant ? { variant } : {}),
      transcriptAccession: accession,
      mrnaIntervals: intervals,
      cdsIntervals: intervals,
    });
  }
}
