import axios, { AxiosError, type AxiosAdapter } from 'axios';
import { describe, expect, it } from 'vitest';
import { NcbiGeneDatabase } from '../src/index.js';
import { Exon, GeneDatabase } from '../src/index.js';
import type {
  ApiResult,
  GeneSearchHit,
  GeneInfo,
  GeneTranscript,
  SequenceRecord,
} from '../src/index.js';
import type { RateLimitScheduler } from '../src/config.js';

const base = 'https://eutils.test/entrez/eutils';

const esearch = {
  header: { type: 'esearch' },
  esearchresult: { count: '1', retstart: '0', retmax: '1', idlist: ['7157'] },
};

const geneSummary = {
  header: { type: 'esummary' },
  result: {
    uids: ['7157'],
    '7157': {
      uid: '7157',
      name: 'TP53',
      description: 'tumor protein p53',
      chromosome: '17',
      maplocation: '17p13.1',
      otheraliases: 'BCC7, P53',
      summary: 'Tumor suppressor.',
      organism: {
        scientificname: 'Homo sapiens',
        commonname: 'human',
        taxid: 9606,
      },
      genomicinfo: [
        {
          chrloc: '17',
          chraccver: 'NC_000017.11',
          chrstart: 7687489,
          chrstop: 7668420,
          exoncount: 13,
        },
      ],
    },
  },
};

// Real Gene IDs returned by exploratory NCBI ESearch for the supplied
// organism/symbol pairs (December 2026). “2” means two separate Gene records.
const requestedGenes = [
  { organism: 'Acanthochromis polyacanthus', gene: 'YjmC', ids: ['110950271'] },
  { organism: 'Acanthopagrus latus', gene: 'YjmC', ids: ['119025144'] },
  { organism: 'Acipenser ruthenus', gene: 'YjmC', ids: ['117434722', '117432450'] },
  { organism: 'Alosa alosa', gene: 'YjmC', ids: ['125303347'] },
  { organism: 'Alosa pseudoharengus', gene: 'YjmC', ids: ['143139707'] },
  { organism: 'Alosa sapidissima', gene: 'YjmC', ids: ['121723434'] },
  { organism: 'Amia ocellicauda', gene: 'YjmC', ids: ['136747830'] },
  { organism: 'Ammodytes marinus', gene: 'YjmC', ids: ['307251206', '307251205'] },
  { organism: 'Amphiprion ocellaris', gene: 'YjmC', ids: ['111581652', '111582799'] },
  { organism: 'Anabas testudineus', gene: 'YjmC', ids: ['113166099'] },
  { organism: 'Anarhichas minor', gene: 'YjmC', ids: ['142947702'] },
  { organism: 'Anarrhichthys ocellatus', gene: 'YjmC', ids: ['116395171'] },
  { organism: 'Anguilla anguilla', gene: 'YjmC', ids: ['118214802'] },
  { organism: 'Anguilla rostrata', gene: 'YjmC', ids: ['135241566'] },
  { organism: 'Anoplopoma fimbria', gene: 'YjmC', ids: ['129108360'] },
  { organism: 'Antennarius striatus', gene: 'YjmC', ids: ['137593429'] },
  { organism: 'Archocentrus centrarchus', gene: 'YjmC', ids: ['115781878'] },
  { organism: 'Argentina silus', gene: 'YjmC', ids: ['310802795'] },
  { organism: 'Methanobacterium alkalithermotolerans', gene: 'ComC', ids: ['64820134'] },
  { organism: 'Methanobacterium aridiramus', gene: 'ComC', ids: ['82295388'] },
  { organism: 'Methanobacterium congolense', gene: 'ComC', ids: ['30412873'] },
];

const codingRecord = `<?xml version="1.0"?><GBSet><GBSeq>
  <GBSeq_locus>NM_TEST</GBSeq_locus><GBSeq_length>12</GBSeq_length>
  <GBSeq_moltype>mRNA</GBSeq_moltype><GBSeq_definition>Homo sapiens example transcript, mRNA</GBSeq_definition>
  <GBSeq_primary-accession>NM_TEST</GBSeq_primary-accession><GBSeq_accession-version>NM_TEST.1</GBSeq_accession-version>
  <GBSeq_feature-table><GBFeature><GBFeature_key>source</GBFeature_key></GBFeature>
    <GBFeature><GBFeature_key>CDS</GBFeature_key><GBFeature_location>4..9</GBFeature_location></GBFeature>
  </GBSeq_feature-table><GBSeq_sequence>aaaATGCCCttt</GBSeq_sequence>
</GBSeq></GBSet>`;

const noncodingRecord = `<?xml version="1.0"?><GBSet><GBSeq>
  <GBSeq_locus>NR_TEST</GBSeq_locus><GBSeq_length>8</GBSeq_length>
  <GBSeq_moltype>RNA</GBSeq_moltype><GBSeq_definition>Homo sapiens noncoding transcript</GBSeq_definition>
  <GBSeq_primary-accession>NR_TEST</GBSeq_primary-accession><GBSeq_accession-version>NR_TEST.1</GBSeq_accession-version>
  <GBSeq_feature-table><GBFeature><GBFeature_key>source</GBFeature_key></GBFeature></GBSeq_feature-table>
  <GBSeq_sequence>acgtacgt</GBSeq_sequence>
</GBSeq></GBSet>`;

function makeDatabase(
  handler: (url: string, params: URLSearchParams) => unknown,
  options: {
    scheduler?: RateLimitScheduler;
    requestsPerSecond?: number;
    now?: () => number;
  } = {},
) {
  const requests: Array<{
    url: string;
    params: URLSearchParams;
    config: Parameters<AxiosAdapter>[0];
  }> = [];
  const adapter: AxiosAdapter = async (config) => {
    const url = config.url ?? '';
    const params = new URLSearchParams();
    const raw = config.params as Record<string, unknown> | undefined;
    for (const [key, value] of Object.entries(raw ?? {}))
      params.set(key, String(value));
    requests.push({ url, params, config });
    const data = handler(url, params);
    return {
      data,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };
  const database = new NcbiGeneDatabase({
    baseUrl: base,
    client: axios.create({ adapter }),
    requestsPerSecond: options.requestsPerSecond ?? 100,
    scheduler: options.scheduler,
    now: options.now,
    tool: 'test-tool',
    email: 'test@example.invalid',
    timeoutMs: 1234,
  });
  return { database, requests };
}

describe('NcbiGeneDatabase', () => {
  it('keeps the Exon facade independent of NCBI via the GeneDatabase port', async () => {
    class InMemoryDatabase extends GeneDatabase {
      async searchGenes(): Promise<ApiResult<GeneSearchHit[]>> {
        return {
          ok: true,
          data: [{ id: 'local:1' }],
          metadata: { provider: 'memory', requestId: '1' },
        };
      }
      async getGeneInfo(): Promise<ApiResult<GeneInfo>> {
        return {
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: 'missing',
            provider: 'memory',
            requestId: '2',
          },
        };
      }
      async getGeneFasta(): Promise<ApiResult<SequenceRecord>> {
        return {
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: 'missing',
            provider: 'memory',
            requestId: '3',
          },
        };
      }
      async getGeneTranscripts(): Promise<ApiResult<GeneTranscript[]>> {
        return {
          ok: true,
          data: [],
          metadata: { provider: 'memory', requestId: '4' },
        };
      }
    }
    class TestExon extends Exon {
      constructor() {
        super(new InMemoryDatabase());
      }
    }
    const exon = new TestExon();
    expect(
      await exon.searchGenes({ organism: 'any', gene: 'any' }),
    ).toMatchObject({
      ok: true,
      data: [{ id: 'local:1' }],
      metadata: { provider: 'memory' },
    });
    expect(await exon.getGeneInfo('local:1')).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND', provider: 'memory' },
    });
    expect(await exon.align([])).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR', provider: 'core' },
    });
  });

  it('normalizes ESearch hits and ESummary fields with pagination and injected HTTP settings', async () => {
    const { database, requests } = makeDatabase((_url, params) =>
      params.get('db') === 'gene' && params.get('term') ? esearch : geneSummary,
    );
    const result = await database.searchGenes({
      organism: 'Homo sapiens',
      gene: 'TP53',
      limit: 5,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toEqual([
      {
        id: '7157',
        symbol: 'TP53',
        description: 'tumor protein p53',
        organism: 'Homo sapiens',
      },
    ]);
    expect(result.metadata.pagination).toEqual({
      offset: 0,
      limit: 5,
      total: 1,
      hasMore: false,
    });
    expect(requests).toHaveLength(2);
    expect(requests[0]?.params.get('term')).toContain(
      '"Homo sapiens"[Organism]',
    );
    expect(requests[0]?.params.get('term')).toContain('"TP53"[Gene Name]');
    expect(requests[0]?.params.get('tool')).toBe('test-tool');
    expect(requests[0]?.params.get('email')).toBe('test@example.invalid');
    expect(requests[0]?.config.timeout).toBe(1234);
    expect(requests.every(({ url }) => url.startsWith(base))).toBe(true);
  });

  it('keeps omitted gene fields unavailable and derives genomic strand/location', async () => {
    const minimal = { result: { uids: ['12'], '12': { uid: '12' } } };
    const { database } = makeDatabase(() => minimal);
    const result = await database.getGeneInfo('12');
    expect(result).toMatchObject({
      ok: true,
      data: { id: '12', genomicLocations: [] },
    });
    if (result.ok) expect(result.data.symbol).toBeUndefined();

    const { database: full } = makeDatabase(() => geneSummary);
    const fullResult = await full.getGeneInfo('7157');
    expect(fullResult).toMatchObject({
      ok: true,
      data: {
        symbol: 'TP53',
        chromosome: '17',
        aliases: ['BCC7', 'P53'],
        genomicLocations: [
          {
            accession: 'NC_000017.11',
            start: 7668421,
            stop: 7687490,
            strand: 'reverse',
          },
        ],
      },
    });
  });

  it('maps nullable NCBI genomicInfo to an empty location list without inventing a location', async () => {
    const { database } = makeDatabase(() => ({
      result: { uids: ['55'], '55': { uid: '55', genomicinfo: null } },
    }));
    const result = await database.getGeneInfo('55');
    expect(result).toMatchObject({
      ok: true,
      data: { id: '55', genomicLocations: [] },
    });
    expect(await database.getGeneFasta('55')).toMatchObject({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: expect.stringContaining('no genomic sequence location'),
      },
    });
  });

  it('retrieves parsed genomic FASTA using one-based EFetch range and strand', async () => {
    const { database, requests } = makeDatabase((url) => {
      if (url.endsWith('/esummary.fcgi')) return geneSummary;
      return '>NC_000017.11:c7687490-7668421 Homo sapiens chromosome 17\nACGTAC\n';
    });
    const result = await database.getGeneFasta('7157');
    expect(result).toMatchObject({
      ok: true,
      data: {
        accession: 'NC_000017.11',
        sequence: 'ACGTAC',
        moleculeType: 'genomic DNA',
        length: 6,
      },
    });
    expect(requests[1]?.params.get('seq_start')).toBe('7668421');
    expect(requests[1]?.params.get('seq_stop')).toBe('7687490');
    expect(requests[1]?.params.get('strand')).toBe('2');
  });

  it('returns every linked transcript, CDS feature sequence, and noncoding records without CDS', async () => {
    const { database } = makeDatabase((url, params) => {
      if (url.endsWith('/elink.fcgi')) {
        return {
          linksets: [
            {
              linksetdbs: [
                { linkname: 'gene_nuccore_refseqrna', links: ['101', '102'] },
              ],
            },
          ],
        };
      }
      return params.get('id') === '101' ? codingRecord : noncodingRecord;
    });
    const result = await database.getGeneTranscripts('7157');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toHaveLength(2);
    expect(result.data[0]).toMatchObject({
      accession: 'NM_TEST.1',
      moleculeType: 'mRNA',
      mrna: { sequence: 'AAAATGCCCTTT' },
      cds: { sequence: 'ATGCCC', length: 6 },
    });
    expect(result.data[1]).toMatchObject({
      accession: 'NR_TEST.1',
      moleculeType: 'RNA',
      sequence: { sequence: 'ACGTACGT' },
    });
    expect(result.data[1]?.cds).toBeUndefined();
    expect(result.metadata.warnings).toContain(
      'One or more transcript records have no CDS feature; CDS is omitted for those records.',
    );
  });

  it('returns safe partial success when one transcript record cannot be retrieved', async () => {
    const adapter: AxiosAdapter = async (config) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(
        config.params as Record<string, unknown>,
      ))
        params.set(key, String(value));
      if (config.url?.endsWith('/elink.fcgi')) {
        return {
          data: { linksets: [{ linksetdbs: [{ links: ['101', '102'] }] }] },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      if (params.get('id') === '102') {
        throw new AxiosError(
          'upstream failed',
          'ERR_BAD_RESPONSE',
          config,
          undefined,
          {
            status: 503,
            statusText: 'Unavailable',
            headers: {},
            config,
            data: 'temporary outage',
          },
        );
      }
      return {
        data: noncodingRecord,
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };
    const database = new NcbiGeneDatabase({
      baseUrl: base,
      client: axios.create({ adapter }),
      requestsPerSecond: 100,
    });
    const result = await database.getGeneTranscripts('7157');
    expect(result).toMatchObject({
      ok: true,
      data: [{ accession: 'NR_TEST.1' }],
    });
    if (result.ok) {
      expect(result.metadata.warnings).toContain(
        '1 of 2 linked transcript records could not be retrieved.',
      );
    }
  });

  it('reports not-found, malformed upstream payloads, and HTTP errors as typed results', async () => {
    const { database: missing } = makeDatabase(() => ({
      result: { uids: [] },
    }));
    expect(await missing.getGeneInfo('404')).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });

    const { database: malformed } = makeDatabase(() => ({
      esearchresult: { idlist: 'not-an-array' },
    }));
    expect(
      await malformed.searchGenes({ organism: 'Homo sapiens', gene: 'TP53' }),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'INVALID_UPSTREAM_PAYLOAD',
        message: expect.stringContaining('ESearch'),
      },
    });

    const adapter: AxiosAdapter = async (config) => {
      throw new AxiosError(
        'rate limit',
        'ERR_BAD_RESPONSE',
        config,
        undefined,
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'retry-after': '2' },
          config,
          data: '',
        },
      );
    };
    const limited = new NcbiGeneDatabase({
      baseUrl: base,
      client: axios.create({ adapter }),
      requestsPerSecond: 100,
    });
    expect(await limited.getGeneInfo('7157')).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED', status: 429, retryAfterMs: 2000 },
    });
  });

  it('spaces concurrent requests using an injected scheduler without real-time waits', async () => {
    const delays: number[] = [];
    const scheduler: RateLimitScheduler = {
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    };
    const { database, requests } = makeDatabase(
      (_url, params) => (params.get('term') ? esearch : geneSummary),
      { scheduler, requestsPerSecond: 2, now: () => 0 },
    );
    const results = await Promise.all([
      database.searchGenes({ organism: 'human', gene: 'TP53' }),
      database.searchGenes({ organism: 'mouse', gene: 'Trp53' }),
      database.getGeneInfo('7157'),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(requests).toHaveLength(5);
    expect(delays).toEqual([500, 1000, 1500, 2000]);
  });
});
