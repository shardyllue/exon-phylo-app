import axios, { type AxiosInstance } from 'axios';
import { XMLParser } from 'fast-xml-parser';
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
import { GeneDatabase } from '../../core/ports.js';
import {
  failure,
  success,
  type ApiResult,
  type ErrorCode,
} from '../../core/result.js';
import { defaultNcbiRateLimiter, RequestRateLimiter } from './rate-limiter.js';
import type { NcbiGeneDatabaseOptions } from './types/options.js';
import { isNcbiFailure } from './internal/error-mapping.js';
import { getGeneCdsBed } from './internal/cds-export.js';
import { getFeatureQualifiers } from './internal/feature-helpers.js';
import {
  extractFeatureSequence,
  inferMoleculeType,
} from './internal/sequence-parsing.js';
import type { FastaRecord } from './types/fasta-record.js';
import {
  entrezGeneXmlSchema,
  esearchSchema,
  geneSummaryRecordSchema,
  geneSummarySchema,
  geneXmlTypeSchema,
  genBankRecordSchema,
  genBankFeatureSchema,
  genBankXmlSchema,
  linkSchema,
  ncbiTaxonomySchema,
} from './types/schemas.js';

export { NcbiExon } from './ncbi-exon.js';
export { RequestRateLimiter, defaultNcbiRateLimiter } from './rate-limiter.js';
export type { NcbiGeneDatabaseOptions } from './types/options.js';

interface NcbiFailure extends Error {
  code: ErrorCode;
  status?: number;
  retryAfterMs?: number;
}

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

const entrezGeneXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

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
      const payload = await this.getJson('esearch.fcgi', {
        db: 'gene',
        term: query,
        retmode: 'json',
        retmax: limit,
        retstart: offset,
      });
      const parsed = esearchSchema.safeParse(payload);
      if (!parsed.success) throw this.invalidPayload('ESearch', parsed.error);
      const count = parsed.data.esearchresult.count;
      const ids = parsed.data.esearchresult.idlist;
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

  async getGeneFasta(geneId: string): Promise<ApiResult<SequenceRecord>> {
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
      const location = record.genomicinfo?.[0];
      if (!location) {
        return failure(
          'NOT_FOUND',
          `NCBI Gene '${geneId}' has no genomic sequence location.`,
          'ncbi',
          requestId,
        );
      }
      // Gene ESummary endpoints are zero-based; EFetch seq_start/seq_stop are
      // one-based inclusive. Normalize reverse-strand endpoint order first.
      const start = Math.min(location.chrstart, location.chrstop) + 1;
      const stop = Math.max(location.chrstart, location.chrstop) + 1;
      const strand = location.chrstart > location.chrstop ? 2 : 1;
      const raw = await this.getText('efetch.fcgi', {
        db: 'nuccore',
        id: location.chraccver,
        seq_start: start,
        seq_stop: stop,
        strand,
        rettype: 'fasta',
        retmode: 'text',
      });
      const fasta = this.parseFasta(raw, 'gene genomic sequence');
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
          : undefined;
      return success(sequence, {
        provider: 'ncbi',
        requestId,
        ...(warnings ? { warnings } : {}),
      });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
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
              return { ok: true, uid, value: this.mapGenBankRecord(xml) };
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
    requestedGeneNumber = 1,
  ): Promise<ApiResult<GeneCdsBed>> {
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
    let parsedXml: unknown;
    try {
      parsedXml = xmlParser.parse(xml);
    } catch (error) {
      throw this.invalidPayload('EFetch genomic feature XML', error);
    }
    const root = genBankXmlSchema.safeParse(parsedXml);
    if (!root.success)
      throw this.invalidPayload('EFetch genomic feature XML', root.error);
    const records = Array.isArray(root.data.GBSet.GBSeq)
      ? root.data.GBSet.GBSeq
      : [root.data.GBSet.GBSeq];
    if (records.length !== 1) {
      throw this.invalidPayload(
        'EFetch genomic feature XML',
        new Error('Expected exactly one genomic record.'),
      );
    }
    const record = genBankRecordSchema.safeParse(records[0]);
    if (!record.success)
      throw this.invalidPayload('EFetch genomic feature record', record.error);
    const featuresValue = record.data['GBSeq_feature-table']?.GBFeature;
    const rawFeatures =
      featuresValue === undefined
        ? []
        : Array.isArray(featuresValue)
          ? featuresValue
          : [featuresValue];
    const features: Array<{
      feature: unknown;
      intervals: Array<{ start: number; end: number }>;
    }> = [];
    for (const rawFeature of rawFeatures) {
      const parsedFeature = genBankFeatureSchema.safeParse(rawFeature);
      if (!parsedFeature.success) continue;
      if (!['mRNA', 'CDS'].includes(parsedFeature.data.GBFeature_key)) continue;
      const intervalValue = parsedFeature.data.GBFeature_intervals?.GBInterval;
      const rawIntervals =
        intervalValue === undefined
          ? []
          : Array.isArray(intervalValue)
            ? intervalValue
            : [intervalValue];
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
      const xrefs = qualifiers.db_xref ?? [];
      const matchesGene = xrefs.some(
        (xref) =>
          xref === `GeneID:${geneId}` ||
          xref.startsWith(`GeneID:${geneId}.`) ||
          xref.startsWith(`GeneID:${geneId};`),
      );
      const matchesSymbol =
        qualifiers.gene !== undefined &&
        qualifiers.gene.some((symbol) => {
          const normalized = symbol.toLowerCase();
          return (
            normalized === geneId.toLowerCase() ||
            (geneSymbol !== undefined &&
              normalized === geneSymbol.toLowerCase())
          );
        });
      if (matchesGene || matchesSymbol) {
        features.push({ feature: rawFeature, intervals });
      }
    }
    return {
      features,
      organism: record.data.GBSeq_definition?.match(
        /^([A-Z][a-z]+ [a-z]+)/,
      )?.[1],
    };
  }

  /**
   * ESummary omits genomicinfo for some genes (notably prokaryotic genes).
   * The Entrez Gene XML record still contains the genomic location, so use it
   * as a fallback before failing BED export with NOT_FOUND.
   */
  async resolveGeneXmlLocation(
    geneId: string,
  ): Promise<GeneLocation | undefined> {
    const xml = await this.getText('efetch.fcgi', {
      db: 'gene',
      id: geneId,
      retmode: 'xml',
    });
    let parsedXml: unknown;
    try {
      parsedXml = entrezGeneXmlParser.parse(xml);
    } catch (error) {
      throw this.invalidPayload('EFetch Gene XML', error);
    }
    const parsed = entrezGeneXmlSchema.safeParse(parsedXml);
    if (!parsed.success)
      throw this.invalidPayload('EFetch Gene XML', parsed.error);
    const genes = parsed.data['Entrezgene-Set'].Entrezgene;
    const gene = Array.isArray(genes) ? genes[0] : genes;
    if (!gene) return undefined;
    const loci = gene.Entrezgene_locus;
    const commentaryBlocks = loci ? (Array.isArray(loci) ? loci : [loci]) : [];
    for (const block of commentaryBlocks) {
      const commentaries = block['Gene-commentary'];
      const list = Array.isArray(commentaries) ? commentaries : [commentaries];
      for (const commentary of list) {
        if (!commentary) continue;
        const type = geneXmlTypeValue(commentary['Gene-commentary_type']);
        if (type !== 'genomic') continue;
        const accessionBase = commentary['Gene-commentary_accession'];
        if (!accessionBase) continue;
        const version = commentary['Gene-commentary_version'];
        const accession = version
          ? `${accessionBase}.${version}`
          : accessionBase;
        const seqLoc = commentary['Gene-commentary_seqs']?.['Seq-loc'];
        const seqLocs = Array.isArray(seqLoc) ? seqLoc : seqLoc ? [seqLoc] : [];
        for (const loc of seqLocs) {
          const interval = loc['Seq-loc_int']?.['Seq-interval'];
          const intervals = Array.isArray(interval)
            ? interval
            : interval
              ? [interval]
              : [];
          const first = intervals[0];
          if (!first) continue;
          const start =
            Math.min(first['Seq-interval_from'], first['Seq-interval_to']) + 1;
          const stop =
            Math.max(first['Seq-interval_from'], first['Seq-interval_to']) + 1;
          const strandValue =
            first['Seq-interval_strand']?.['Na-strand']?.['@_value'];
          return {
            accession,
            start,
            stop,
            strand:
              strandValue === 'minus'
                ? 'reverse'
                : strandValue === 'plus'
                  ? 'forward'
                  : 'unknown',
          };
        }
      }
    }
    return undefined;
  }

  async getTaxonomy(taxId: number) {
    const xml = await this.getText('efetch.fcgi', {
      db: 'taxonomy',
      id: taxId,
      retmode: 'xml',
    });
    let parsedXml: unknown;
    try {
      parsedXml = xmlParser.parse(xml);
    } catch (error) {
      throw this.invalidPayload('EFetch taxonomy XML', error);
    }
    const parsed = ncbiTaxonomySchema.safeParse(parsedXml);
    if (!parsed.success)
      throw this.invalidPayload('EFetch taxonomy XML', parsed.error);
    const taxon = parsed.data.TaxaSet.Taxon;
    const nodes = taxon.LineageEx?.Taxon;
    const lineage =
      nodes === undefined ? [] : Array.isArray(nodes) ? nodes : [nodes];
    return {
      taxonomicClass: lineage.find((node) => node.Rank === 'class')
        ?.ScientificName,
      taxonomicOrder: lineage.find((node) => node.Rank === 'order')
        ?.ScientificName,
    };
  }

  private async fetchGeneSummaries(ids: string[]) {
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
    await this.limiter.acquire();
    const response = await this.client.get<unknown>(`${this.baseUrl}/${path}`, {
      params: this.withCommonParams(params),
      timeout: this.timeoutMs,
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
    await this.limiter.acquire();
    const response = await this.client.get<string>(`${this.baseUrl}/${path}`, {
      params: this.withCommonParams(params),
      timeout: this.timeoutMs,
      responseType: 'text',
      transformResponse: [(data: string) => data],
      headers: { Accept: 'text/plain, application/xml' },
    });
    return typeof response.data === 'string'
      ? response.data
      : String(response.data);
  }

  private withCommonParams(params: Record<string, string | number>) {
    return {
      ...params,
      tool: this.tool,
      ...(this.email ? { email: this.email } : {}),
      ...(this.apiKey ? { api_key: this.apiKey } : {}),
    };
  }

  private parseFasta(raw: string, source: string): FastaRecord {
    const normalized = raw.trim();
    const match = /^>([^\r\n]+)\r?\n([\s\S]+)$/.exec(normalized);
    if (!match)
      throw this.invalidPayload(
        source,
        new Error('Expected a FASTA header followed by sequence data.'),
      );
    const title = match[1]!.trim();
    const sequence = match[2]!.replace(/\s+/g, '').toUpperCase();
    if (!sequence || !/^[ACGTURYSWKMBDHVN*.-]+$/.test(sequence)) {
      throw this.invalidPayload(
        source,
        new Error('FASTA sequence is empty or contains invalid symbols.'),
      );
    }
    const accessionToken = title
      .split(/\s+/, 1)[0]!
      .replace(/^[^|]*\|([^|]+)\|$/, '$1');
    const accession =
      /^([^:]+):c?\d+-\d+$/.exec(accessionToken)?.[1] ?? accessionToken;
    const fasta = `>${title}\n${sequence}`;
    return {
      accession,
      ...(title.length > accession.length ? { title } : {}),
      sequence,
      fasta,
    };
  }

  private mapGenBankRecord(xml: string): GeneTranscript {
    let parsedXml: unknown;
    try {
      parsedXml = xmlParser.parse(xml);
    } catch (error) {
      throw this.invalidPayload('EFetch GenBank XML', error);
    }
    const root = genBankXmlSchema.safeParse(parsedXml);
    if (!root.success)
      throw this.invalidPayload('EFetch GenBank XML', root.error);
    const entries = Array.isArray(root.data.GBSet.GBSeq)
      ? root.data.GBSet.GBSeq
      : [root.data.GBSet.GBSeq];
    if (entries.length !== 1) {
      throw this.invalidPayload(
        'EFetch GenBank XML',
        new Error(`Expected one GBSeq record, received ${entries.length}.`),
      );
    }
    const recordResult = genBankRecordSchema.safeParse(entries[0]);
    if (!recordResult.success)
      throw this.invalidPayload('EFetch GenBank record', recordResult.error);
    const record = recordResult.data;
    const accession =
      record['GBSeq_accession-version'] ??
      record['GBSeq_primary-accession'] ??
      record.GBSeq_locus;
    const sequence = record.GBSeq_sequence?.replace(/\s+/g, '').toUpperCase();
    if (!accession || !sequence) {
      throw this.invalidPayload(
        'EFetch GenBank record',
        new Error(
          'The record is missing its accession or nucleotide sequence.',
        ),
      );
    }
    const moleculeType = inferMoleculeType(record.GBSeq_moltype);
    const fastaTitle = [accession, record.GBSeq_definition]
      .filter(Boolean)
      .join(' ');
    const sequenceRecord: SequenceRecord = {
      accession,
      ...(record.GBSeq_definition ? { title: record.GBSeq_definition } : {}),
      sequence,
      moleculeType,
      length: sequence.length,
      fasta: `>${fastaTitle}\n${sequence}`,
    };
    const featuresRaw = record['GBSeq_feature-table']?.GBFeature;
    const features =
      featuresRaw === undefined
        ? []
        : Array.isArray(featuresRaw)
          ? featuresRaw
          : [featuresRaw];
    const cdsFeature = features.find(
      (feature) =>
        typeof feature === 'object' &&
        feature !== null &&
        'GBFeature_key' in feature &&
        (feature as { GBFeature_key?: unknown }).GBFeature_key === 'CDS',
    );
    const cdsLocation =
      typeof cdsFeature === 'object' &&
      cdsFeature !== null &&
      'GBFeature_location' in cdsFeature
        ? String(
            (cdsFeature as { GBFeature_location: unknown }).GBFeature_location,
          )
        : undefined;
    const cdsSequence = cdsLocation
      ? extractFeatureSequence(sequence, cdsLocation)
      : undefined;
    const cds: SequenceRecord | undefined = cdsSequence
      ? {
          accession,
          title: `${record.GBSeq_definition ?? accession} CDS`,
          sequence: cdsSequence,
          moleculeType: 'mRNA',
          length: cdsSequence.length,
          fasta: `>${accession} CDS\n${cdsSequence}`,
        }
      : undefined;
    const transcript: GeneTranscript = {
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
    return transcript;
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
      const retryAfter = error.response?.headers?.['retry-after'];
      const retryAfterMs =
        retryAfter === undefined
          ? undefined
          : /^\d+(\.\d+)?$/.test(String(retryAfter))
            ? Number(retryAfter) * 1_000
            : Math.max(0, Date.parse(String(retryAfter)) - Date.now());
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

function geneXmlTypeValue(
  value: z.infer<typeof geneXmlTypeSchema> | undefined,
): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : value['@_value'];
}
