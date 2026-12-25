import type { ApiResult, BedRecord, GeneCdsBed } from '../../../types/index.js';
import { failure, success } from '../../../core/result.js';
import type { NcbiGeneDatabase } from '../index.js';
import type { MatchedCds, MrnaFeature } from '../types/features.js';
import {
  buildGeneRelativeCdsLines,
  inferGeneName,
  toLabelPart,
} from './cds-format.js';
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
import { getFeatureQualifiers, getIntervalKey } from './feature-helpers.js';
import { genBankFeatureSchema } from '../types/schemas.js';

export async function getGeneCdsBed(
  database: NcbiGeneDatabase,
  geneId: string,
    requestedGeneName?: string,
    requestedGeneNumber = 1,
): Promise<ApiResult<GeneCdsBed>> {
    const requestId = database.nextRequestId();
    if (!geneId.trim()) {
      return failure(
        'INVALID_INPUT',
        'geneId must be a non-empty identifier.',
        'ncbi',
        requestId,
      );
    }
    if (!Number.isInteger(requestedGeneNumber) || requestedGeneNumber < 1) {
      return failure(
        'INVALID_INPUT',
        'geneNumber must be a positive integer.',
        'ncbi',
        requestId,
      );
    }

    try {
      const geneResult = await database.getGeneInfo(geneId);
      if (!geneResult.ok) return { ok: false, error: geneResult.error };
      const location =
        geneResult.data.genomicLocations[0] ??
        (await database.resolveGeneXmlLocation(geneId));
      if (!location) {
        return failure(
          'NOT_FOUND',
          `NCBI Gene '${geneId}' has no genomic sequence location for BED export.`,
          'ncbi',
          requestId,
        );
      }
      const genomic = await database.getGenomicFeatures(
        location.accession,
        location.start,
        location.stop,
        geneId,
        geneResult.data.symbol,
      );

      const warnings: string[] = [];
      let taxonomicClass: string | undefined;
      let taxonomicOrder: string | undefined;
      const taxId = geneResult.data.organism?.taxId;
      if (taxId !== undefined) {
        try {
          const taxonomy = await database.getTaxonomy(taxId);
          taxonomicClass = taxonomy.taxonomicClass;
          taxonomicOrder = taxonomy.taxonomicOrder;
          if (!taxonomicClass)
            warnings.push('NCBI taxonomy has no class rank.');
          if (!taxonomicOrder)
            warnings.push('NCBI taxonomy has no order rank.');
        } catch (error) {
          const taxonomyFailure = database.toFailure(error, requestId);
          if (!taxonomyFailure.ok) {
            warnings.push(
              `NCBI taxonomy lookup failed (${taxonomyFailure.error.code}): ${taxonomyFailure.error.message}`,
            );
          }
        }
      } else {
        warnings.push(
          'Gene record has no organism TaxID; class and order are unavailable.',
        );
      }

      const organism =
        geneResult.data.organism?.scientificName ?? genomic.organism;
      const mrnaByAccession = new Map<string, MrnaFeature>();
      const mrnaByVariant = new Map<
        string,
        {
          accession?: string;
          intervals: Array<{ start: number; end: number }>;
        }
      >();
      const mrnaByIntervals = new Map<string, MrnaFeature[]>();
      const mrnaFeatures: MrnaFeature[] = [];
      for (const { feature, intervals } of genomic.features) {
        const parsedFeature = genBankFeatureSchema.safeParse(feature);
        if (
          !parsedFeature.success ||
          parsedFeature.data.GBFeature_key !== 'mRNA'
        )
          continue;
        if (intervals.length === 0) continue;
        const qualifiers = getFeatureQualifiers(parsedFeature.data);
        const transcriptAccession = qualifiers.transcript_id?.[0];
        const variant = getTranscriptVariant(
          qualifiers.product?.[0] ?? qualifiers.gene?.[0],
        );
        const mrna: MrnaFeature = {
          ...(transcriptAccession ? { accession: transcriptAccession } : {}),
          ...(variant ? { variant } : {}),
          productNames: qualifiers.product ?? [],
          intervals,
        };
        mrnaFeatures.push(mrna);
        if (transcriptAccession) mrnaByAccession.set(transcriptAccession, mrna);
        const intervalKey = getIntervalKey(intervals);
        if (intervalKey) {
          const matchingMrnas = mrnaByIntervals.get(intervalKey) ?? [];
          matchingMrnas.push(mrna);
          mrnaByIntervals.set(intervalKey, matchingMrnas);
        }
        if (variant)
          mrnaByVariant.set(variant, {
            accession: transcriptAccession,
            intervals,
          });
      }
      const seenCdsFeatures = new Set<string>();
      const cdsFeatures = genomic.features.filter(({ feature, intervals }) => {
        const parsedFeature = genBankFeatureSchema.safeParse(feature);
        if (
          !parsedFeature.success ||
          parsedFeature.data.GBFeature_key !== 'CDS'
        ) {
          return false;
        }
        if (intervals.length === 0) return false;
        const qualifiers = getFeatureQualifiers(parsedFeature.data);
        const key = [
          qualifiers.transcript_id?.[0] ?? qualifiers.protein_id?.[0] ?? '',
          qualifiers.product?.[0],
          getIntervalKey(intervals),
        ].join('|');
        if (seenCdsFeatures.has(key)) return false;
        seenCdsFeatures.add(key);
        return true;
      });
      const biologicalCdsCount = genomic.features.filter(
        ({ feature }) => featureKey(feature) === 'CDS',
      ).length;
      const matchedCds: MatchedCds[] = [];
      const seenMatchedCds = new Set<string>();
      const seenBedRecords = new Set<string>();
      const records: BedRecord[] = cdsFeatures.flatMap(
        ({ feature, intervals }) => {
          const featureData = genBankFeatureSchema.safeParse(feature);
          if (!featureData.success) return [];
          const qualifiers = getFeatureQualifiers(featureData.data);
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
            `${geneResult.data.id}:CDS`;
          if (intervals.length === 0) return [];
          const cdsKey = [transcriptAccession, getIntervalKey(intervals)].join(
            '|',
          );
          if (matchedMrna) {
            if (!seenMatchedCds.has(cdsKey)) {
              seenMatchedCds.add(cdsKey);
              matchedCds.push({
                key: cdsKey,
                ...(variant ? { variant } : {}),
                transcriptAccession,
                mrnaIntervals: matchedMrna.intervals,
                cdsIntervals: intervals,
              });
            }
          }
          if (seenBedRecords.has(cdsKey)) {
            return [];
          }
          seenBedRecords.add(cdsKey);
          const genomicIntervals = intervals.map((interval) => ({
            start: location.start + interval.start - 1,
            end: location.start + interval.end - 1,
          }));
          const start = Math.min(
            ...genomicIntervals.map((interval) => interval.start),
          );
          const end = Math.max(
            ...genomicIntervals.map((interval) => interval.end),
          );
          const sorted = [...genomicIntervals].sort(
            (left, right) => left.start - right.start,
          );
          const chromStart = start - 1;
          const chromEnd = end;
          const blockSizes = sorted.map(
            (interval) => interval.end - interval.start + 1,
          );
          const blockStarts = sorted.map((interval) => interval.start - start);
          const strand = location.strand === 'reverse' ? '-' : '+';
          const product = qualifiers.product?.[0];
          const name = [
            geneResult.data.id,
            geneResult.data.symbol ?? 'gene',
            transcriptAccession,
            'CDS',
          ].join('|');
          const bedFields = [
            location.accession,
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
            organism,
            taxonomicClass,
            taxonomicOrder,
            geneResult.data.id,
            geneResult.data.symbol ?? '',
            transcriptAccession,
            'CDS',
            product ?? '',
          ];
          return [
            {
              chrom: location.accession,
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
              ...(organism ? { organism } : {}),
              ...(taxonomicClass ? { taxonomicClass } : {}),
              ...(taxonomicOrder ? { taxonomicOrder } : {}),
              geneId: geneResult.data.id,
              ...(geneResult.data.symbol
                ? { geneSymbol: geneResult.data.symbol }
                : {}),
              transcriptAccession,
              feature: 'CDS',
              ...(product ? { product } : {}),
              bed: bedFields.join('\t'),
            },
          ];
        },
      );
      if (mrnaFeatures.length === 0) {
        // Prokaryotic and other non-spliced genes often annotate only CDS
        // features (with the genomic location on the Gene record) and no mRNA.
        const seenProkaryotic = new Set<string>();
        for (const { feature, intervals } of cdsFeatures) {
          const parsedFeature = genBankFeatureSchema.safeParse(feature);
          if (!parsedFeature.success) continue;
          const qualifiers = getFeatureQualifiers(parsedFeature.data);
          const proteinId = qualifiers.protein_id?.[0];
          const locusTag = qualifiers.locus_tag?.[0];
          const accession =
            qualifiers.transcript_id?.[0] ??
            proteinId ??
            locusTag ??
            `${geneResult.data.id}:CDS`;
          const key = [accession, getIntervalKey(intervals)].join('|');
          if (seenProkaryotic.has(key)) continue;
          seenProkaryotic.add(key);
          matchedCds.push({
            key,
            ...(getTranscriptVariant(qualifiers.product?.[0])
              ? { variant: getTranscriptVariant(qualifiers.product?.[0]) }
              : {}),
            transcriptAccession: accession,
            mrnaIntervals: intervals,
            cdsIntervals: intervals,
          });
        }
      }

      const geneName =
        requestedGeneName?.trim() ||
        inferGeneName(geneResult.data.description) ||
        geneResult.data.symbol ||
        geneResult.data.id;
      const taxonomicLabel = [taxonomicClass, taxonomicOrder, organism]
        .filter((value): value is string => value !== undefined)
        .map(toLabelPart)
        .join('_');
      const label = `${taxonomicLabel}_${toLabelPart(geneName)}${requestedGeneNumber}`;
      const geneLength = location.stop - location.start + 1;
      const primaryMrna = selectPrimaryMrna(mrnaFeatures);
      const annotatedIntervals = genomic.features.flatMap(
        ({ feature, intervals }) => {
          const parsed = genBankFeatureSchema.safeParse(feature);
          if (!parsed.success) return [];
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
          if (
            variant &&
            primaryMrna?.variant &&
            variant !== primaryMrna.variant
          ) {
            return [];
          }
          if (
            !accession &&
            !variant &&
            primaryMrna &&
            mrnaFeatures.length > 1
          ) {
            return [];
          }
          return intervals;
        },
      );
      const lines =
        annotatedIntervals.length === 0 || biologicalCdsCount === 0
          ? []
          : buildGeneRelativeCdsLines(geneLength, annotatedIntervals, label);

      if (biologicalCdsCount > 0 && lines.length === 0) {
        warnings.push(
          'CDS features could not be matched to mRNA exon intervals.',
        );
      }

      if (genomic.features.length === 0) {
        warnings.push(
          'No matching genomic mRNA or CDS features were available for this gene.',
        );
      } else if (biologicalCdsCount === 0) {
        warnings.push('No genomic CDS features were available for this gene.');
      }
      return success(
        {
          geneId: geneResult.data.id,
          ...(geneResult.data.symbol
            ? { geneSymbol: geneResult.data.symbol }
            : {}),
          ...(organism ? { organism } : {}),
          ...(taxonomicClass ? { taxonomicClass } : {}),
          ...(taxonomicOrder ? { taxonomicOrder } : {}),
          records,
          bed: records.map((record) => record.bed).join('\n'),
          lines,
          text: lines.join('\n'),
        },
        {
          provider: 'ncbi',
          requestId,
          ...(warnings.length > 0 ? { warnings } : {}),
        },
      );
    } catch (error) {
      return database.toFailure(error, requestId);
    }
  }

