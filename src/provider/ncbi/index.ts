import axios, { type AxiosInstance, type AxiosRequestConfig } from 'axios';
import { z } from 'zod';
import { DEFAULT_NCBI_CONFIG } from '../../config.js';
import type {
  GeneInfo,
  GeneCdsBed,
  GeneLocation,
  GeneSearchHit,
  GeneSearchInput,
  GeneTranscript,
  SequenceRecord,
} from '../../types/index.js';
import { GeneDatabase } from '../../core/GeneDatabase/index.js';
import {
  failure,
  success,
  type ApiResult,
  type ErrorCode,
} from '../../core/GeneDatabase/result.js';
import { defaultNcbiRateLimiter, RequestRateLimiter } from './rate-limiter.js';
import type { NcbiGeneDatabaseOptions } from './types/options.js';
import { isNcbiFailure } from './internal/error-mapping.js';
import {
  getGeneCdsBed,
  type LoadGenomicFeatures,
} from './internal/cds-export.js';
import {
  esearchSchema,
  geneSummaryRecordSchema,
  geneSummarySchema,
  linkSchema,
} from './types/schemas.js';
import { parseFasta, parseProteinFasta } from './internal/fasta.js';
import { parseGenBankRecord } from './internal/genbank-record.js';
import { parseGenomicFeatures } from './internal/genomic-features.js';
import { parseGeneXmlLocation } from './internal/gene-location.js';
import { parseTaxonomy } from './internal/taxonomy.js';
import { buildTaxonomicGeneLabel } from './internal/cds-format.js';
import { BatchCache } from './internal/batch-cache.js';
import { reverseComplement } from './internal/sequence-parsing.js';

export interface GeneBedAndFastaResult {
  bed: ApiResult<GeneCdsBed>;
  fasta: ApiResult<SequenceRecord>;
}

export interface GeneExportRequest {
  geneId: string;
  geneName?: string;
  geneNumber?: number;
}

const GENE_SUMMARY_CACHE_TTL_MS = 5 * 60 * 1_000;
const TAXONOMY_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;
const CACHE_MAX_ENTRIES = 500;
const SUMMARY_BATCH_SIZE = 50;
const EXPORT_CONCURRENCY = 3;

export { NcbiExon } from './ncbi-exon.js';
export { RequestRateLimiter, defaultNcbiRateLimiter } from './rate-limiter.js';
export type { NcbiGeneDatabaseOptions } from './types/options.js';

interface NcbiFailure extends Error {
  code: ErrorCode;
  status?: number;
  retryAfterMs?: number;
}

/** NCBI implementation of the provider-neutral gene database port. */
export class NcbiGeneDatabase extends GeneDatabase {
  private readonly client: AxiosInstance;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly tool: string;
  private readonly email?: string;
  private readonly apiKey?: string;
  private readonly defaultSearchLimit: number;
  private readonly maxSearchLimit: number;
  private readonly limiter: RequestRateLimiter;
  private readonly maxRetries: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly now: () => number;
  private readonly geneSummaryCache = new BatchCache<
    string,
    z.infer<typeof geneSummaryRecordSchema>
  >(GENE_SUMMARY_CACHE_TTL_MS, CACHE_MAX_ENTRIES);
  private readonly taxonomyCache = new BatchCache<
    number,
    ReturnType<typeof parseTaxonomy>
  >(TAXONOMY_CACHE_TTL_MS, CACHE_MAX_ENTRIES);
  private readonly geneLocationCache = new BatchCache<string, GeneLocation>(
    60 * 60 * 1_000,
    CACHE_MAX_ENTRIES,
  );
  private readonly searchCache = new BatchCache<
    string,
    z.infer<typeof esearchSchema>['esearchresult']
  >(60_000, CACHE_MAX_ENTRIES);
  private requestCounter = 0;

  constructor(options: NcbiGeneDatabaseOptions = {}) {
    super();
    const config = { ...DEFAULT_NCBI_CONFIG, ...options };
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.timeoutMs = config.timeoutMs;
    this.tool = config.tool;
    this.email = config.email;
    this.apiKey = config.apiKey;
    this.defaultSearchLimit = config.defaultSearchLimit;
    this.maxSearchLimit = config.maxSearchLimit;
    this.client = options.client ?? axios.create();
    this.maxRetries = options.maxRetries ?? 2;
    if (!Number.isInteger(this.maxRetries) || this.maxRetries < 0) {
      throw new RangeError('maxRetries must be a non-negative integer');
    }
    this.sleep = (milliseconds) =>
      config.scheduler?.sleep(milliseconds) ??
      new Promise((resolve) => setTimeout(resolve, milliseconds));
    this.now = config.now ?? Date.now;
    this.limiter =
      options.rateLimiter ??
      (config.requestsPerSecond === DEFAULT_NCBI_CONFIG.requestsPerSecond &&
      !config.scheduler &&
      !config.now
        ? defaultNcbiRateLimiter
        : new RequestRateLimiter(config.requestsPerSecond, {
            scheduler: config.scheduler,
            now: config.now,
          }));
  }

  async searchGenes(
    input: GeneSearchInput,
  ): Promise<ApiResult<GeneSearchHit[]>> {
    const requestId = this.nextRequestId();
    const invalid = this.validateSearchInput(input, requestId);
    if (invalid) return invalid;
    const limit = input.limit ?? this.defaultSearchLimit;
    const offset = input.offset ?? 0;

    try {
      // Gene Name is too narrow for NCBI records whose symbol is LOC* but whose
      // description/designation contains the requested family name (e.g. YjmC).
      const query = `("${escapeTerm(input.organism)}"[Organism]) AND ("${escapeTerm(input.gene)}"[All Fields])`;
      const key = JSON.stringify([query, limit, offset]);
      const searches = await this.searchCache.getMany([key], async () => {
        const payload = await this.getJson('esearch.fcgi', {
          db: 'gene',
          term: query,
          retmode: 'json',
          retmax: limit,
          retstart: offset,
        });
        const parsed = esearchSchema.safeParse(payload);
        if (!parsed.success) throw this.invalidPayload('ESearch', parsed.error);
        return new Map([[key, parsed.data.esearchresult]]);
      });
      const { count, idlist: ids } = searches.get(key)!;
      let hits: GeneSearchHit[] = ids.map((id) => ({ id }));
      let retiredCount = 0;

      if (ids.length > 0) {
        const summary = await this.fetchGeneSummaries(ids);
        hits = ids.flatMap((id) => {
          const record = summary.get(id);
          // ESearch can include replaced Gene IDs. Do not report stale
          // duplicates when ESummary identifies the replacement.
          if (record?.status === '1' || record?.status === '2') {
            retiredCount += 1;
            return [];
          }
          return [
            {
              id,
              ...(record?.name ? { symbol: record.name } : {}),
              ...(record?.description
                ? { description: record.description }
                : {}),
              ...(record?.organism?.scientificname
                ? { organism: record.organism.scientificname }
                : {}),
            },
          ];
        });
      }

      return success(hits, {
        provider: 'ncbi',
        requestId,
        ...(retiredCount > 0
          ? {
              warnings: [
                `Excluded ${retiredCount} replaced or discontinued Gene record(s).`,
              ],
            }
          : {}),
        pagination: {
          offset,
          limit,
          total: count,
          hasMore: offset + ids.length < count,
        },
      });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
  }

  async getGeneInfo(geneId: string): Promise<ApiResult<GeneInfo>> {
    const requestId = this.nextRequestId();
    if (!geneId.trim()) {
      return failure(
        'INVALID_INPUT',
        'geneId must be a non-empty identifier.',
        'ncbi',
        requestId,
      );
    }
    try {
      const records = await this.fetchGeneSummaries([geneId]);
      const record = records.get(geneId);
      if (!record)
        return failure(
          'NOT_FOUND',
          `No NCBI Gene record was found for '${geneId}'.`,
          'ncbi',
          requestId,
        );
      const genomicLocations: GeneLocation[] = (record.genomicinfo ?? []).map(
        (location) => ({
          ...(location.chrloc ? { chromosome: location.chrloc } : {}),
          accession: location.chraccver,
          start: Math.min(location.chrstart, location.chrstop) + 1,
          stop: Math.max(location.chrstart, location.chrstop) + 1,
          strand: location.chrstart <= location.chrstop ? 'forward' : 'reverse',
          ...(location.exoncount !== undefined
            ? { exonCount: location.exoncount }
            : {}),
        }),
      );
      const info: GeneInfo = {
        id: record.uid ?? geneId,
        ...(record.name ? { symbol: record.name } : {}),
        ...(record.nomenclaturename ? { name: record.nomenclaturename } : {}),
        ...(record.description ? { description: record.description } : {}),
        ...(record.summary ? { summary: record.summary } : {}),
        ...(record.organism
          ? {
              organism: {
                ...(record.organism.scientificname
                  ? { scientificName: record.organism.scientificname }
                  : {}),
                ...(record.organism.commonname
                  ? { commonName: record.organism.commonname }
                  : {}),
                ...(record.organism.taxid !== undefined
                  ? { taxId: record.organism.taxid }
                  : {}),
              },
            }
          : {}),
        ...(record.otheraliases
          ? { aliases: record.otheraliases.split(/[,;]\s*/).filter(Boolean) }
          : {}),
        ...(record.chromosome ? { chromosome: record.chromosome } : {}),
        ...(record.maplocation ? { mapLocation: record.maplocation } : {}),
        genomicLocations,
        ...(record.mim || record.nomenclaturestatus
          ? {
              providerMetadata: {
                ...(record.mim
                  ? {
                      mimIds: (Array.isArray(record.mim)
                        ? record.mim
                        : [record.mim]
                      ).map(String),
                    }
                  : {}),
                ...(record.nomenclaturestatus
                  ? { nomenclatureStatus: record.nomenclaturestatus }
                  : {}),
              },
            }
          : {}),
      };
      return success(info, { provider: 'ncbi', requestId });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
  }

  getGeneFasta(
    geneId: string,
    subscribe?: boolean,
  ): Promise<ApiResult<SequenceRecord>>;
  getGeneFasta(
    geneIds: string[],
    subscribe?: boolean,
  ): Promise<ApiResult<SequenceRecord[]>>;
  async getGeneFasta(
    geneId: string | string[],
    subscribe = false,
  ): Promise<ApiResult<SequenceRecord | SequenceRecord[]>> {
    if (Array.isArray(geneId)) {
      await this.fetchGeneSummaries(geneId.filter((id) => id.trim())).catch(
        () => undefined,
      );
      const results = await mapWithConcurrency(
        geneId,
        EXPORT_CONCURRENCY,
        (id, index) => this.fetchGeneFasta(id, subscribe, index + 1),
      );
      const failed = results.find((result) => !result.ok);
      if (failed && !failed.ok) return failed;
      const successful = results.filter((result) => result.ok);
      const sequences = successful.map((result) => result.data);
      const warnings = successful.flatMap(
        (result) => result.metadata.warnings ?? [],
      );
      const requestId = successful[0]?.metadata.requestId;
      return success(sequences, {
        provider: 'ncbi',
        requestId: requestId ?? this.nextRequestId(),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    }
    return this.fetchGeneFasta(geneId, subscribe, 1);
  }

  private async fetchGeneFasta(
    geneId: string,
    subscribe: boolean,
    geneNumber: number,
    loadGenomicFeatures?: LoadGenomicFeatures,
  ): Promise<ApiResult<SequenceRecord>> {
    const requestId = this.nextRequestId();
    if (!geneId.trim()) {
      return failure(
        'INVALID_INPUT',
        'geneId must be a non-empty identifier.',
        'ncbi',
        requestId,
      );
    }
    try {
      const records = await this.fetchGeneSummaries([geneId]);
      const record = records.get(geneId);
      if (!record)
        return failure(
          'NOT_FOUND',
          `No NCBI Gene record was found for '${geneId}'.`,
          'ncbi',
          requestId,
        );
      const summaryLocation = record.genomicinfo?.[0];
      // ESummary endpoints are zero-based; EFetch takes one-based coordinates.
      const location = summaryLocation
        ? {
            accession: summaryLocation.chraccver,
            start:
              Math.min(summaryLocation.chrstart, summaryLocation.chrstop) + 1,
            stop:
              Math.max(summaryLocation.chrstart, summaryLocation.chrstop) + 1,
            strand:
              summaryLocation.chrstart > summaryLocation.chrstop
                ? ('reverse' as const)
                : ('forward' as const),
          }
        : await this.resolveGeneXmlLocation(geneId);
      if (!location) {
        return failure(
          'NOT_FOUND',
          `NCBI Gene '${geneId}' has no genomic sequence location.`,
          'ncbi',
          requestId,
        );
      }
      const { accession, start, stop } = location;
      const strand = location.strand === 'reverse' ? 2 : 1;
      const genomic = loadGenomicFeatures
        ? await loadGenomicFeatures(location, record.name).catch(
            () => undefined,
          )
        : undefined;
      const bases = genomic?.sequence?.replace(/\s+/g, '').toUpperCase();
      const sharedSequence =
        genomic?.accession === accession && bases?.length === stop - start + 1
          ? strand === 2
            ? reverseComplement(bases)
            : bases
          : undefined;
      const raw = sharedSequence
        ? `>${accession} ${genomic?.definition ?? ''}\n${sharedSequence}`
        : await this.getText('efetch.fcgi', {
            db: 'nuccore',
            id: accession,
            seq_start: start,
            seq_stop: stop,
            strand,
            rettype: 'fasta',
            retmode: 'text',
          });
      const fasta = parseFasta(raw, 'gene genomic sequence', (source, cause) =>
        this.invalidPayload(source, cause),
      );
      const sequence: SequenceRecord = {
        ...fasta,
        moleculeType: 'genomic DNA',
        length: fasta.sequence.length,
      };
      const warnings =
        (record.genomicinfo?.length ?? 0) > 1
          ? [
              'NCBI returned multiple assembly locations; the first ESummary genomic location was used.',
            ]
          : [];
      if (subscribe) {
        let taxonomy: { taxonomicClass?: string; taxonomicOrder?: string } = {};
        if (record.organism?.taxid !== undefined) {
          try {
            taxonomy = await this.getTaxonomy(record.organism.taxid);
          } catch (error) {
            const taxonomyFailure = this.toFailure(error, requestId);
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
        if (!taxonomy.taxonomicClass)
          warnings.push('NCBI taxonomy has no class rank.');
        if (!taxonomy.taxonomicOrder)
          warnings.push('NCBI taxonomy has no order rank.');
        const label = buildTaxonomicGeneLabel({
          taxonomicClass: taxonomy.taxonomicClass,
          taxonomicOrder: taxonomy.taxonomicOrder,
          organism: record.organism?.scientificname,
          geneDescription: record.description,
          geneSymbol: record.name,
          geneId: record.uid ?? geneId,
          geneNumber,
        });
        sequence.title = label;
        sequence.fasta = `>${label}\n${sequence.sequence}`;
      }
      return success(sequence, {
        provider: 'ncbi',
        requestId,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
  }

  getGeneProteinFasta(
    geneId: string,
    subscribe?: boolean,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>>;
  getGeneProteinFasta(
    geneIds: string[],
    subscribe?: boolean,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>>;
  async getGeneProteinFasta(
    geneId: string | string[],
    subscribe = false,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>> {
    if (Array.isArray(geneId)) {
      await this.fetchGeneSummaries(geneId.filter((id) => id.trim())).catch(
        () => undefined,
      );
      const results = await mapWithConcurrency(
        geneId,
        EXPORT_CONCURRENCY,
        (id, index) =>
          this.fetchGeneProteinFasta(id, subscribe, index + 1, geneName),
      );
      const failed = results.find((result) => !result.ok);
      if (failed && !failed.ok) return failed;
      const successful = results.filter((result) => result.ok);
      const sequences = successful.flatMap((result) => result.data);
      const warnings = successful.flatMap(
        (result) => result.metadata.warnings ?? [],
      );
      return success(sequences, {
        provider: 'ncbi',
        requestId: successful[0]?.metadata.requestId ?? this.nextRequestId(),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    }
    return this.fetchGeneProteinFasta(geneId, subscribe, 1, geneName);
  }

  private async fetchGeneProteinFasta(
    geneId: string,
    subscribe: boolean,
    geneNumber: number,
    geneName?: string,
  ): Promise<ApiResult<SequenceRecord[]>> {
    const requestId = this.nextRequestId();
    if (!geneId.trim()) {
      return failure(
        'INVALID_INPUT',
        'geneId must be a non-empty identifier.',
        'ncbi',
        requestId,
      );
    }
    try {
      const summaries = await this.fetchGeneSummaries([geneId]);
      const gene = summaries.get(geneId);
      if (!gene) {
        return failure(
          'NOT_FOUND',
          `No NCBI Gene record was found for '${geneId}'.`,
          'ncbi',
          requestId,
        );
      }
      const payload = await this.getJson('elink.fcgi', {
        dbfrom: 'gene',
        db: 'protein',
        id: geneId,
        linkname: 'gene_protein',
        retmode: 'json',
      });
      const parsedLinks = linkSchema.safeParse(payload);
      if (!parsedLinks.success)
        throw this.invalidPayload('ELink protein', parsedLinks.error);
      const proteinIds = [
        ...new Set(
          parsedLinks.data.linksets.flatMap(
            (set) =>
              set.linksetdbs
                ?.filter(
                  (link) => !link.linkname || link.linkname === 'gene_protein',
                )
                .flatMap((link) => link.links) ?? [],
          ),
        ),
      ];
      if (proteinIds.length === 0) {
        return success([], {
          provider: 'ncbi',
          requestId,
          warnings: ['NCBI returned no linked protein records for this gene.'],
        });
      }

      const proteinId = proteinIds[0]!;
      let sequence: SequenceRecord;
      try {
        const raw = await this.getText('efetch.fcgi', {
          db: 'protein',
          id: proteinId,
          rettype: 'fasta',
          retmode: 'text',
        });
        const fasta = parseProteinFasta(
          raw,
          `protein FASTA ${proteinId}`,
          (source, cause) => this.invalidPayload(source, cause),
        );
        sequence = {
          ...fasta,
          moleculeType: 'protein',
          length: fasta.sequence.length,
        };
      } catch (error) {
        return this.toFailure(error, requestId);
      }
      const sequences = [sequence];
      const warnings: string[] = [];
      if (subscribe) {
        let taxonomy: { taxonomicClass?: string; taxonomicOrder?: string } = {};
        if (gene.organism?.taxid !== undefined) {
          try {
            taxonomy = await this.getTaxonomy(gene.organism.taxid);
          } catch (error) {
            const taxonomyFailure = this.toFailure(error, requestId);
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
        if (!taxonomy.taxonomicClass)
          warnings.push('NCBI taxonomy has no class rank.');
        if (!taxonomy.taxonomicOrder)
          warnings.push('NCBI taxonomy has no order rank.');
        const geneLabel = buildTaxonomicGeneLabel({
          taxonomicClass: taxonomy.taxonomicClass,
          taxonomicOrder: taxonomy.taxonomicOrder,
          organism: gene.organism?.scientificname,
          geneName,
          geneDescription: gene.description,
          geneSymbol: gene.name,
          geneId: gene.uid ?? geneId,
          geneNumber,
        });
        sequences[0] = {
          ...sequence,
          title: geneLabel,
          fasta: `>${geneLabel}\n${sequence.sequence}`,
        };
      }
      return success(sequences, {
        provider: 'ncbi',
        requestId,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
  }

  async getGeneBedAndFasta({
    geneId,
    geneName,
    geneNumber = 1,
  }: GeneExportRequest): Promise<GeneBedAndFastaResult> {
    const intervals = new Map<string, ReturnType<LoadGenomicFeatures>>();
    const loadGenomicFeatures: LoadGenomicFeatures = (location, symbol) => {
      const key = JSON.stringify([
        location.accession,
        location.start,
        location.stop,
        symbol,
      ]);
      const pending = intervals.get(key);
      if (pending) return pending;
      const request = this.getGenomicFeatures(
        location.accession,
        location.start,
        location.stop,
        geneId,
        symbol,
      );
      intervals.set(key, request);
      return request;
    };
    // Do not add an annotated fetch if the BED branch rejects its input.
    const sharedLoader =
      Number.isInteger(geneNumber) && geneNumber > 0
        ? loadGenomicFeatures
        : undefined;
    const fastaGeneNumber = sharedLoader ? geneNumber : 1;
    const [bed, fasta] = await Promise.all([
      getGeneCdsBed(this, geneId, geneName, geneNumber, sharedLoader),
      this.fetchGeneFasta(geneId, true, fastaGeneNumber, sharedLoader),
    ]);
    return { bed, fasta };
  }

  async getGenesBedAndFasta(
    requests: readonly GeneExportRequest[],
  ): Promise<GeneBedAndFastaResult[]> {
    const results: GeneBedAndFastaResult[] = [];
    for (let start = 0; start < requests.length; start += SUMMARY_BATCH_SIZE) {
      const batch = requests.slice(start, start + SUMMARY_BATCH_SIZE);
      // If a batch fails, individual requests can still return partial results.
      await this.fetchGeneSummaries(
        batch.map(({ geneId }) => geneId).filter((id) => id.trim()),
      ).catch(() => undefined);
      let nextIndex = 0;
      await Promise.all(
        Array.from(
          { length: Math.min(batch.length, EXPORT_CONCURRENCY) },
          async () => {
            while (nextIndex < batch.length) {
              const index = nextIndex++;
              results[start + index] = await this.getGeneBedAndFasta(
                batch[index]!,
              );
            }
          },
        ),
      );
    }
    return results;
  }

  async getGeneTranscripts(
    geneId: string,
  ): Promise<ApiResult<GeneTranscript[]>> {
    const requestId = this.nextRequestId();
    if (!geneId.trim()) {
      return failure(
        'INVALID_INPUT',
        'geneId must be a non-empty identifier.',
        'ncbi',
        requestId,
      );
    }
    try {
      const payload = await this.getJson('elink.fcgi', {
        dbfrom: 'gene',
        db: 'nuccore',
        id: geneId,
        linkname: 'gene_nuccore_refseqrna',
        retmode: 'json',
      });
      const parsedLinks = linkSchema.safeParse(payload);
      if (!parsedLinks.success)
        throw this.invalidPayload('ELink', parsedLinks.error);
      const uids = [
        ...new Set(
          parsedLinks.data.linksets.flatMap(
            (set) =>
              set.linksetdbs
                ?.filter(
                  (link) =>
                    !link.linkname ||
                    link.linkname === 'gene_nuccore_refseqrna',
                )
                .flatMap((link) => link.links) ?? [],
          ),
        ),
      ];
      if (uids.length === 0) {
        return success([], {
          provider: 'ncbi',
          requestId,
          warnings: [
            'NCBI returned no linked RefSeq RNA records for this gene.',
          ],
        });
      }

      const settled = await Promise.all(
        uids.map(
          async (
            uid,
          ): Promise<
            | { ok: true; uid: string; value: GeneTranscript }
            | { ok: false; uid: string; error: unknown }
          > => {
            try {
              const xml = await this.getText('efetch.fcgi', {
                db: 'nuccore',
                id: uid,
                rettype: 'gb',
                retmode: 'xml',
              });
              return {
                ok: true,
                uid,
                value: parseGenBankRecord(xml, (source, cause) =>
                  this.invalidPayload(source, cause),
                ),
              };
            } catch (error) {
              return { ok: false, uid, error };
            }
          },
        ),
      );
      const transcripts = settled.flatMap((result) =>
        result.ok ? [result.value] : [],
      );
      const failures = settled.filter((result) => !result.ok);
      if (transcripts.length === 0 && failures.length > 0) {
        const first = failures[0]!.error;
        return this.toFailure(
          first,
          requestId,
          'All linked transcript records failed to retrieve.',
        );
      }
      const warnings: string[] = [];
      if (failures.length > 0) {
        warnings.push(
          `${failures.length} of ${uids.length} linked transcript records could not be retrieved.`,
        );
      }
      if (transcripts.some((transcript) => !transcript.cds)) {
        warnings.push(
          'One or more transcript records have no CDS feature; CDS is omitted for those records.',
        );
      }
      return success(transcripts, {
        provider: 'ncbi',
        requestId,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
  }

  /**
   * Returns genomic CDS annotations in BED12 and readable exon lines. CDS and
   * mRNA features are paired by accession or variant; readable coordinates are
   * mapped through the spliced mRNA exon intervals.
   */
  getGeneCdsBed(
    geneId: string,
    requestedGeneName?: string,
    requestedGeneNumber?: number,
  ): Promise<ApiResult<GeneCdsBed>>;
  getGeneCdsBed(
    geneIds: string[],
    requestedGeneName?: string,
  ): Promise<ApiResult<GeneCdsBed[]>>;
  async getGeneCdsBed(
    geneId: string | string[],
    requestedGeneName?: string,
    requestedGeneNumber = 1,
  ): Promise<ApiResult<GeneCdsBed | GeneCdsBed[]>> {
    if (Array.isArray(geneId)) {
      await this.fetchGeneSummaries(geneId.filter((id) => id.trim())).catch(
        () => undefined,
      );
      const batchResults = await mapWithConcurrency(
        geneId,
        EXPORT_CONCURRENCY,
        (id, index) => getGeneCdsBed(this, id, requestedGeneName, index + 1),
      );
      const failed = batchResults.find((result) => !result.ok);
      if (failed && !failed.ok) return failed;
      const successful = batchResults.filter((result) => result.ok);
      const results = successful.map((result) => result.data);
      const warnings = successful.flatMap(
        (result) => result.metadata.warnings ?? [],
      );
      const requestId = successful[0]?.metadata.requestId;

      return success(results, {
        provider: 'ncbi',
        requestId: requestId ?? this.nextRequestId(),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    }
    return getGeneCdsBed(this, geneId, requestedGeneName, requestedGeneNumber);
  }

  async getGenomicFeatures(
    accession: string,
    start: number,
    stop: number,
    geneId: string,
    geneSymbol?: string,
  ) {
    const xml = await this.getText('efetch.fcgi', {
      db: 'nuccore',
      id: accession,
      seq_start: start,
      seq_stop: stop,
      strand: 1,
      rettype: 'gb',
      retmode: 'xml',
    });
    return parseGenomicFeatures(
      xml,
      accession,
      geneId,
      geneSymbol,
      (source, cause) => this.invalidPayload(source, cause),
    );
  }

  /**
   * ESummary omits genomicinfo for some genes (notably prokaryotic genes).
   * The Entrez Gene XML record can still contain the genomic location, so use
   * it as a fallback before failing sequence or BED export with NOT_FOUND.
   */
  async resolveGeneXmlLocation(
    geneId: string,
  ): Promise<GeneLocation | undefined> {
    const result = await this.geneLocationCache.getMany([geneId], async () => {
      const xml = await this.getText('efetch.fcgi', {
        db: 'gene',
        id: geneId,
        retmode: 'xml',
      });
      const location = parseGeneXmlLocation(xml, (source, cause) =>
        this.invalidPayload(source, cause),
      );
      return location ? new Map([[geneId, location]]) : new Map();
    });
    return result.get(geneId);
  }

  async getTaxonomy(taxId: number): Promise<ReturnType<typeof parseTaxonomy>> {
    const result = await this.taxonomyCache.getMany([taxId], async () => {
      const xml = await this.getText('efetch.fcgi', {
        db: 'taxonomy',
        id: taxId,
        retmode: 'xml',
      });
      return new Map([
        [
          taxId,
          parseTaxonomy(xml, (source, cause) =>
            this.invalidPayload(source, cause),
          ),
        ],
      ]);
    });
    return { ...result.get(taxId)! };
  }

  private async fetchGeneSummaries(ids: string[]) {
    return this.geneSummaryCache.getMany(ids, (missingIds) =>
      this.fetchGeneSummaryBatch(missingIds),
    );
  }

  private async fetchGeneSummaryBatch(ids: string[]) {
    const payload = await this.getJson('esummary.fcgi', {
      db: 'gene',
      id: ids.join(','),
      retmode: 'json',
    });
    const parsed = geneSummarySchema.safeParse(payload);
    if (!parsed.success)
      throw this.invalidPayload('ESummary gene', parsed.error);
    const results = parsed.data.result;
    const uids = z
      .array(z.union([z.string(), z.number()]))
      .safeParse(results.uids);
    if (!uids.success) throw this.invalidPayload('ESummary gene', uids.error);
    const output = new Map<string, z.infer<typeof geneSummaryRecordSchema>>();
    for (const idValue of uids.data) {
      const id = String(idValue);
      const recordResult = geneSummaryRecordSchema.safeParse(results[id]);
      if (!recordResult.success)
        throw this.invalidPayload(
          `ESummary gene record ${id}`,
          recordResult.error,
        );
      output.set(id, recordResult.data);
    }
    return output;
  }

  private async getJson(path: string, params: Record<string, string | number>) {
    const response = await this.request<unknown>(path, params, {
      headers: { Accept: 'application/json' },
    });
    if (typeof response.data === 'string') {
      try {
        return JSON.parse(response.data) as unknown;
      } catch (error) {
        throw this.invalidPayload(path, error);
      }
    }
    return response.data;
  }

  private async getText(path: string, params: Record<string, string | number>) {
    const response = await this.request<string>(path, params, {
      responseType: 'text',
      transformResponse: [(data: string) => data],
      headers: { Accept: 'text/plain, application/xml' },
    });
    return typeof response.data === 'string'
      ? response.data
      : String(response.data);
  }

  private async request<T>(
    path: string,
    params: Record<string, string | number>,
    config: AxiosRequestConfig,
  ) {
    for (let attempt = 0; ; attempt += 1) {
      await this.limiter.acquire();
      try {
        return await this.client.get<T>(`${this.baseUrl}/${path}`, {
          ...config,
          params: this.withCommonParams(params),
          timeout: this.timeoutMs,
        });
      } catch (error) {
        if (!axios.isAxiosError(error) || axios.isCancel(error)) throw error;
        const status = error.response?.status;
        const transient =
          status === undefined
            ? [
                'ERR_NETWORK',
                'ECONNABORTED',
                'ETIMEDOUT',
                'ECONNRESET',
                'EPIPE',
                'EAI_AGAIN',
              ].includes(error.code ?? '')
            : [429, 500, 502, 503, 504].includes(status);
        if (!transient) throw error;
        const backoff =
          Math.min(8_000, 500 * 2 ** attempt) + Math.random() * 250;
        const retryAfter = this.retryAfterMs(
          error.response?.headers?.['retry-after'],
        );
        const retryAt =
          status === 429 && retryAfter !== undefined
            ? this.now() + retryAfter
            : undefined;
        const delay = retryAt ? Math.max(0, retryAt - this.now()) : backoff;
        if (status === 429 && retryAt !== undefined) {
          this.limiter.pauseUntil(retryAt);
        }
        // A long server-directed wait is returned to the caller as a typed failure.
        if (attempt >= this.maxRetries || delay > 30_000) throw error;
        if (status !== 429 || retryAt === undefined) await this.sleep(delay);
      }
    }
  }

  private retryAfterMs(header: unknown): number | undefined {
    if (header == null) return undefined;
    const value = String(header).trim();
    const milliseconds = /^\d+(\.\d+)?$/.test(value)
      ? Number(value) * 1_000
      : Math.max(0, Date.parse(value) - this.now());
    return Number.isFinite(milliseconds) ? milliseconds : undefined;
  }

  private withCommonParams(params: Record<string, string | number>) {
    return {
      ...params,
      tool: this.tool,
      ...(this.email ? { email: this.email } : {}),
      ...(this.apiKey ? { api_key: this.apiKey } : {}),
    };
  }

  private validateSearchInput(
    input: GeneSearchInput,
    requestId: string,
  ): ApiResult<never> | undefined {
    if (!input.organism.trim() || !input.gene.trim()) {
      return failure(
        'INVALID_INPUT',
        'organism and gene must be non-empty search terms.',
        'ncbi',
        requestId,
      );
    }
    if (
      input.offset !== undefined &&
      (!Number.isInteger(input.offset) || input.offset < 0)
    ) {
      return failure(
        'INVALID_INPUT',
        'offset must be a non-negative integer.',
        'ncbi',
        requestId,
      );
    }
    if (
      input.limit !== undefined &&
      (!Number.isInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > this.maxSearchLimit)
    ) {
      return failure(
        'INVALID_INPUT',
        `limit must be an integer between 1 and ${this.maxSearchLimit}.`,
        'ncbi',
        requestId,
      );
    }
    return undefined;
  }

  invalidPayload(source: string, cause: unknown): NcbiFailure {
    const detail =
      cause instanceof z.ZodError
        ? cause.issues
            .map(
              (issue) =>
                `${issue.path.join('.') || '(root)'}: ${issue.message}`,
            )
            .join('; ')
        : cause instanceof Error
          ? cause.message
          : 'schema validation failed';
    return Object.assign(
      new Error(`NCBI ${source} response was invalid: ${detail}`),
      {
        code: 'INVALID_UPSTREAM_PAYLOAD' as const,
      },
    );
  }

  toFailure(
    error: unknown,
    requestId: string,
    overrideMessage?: string,
  ): ApiResult<never> {
    if (isNcbiFailure(error)) {
      return failure(
        error.code,
        overrideMessage ?? error.message,
        'ncbi',
        requestId,
        {
          ...(error.status !== undefined ? { status: error.status } : {}),
          ...(error.retryAfterMs !== undefined
            ? { retryAfterMs: error.retryAfterMs }
            : {}),
        },
      );
    }
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      const retryAfterMs = this.retryAfterMs(
        error.response?.headers?.['retry-after'],
      );
      const code: ErrorCode =
        status === 429
          ? 'RATE_LIMITED'
          : error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
            ? 'TIMEOUT'
            : status
              ? 'HTTP_ERROR'
              : 'NETWORK_ERROR';
      const message =
        overrideMessage ??
        (status
          ? `NCBI request failed with HTTP ${status}.`
          : code === 'TIMEOUT'
            ? `NCBI request timed out after ${this.timeoutMs} ms.`
            : 'NCBI request failed due to a network error.');
      return failure(code, message, 'ncbi', requestId, {
        ...(status !== undefined ? { status } : {}),
        ...(Number.isFinite(retryAfterMs) ? { retryAfterMs } : {}),
      });
    }
    return failure(
      'INTERNAL_ERROR',
      overrideMessage ?? 'Unexpected NCBI adapter error.',
      'ncbi',
      requestId,
    );
  }

  nextRequestId() {
    this.requestCounter += 1;
    return `ncbi-${this.requestCounter}`;
  }
}

function escapeTerm(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').trim();
}

async function mapWithConcurrency<Input, Output>(
  inputs: Input[],
  concurrency: number,
  map: (input: Input, index: number) => Promise<Output>,
): Promise<Output[]> {
  const results = new Array<Output>(inputs.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(inputs.length, concurrency) }, async () => {
      while (nextIndex < inputs.length) {
        const index = nextIndex++;
        results[index] = await map(inputs[index]!, index);
      }
    }),
  );
  return results;
}
