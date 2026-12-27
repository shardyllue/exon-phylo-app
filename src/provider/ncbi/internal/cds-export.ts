import type {
  ApiResult,
  GeneCdsBed,
  GeneLocation,
} from '../../../types/index.js';
import { failure, success } from '../../../core/GeneDatabase/result.js';
import type { NcbiGeneDatabase } from '../index.js';
import { buildCdsRecords, buildGeneCdsLines } from './cds-records.js';
import type { GenomicFeatureSet } from './genomic-features.js';

export type LoadGenomicFeatures = (
  location: GeneLocation,
  geneSymbol?: string,
) => Promise<GenomicFeatureSet>;

export async function getGeneCdsBed(
  database: NcbiGeneDatabase,
  geneId: string,
  requestedGeneName?: string,
  requestedGeneNumber = 1,
  loadGenomicFeatures?: LoadGenomicFeatures,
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

    const genomic = await (loadGenomicFeatures?.(
      location,
      geneResult.data.symbol,
    ) ??
      database.getGenomicFeatures(
        location.accession,
        location.start,
        location.stop,
        geneId,
        geneResult.data.symbol,
      ));
    const warnings: string[] = [];
    const taxonomy = await getTaxonomy(
      database,
      geneResult.data.organism?.taxId,
      requestId,
      warnings,
    );
    const organism =
      geneResult.data.organism?.scientificName ?? genomic.organism;
    const records = buildCdsRecords({
      features: genomic.features,
      location,
      geneId: geneResult.data.id,
      geneSymbol: geneResult.data.symbol,
      organism,
      ...taxonomy,
    });
    const lines = buildGeneCdsLines({
      features: genomic.features,
      mrnaFeatures: records.mrnaFeatures,
      location,
      geneId: geneResult.data.id,
      geneName: requestedGeneName,
      geneSymbol: geneResult.data.symbol,
      geneDescription: geneResult.data.description,
      geneNumber: requestedGeneNumber,
      biologicalCdsCount: records.biologicalCdsCount,
      organism,
      ...taxonomy,
    });

    addFeatureWarnings(
      genomic.features.length,
      records.biologicalCdsCount,
      lines,
      warnings,
    );
    return success(
      {
        geneId: geneResult.data.id,
        ...(geneResult.data.symbol
          ? { geneSymbol: geneResult.data.symbol }
          : {}),
        ...(organism ? { organism } : {}),
        ...(taxonomy.taxonomicClass
          ? { taxonomicClass: taxonomy.taxonomicClass }
          : {}),
        ...(taxonomy.taxonomicOrder
          ? { taxonomicOrder: taxonomy.taxonomicOrder }
          : {}),
        records: records.records,
        bed: records.records.map((record) => record.bed).join('\n'),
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

async function getTaxonomy(
  database: NcbiGeneDatabase,
  taxId: number | undefined,
  requestId: string,
  warnings: string[],
): Promise<{ taxonomicClass?: string; taxonomicOrder?: string }> {
  if (taxId === undefined) {
    warnings.push(
      'Gene record has no organism TaxID; class and order are unavailable.',
    );
    return {};
  }
  try {
    const taxonomy = await database.getTaxonomy(taxId);
    if (!taxonomy.taxonomicClass)
      warnings.push('NCBI taxonomy has no class rank.');
    if (!taxonomy.taxonomicOrder)
      warnings.push('NCBI taxonomy has no order rank.');
    return taxonomy;
  } catch (error) {
    const taxonomyFailure = database.toFailure(error, requestId);
    if (!taxonomyFailure.ok) {
      warnings.push(
        `NCBI taxonomy lookup failed (${taxonomyFailure.error.code}): ${taxonomyFailure.error.message}`,
      );
    }
    return {};
  }
}

function addFeatureWarnings(
  featureCount: number,
  cdsCount: number,
  lines: string[],
  warnings: string[],
): void {
  if (cdsCount > 0 && lines.length === 0) {
    warnings.push('CDS features could not be matched to mRNA exon intervals.');
  }
  if (featureCount === 0) {
    warnings.push(
      'No matching genomic mRNA or CDS features were available for this gene.',
    );
  } else if (cdsCount === 0) {
    warnings.push('No genomic CDS features were available for this gene.');
  }
}
