import type { MrnaFeature } from '../types/features.js';
import { genBankFeatureSchema } from '../types/schemas.js';
import { getTranscriptVariant, normalizeProduct } from './product-matching.js';

export function featureKey(feature: unknown): string | undefined {
  const parsed = genBankFeatureSchema.safeParse(feature);
  return parsed.success ? parsed.data.GBFeature_key : undefined;
}

export function pickMrnaCandidate(
  candidates: MrnaFeature[],
  qualifiers: Record<string, string[]>,
): MrnaFeature | undefined {
  if (candidates.length === 1) return candidates[0];
  const variant = getTranscriptVariant(
    qualifiers.product?.[0] ?? qualifiers.gene?.[0],
  );
  if (variant) {
    const byVariant = candidates.filter(
      (candidate) => candidate.variant === variant,
    );
    if (byVariant.length === 1) return byVariant[0];
  }
  const cdsProduct = normalizeProduct(qualifiers.product?.[0]);
  if (cdsProduct) {
    const byProduct = candidates.filter((candidate) =>
      candidate.productNames.some(
        (product) => normalizeProduct(product) === cdsProduct,
      ),
    );
    if (byProduct.length === 1) return byProduct[0];
  }
  return undefined;
}

export function resolveMatchedMrna(
  transcriptAccession: string | undefined,
  variant: string | undefined,
  mrnaByAccession: Map<string, MrnaFeature>,
  mrnaByVariant: Map<
    string,
    { accession?: string; intervals: Array<{ start: number; end: number }> }
  >,
  intervalMatch: MrnaFeature | undefined,
  productMatch: (MrnaFeature & { accession: string }) | undefined,
): MrnaFeature | undefined {
  if (transcriptAccession) {
    const byAccession = mrnaByAccession.get(transcriptAccession);
    if (byAccession) return byAccession;
  }
  if (variant) {
    const byVariant = mrnaByVariant.get(variant);
    if (byVariant) {
      const accession = byVariant.accession;
      return {
        ...(accession ? { accession } : {}),
        variant,
        productNames: [],
        intervals: byVariant.intervals,
      };
    }
  }
  return intervalMatch ?? productMatch;
}

export function resolveTranscriptAccession(
  qualifiers: Record<string, string[]>,
  variant: string | undefined,
  mrnaByVariant: Map<
    string,
    { accession?: string; intervals: Array<{ start: number; end: number }> }
  >,
  intervalMatch: MrnaFeature | undefined,
  productMatch: (MrnaFeature & { accession: string }) | undefined,
  matchedMrna: MrnaFeature | undefined,
): string | undefined {
  return (
    qualifiers.transcript_id?.[0] ??
    (variant ? mrnaByVariant.get(variant)?.accession : undefined) ??
    intervalMatch?.accession ??
    productMatch?.accession ??
    matchedMrna?.accession
  );
}

export function findContainingMrna(
  cdsIntervals: Array<{ start: number; end: number }>,
  mrnaFeatures: MrnaFeature[],
  variant?: string,
): MrnaFeature | undefined {
  const cdsStart = Math.min(...cdsIntervals.map((interval) => interval.start));
  const cdsEnd = Math.max(...cdsIntervals.map((interval) => interval.end));
  const containing = mrnaFeatures.filter((mrna) => {
    const exons = mrna.intervals
      .map((interval) => ({
        start: Math.min(interval.start, interval.end),
        end: Math.max(interval.start, interval.end),
      }))
      .sort((left, right) => left.start - right.start);
    if (exons.length === 0) return false;
    const mrnaStart = exons[0]!.start;
    const mrnaEnd = exons.at(-1)!.end;
    if (cdsStart < mrnaStart || cdsEnd > mrnaEnd) return false;
    return cdsIntervals.every((cds) =>
      exons.some((exon) => cds.start >= exon.start && cds.end <= exon.end),
    );
  });
  if (containing.length === 1) return containing[0];
  if (variant) {
    const byVariant = containing.filter(
      (candidate) => candidate.variant === variant,
    );
    if (byVariant.length === 1) return byVariant[0];
  }
  return undefined;
}

export function findUniqueMrnaByProduct(
  cdsProduct: string | undefined,
  mrnaByAccession: Map<string, MrnaFeature>,
): (MrnaFeature & { accession: string }) | undefined {
  const normalizedCdsProduct = normalizeProduct(cdsProduct);
  if (!normalizedCdsProduct) return undefined;
  const matches = [...mrnaByAccession.entries()].filter(([, mrna]) =>
    mrna.productNames.some(
      (product) => normalizeProduct(product) === normalizedCdsProduct,
    ),
  );
  if (matches.length !== 1) return undefined;
  const [accession, mrna] = matches[0]!;
  return { accession, ...mrna };
}

export function selectPrimaryMrna(
  mrnaFeatures: MrnaFeature[],
): MrnaFeature | undefined {
  return (
    mrnaFeatures.find((mrna) => mrna.intervals.length > 1) ?? mrnaFeatures[0]
  );
}


