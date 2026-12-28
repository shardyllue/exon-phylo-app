import axios, { AxiosError, type AxiosAdapter } from 'axios';
import { describe, expect, it } from 'vitest';
import { NcbiGeneDatabase } from '../src/index.js';
import { Exon, GeneDatabase } from '../src/index.js';
import type {
  ApiResult,
  GeneSearchHit,
  GeneInfo,
  GeneCdsBed,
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
      async getGeneProteinFasta(): Promise<ApiResult<SequenceRecord[]>> {
        return {
          ok: true,
          data: [],
          metadata: { provider: 'memory', requestId: 'protein-1' },
        };
      }
      async getGeneTranscripts(): Promise<ApiResult<GeneTranscript[]>> {
        return {
          ok: true,
          data: [],
          metadata: { provider: 'memory', requestId: '4' },
        };
      }
      async getGeneCdsBed(): Promise<ApiResult<GeneCdsBed>> {
        return {
          ok: true,
          data: {
            geneId: 'local:1',
            records: [],
            bed: '',
          },
          metadata: { provider: 'memory', requestId: '5' },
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
    expect(requests[0]?.params.get('term')).toContain('"TP53"[All Fields]');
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
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('retmode') === 'xml') {
        return `<Entrezgene-Set><Entrezgene>
          <Entrezgene_type value="protein-coding">6</Entrezgene_type>
        </Entrezgene></Entrezgene-Set>`;
      }
      return {
        result: { uids: ['55'], '55': { uid: '55', genomicinfo: null } },
      };
    });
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
    expect(
      requests.some(
        ({ params }) =>
          params.get('db') === 'gene' && params.get('retmode') === 'xml',
      ),
    ).toBe(true);
  });

  it('retrieves FASTA using the Entrez Gene XML location when ESummary omits genomicinfo', async () => {
    const geneXml = `<Entrezgene-Set><Entrezgene>
      <Entrezgene_locus><Gene-commentary>
        <Gene-commentary_type value="genomic">1</Gene-commentary_type>
        <Gene-commentary_accession>NZ_TEST</Gene-commentary_accession>
        <Gene-commentary_version>2</Gene-commentary_version>
        <Gene-commentary_seqs><Seq-loc><Seq-loc_int><Seq-interval>
          <Seq-interval_from>9</Seq-interval_from>
          <Seq-interval_to>14</Seq-interval_to>
          <Seq-interval_strand><Na-strand value="minus"/></Seq-interval_strand>
        </Seq-interval></Seq-loc_int></Seq-loc></Gene-commentary_seqs>
      </Gene-commentary></Entrezgene_locus>
    </Entrezgene></Entrezgene-Set>`;
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('retmode') === 'xml') return geneXml;
      if (params.get('rettype') === 'fasta') {
        return '>NZ_TEST.2:c15-10 test genomic region\nACGTAC';
      }
      return {
        result: {
          uids: ['55'],
          '55': { uid: '55', genomicinfo: [] },
        },
      };
    });

    const result = await database.getGeneFasta('55');

    expect(result).toMatchObject({
      ok: true,
      data: {
        accession: 'NZ_TEST.2',
        sequence: 'ACGTAC',
        moleculeType: 'genomic DNA',
      },
    });
    const fastaRequest = requests.find(
      ({ params }) => params.get('rettype') === 'fasta',
    );
    expect(fastaRequest?.params.get('id')).toBe('NZ_TEST.2');
    expect(fastaRequest?.params.get('seq_start')).toBe('10');
    expect(fastaRequest?.params.get('seq_stop')).toBe('15');
    expect(fastaRequest?.params.get('strand')).toBe('2');
  });

  it('ignores non-numeric optional exon counts instead of rejecting a gene summary', async () => {
    const summaryWithUnknownExonCount = structuredClone(geneSummary);
    summaryWithUnknownExonCount.result['7157']!.genomicinfo![0]!.exoncount =
      'unknown' as never;
    const { database } = makeDatabase(() => summaryWithUnknownExonCount);

    const result = await database.getGeneInfo('7157');
    expect(result).toMatchObject({
      ok: true,
      data: {
        id: '7157',
        genomicLocations: [{ accession: 'NC_000017.11' }],
      },
    });
    if (result.ok) {
      expect(result.data.genomicLocations[0]?.exonCount).toBeUndefined();
    }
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
        title: 'NC_000017.11:c7687490-7668421 Homo sapiens chromosome 17',
        sequence: 'ACGTAC',
        fasta:
          '>NC_000017.11:c7687490-7668421 Homo sapiens chromosome 17\nACGTAC',
        moleculeType: 'genomic DNA',
        length: 6,
      },
    });
    expect(requests[1]?.params.get('seq_start')).toBe('7668421');
    expect(requests[1]?.params.get('seq_stop')).toBe('7687490');
    expect(requests[1]?.params.get('strand')).toBe('2');
  });

  it('labels subscribed FASTA with taxonomy and numbers batch records by input order', async () => {
    const taxonomy = `<TaxaSet><Taxon><TaxId>9606</TaxId><LineageEx>
      <Taxon><Rank>class</Rank><ScientificName>Mammalia</ScientificName></Taxon>
      <Taxon><Rank>order</Rank><ScientificName>Primates</ScientificName></Taxon>
    </LineageEx></Taxon></TaxaSet>`;
    const { database } = makeDatabase((url, params) => {
      if (url.endsWith('/esummary.fcgi')) {
        const ids = params.get('id')!.split(',');
        const result = structuredClone(geneSummary.result);
        result.uids = ids;
        for (const id of ids) {
          result[id] = {
            ...structuredClone(geneSummary.result['7157']),
            uid: id,
          };
        }
        return { result };
      }
      if (params.get('db') === 'taxonomy') return taxonomy;
      return '>NC_000017.11 Homo sapiens chromosome 17\nACGTAC\n';
    });

    const single = await database.getGeneFasta('7157', true);
    expect(single).toMatchObject({
      ok: true,
      data: {
        accession: 'NC_000017.11',
        title: 'Mammalia_Primates_Homo_sapiens_p531',
        fasta: '>Mammalia_Primates_Homo_sapiens_p531\nACGTAC',
      },
    });

    const batch = await database.getGeneFasta(['7157', '7157'], true);
    expect(batch.ok).toBe(true);
    if (!batch.ok) return;
    expect(batch.data.map((sequence) => sequence.title)).toEqual([
      'Mammalia_Primates_Homo_sapiens_p531',
      'Mammalia_Primates_Homo_sapiens_p532',
    ]);
  });

  it('keeps subscribed FASTA available and warns when taxonomy ranks are missing', async () => {
    const { database } = makeDatabase((url, params) => {
      if (url.endsWith('/esummary.fcgi')) return geneSummary;
      if (params.get('db') === 'taxonomy')
        return '<TaxaSet><Taxon><TaxId>9606</TaxId></Taxon></TaxaSet>';
      return '>NC_000017.11 Homo sapiens chromosome 17\nACGTAC\n';
    });
    const result = await database.getGeneFasta('7157', true);
    expect(result).toMatchObject({
      ok: true,
      data: {
        title: 'Homo_sapiens_p531',
        fasta: '>Homo_sapiens_p531\nACGTAC',
      },
      metadata: {
        warnings: [
          'NCBI taxonomy has no class rank.',
          'NCBI taxonomy has no order rank.',
        ],
      },
    });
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

  it('retrieves linked protein FASTA records and preserves NCBI accessions and titles', async () => {
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('rettype') === 'fasta') {
        return '>XP_011437095.3 uncharacterized oxidoreductase YjmC [Magallana gigas]\nMQFWRRLFQISKQQSRLSL';
      }
      if (params.get('db') === 'gene') return geneSummary;
      return {
        linksets: [
          {
            linksetdbs: [
              { linkname: 'gene_protein', links: ['protein-uid-1'] },
            ],
          },
        ],
      };
    });

    const result = await database.getGeneProteinFasta('7157');

    expect(result).toMatchObject({
      ok: true,
      data: [
        {
          accession: 'XP_011437095.3',
          title:
            'XP_011437095.3 uncharacterized oxidoreductase YjmC [Magallana gigas]',
          sequence: 'MQFWRRLFQISKQQSRLSL',
          moleculeType: 'protein',
          length: 19,
          fasta:
            '>XP_011437095.3 uncharacterized oxidoreductase YjmC [Magallana gigas]\nMQFWRRLFQISKQQSRLSL',
        },
      ],
    });
    expect(requests.map(({ params }) => params.get('db'))).toEqual([
      'gene',
      'protein',
      'protein',
    ]);
    expect(requests[1]?.params.get('dbfrom')).toBe('gene');
    expect(requests[2]?.params.get('rettype')).toBe('fasta');
  });

  it('rejects invalid symbols in a protein FASTA response', async () => {
    const { database } = makeDatabase((_url, params) =>
      params.get('rettype') === 'fasta'
        ? '>XP_TEST.1 protein\nMPEP*123'
        : params.get('db') === 'gene'
          ? geneSummary
          : {
              linksets: [
                {
                  linksetdbs: [
                    { linkname: 'gene_protein', links: ['protein-uid-1'] },
                  ],
                },
              ],
            },
    );

    const result = await database.getGeneProteinFasta('7157');

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'INVALID_UPSTREAM_PAYLOAD',
        message: expect.stringContaining('protein FASTA'),
      },
    });
  });

  it('returns one protein record per gene and ignores repeated or additional protein links', async () => {
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return geneSummary;
      if (params.get('db') === 'protein' && params.get('retmode') === 'json') {
        return {
          linksets: [
            {
              linksetdbs: [
                {
                  linkname: 'gene_protein',
                  links: ['protein-uid-1', 'protein-uid-1', 'protein-uid-2'],
                },
              ],
            },
          ],
        };
      }
      const proteinId = params.get('id')?.replace('protein-uid-', '');
      return `>XP_DUPLICATE_${proteinId}.1 oxidoreductase YjmC\nMPEPTIDE`;
    });

    const result = await database.getGeneProteinFasta('7157');

    expect(result).toMatchObject({
      ok: true,
      data: [{ accession: 'XP_DUPLICATE_1.1', sequence: 'MPEPTIDE' }],
    });
    expect(
      requests.filter(({ params }) => params.get('rettype') === 'fasta'),
    ).toHaveLength(1);
  });

  it('keeps repeated gene IDs and numbers each ID by its array position', async () => {
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') {
        const ids = params.get('id')!.split(',');
        return {
          result: {
            uids: ids,
            ...Object.fromEntries(ids.map((id) => [id, { uid: id }])),
          },
        };
      }
      if (params.get('db') === 'protein' && params.get('retmode') === 'json') {
        return {
          linksets: [
            {
              linksetdbs: [
                {
                  linkname: 'gene_protein',
                  links: [`protein-${params.get('id')}`],
                },
              ],
            },
          ],
        };
      }
      return '>XP_SHARED.1 oxidoreductase\nMPEPTIDE';
    });

    const result = await database.getGeneProteinFasta(['101', '202', '101']);

    expect(result).toMatchObject({
      ok: true,
      data: [
        { accession: 'XP_SHARED.1', sequence: 'MPEPTIDE' },
        { accession: 'XP_SHARED.1', sequence: 'MPEPTIDE' },
        { accession: 'XP_SHARED.1', sequence: 'MPEPTIDE' },
      ],
    });
  });

  it('numbers subscribed protein headers by array position and keeps the gene name', async () => {
    const taxonomy = `<TaxaSet><Taxon><TaxId>154954</TaxId><LineageEx>
      <Taxon><ScientificName>Actinopteri</ScientificName><Rank>class</Rank></Taxon>
      <Taxon><ScientificName>Ophidiiformes</ScientificName><Rank>order</Rank></Taxon>
    </LineageEx></Taxon></TaxaSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') {
        const ids = params.get('id')!.split(',');
        return {
          result: {
            uids: ids,
            ...Object.fromEntries(
              ids.map((id) => [
                id,
                {
                  uid: id,
                  name: `LOC${id}`,
                  description: 'putative oxidoreductase YjmC-like',
                  organism: {
                    scientificname: 'Genypterus blacodes',
                    taxid: 154954,
                  },
                  genomicinfo: [],
                },
              ]),
            ),
          },
        };
      }
      if (params.get('db') === 'taxonomy') return taxonomy;
      if (params.get('db') === 'protein' && params.get('retmode') === 'json') {
        const geneId = params.get('id');
        return {
          linksets: [
            {
              linksetdbs: [
                { linkname: 'gene_protein', links: [`protein-${geneId}`] },
              ],
            },
          ],
        };
      }
      const proteinId = params.get('id')?.replace('protein-', '');
      const sequence = proteinId === '101' ? 'MPEPTIDE' : 'MPEPTIDK';
      return `>XP_${proteinId}.1 oxidoreductase YjmC [Genypterus blacodes]\n${sequence}`;
    });

    const result = await database.getGeneProteinFasta(
      ['101', '202', '101'],
      true,
      'YjmC',
    );

    expect(result).toMatchObject({
      ok: true,
      data: [
        {
          accession: 'XP_101.1',
          title: 'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1',
          fasta:
            '>Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\nMPEPTIDE',
          moleculeType: 'protein',
        },
        {
          accession: 'XP_202.1',
          title: 'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC2',
          fasta:
            '>Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC2\nMPEPTIDK',
          moleculeType: 'protein',
        },
        {
          accession: 'XP_101.1',
          title: 'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC3',
          fasta:
            '>Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC3\nMPEPTIDE',
          moleculeType: 'protein',
        },
      ],
    });
  });

  it('exports genomic CDS features as BED12 with taxonomy and gene metadata', async () => {
    const taxonomy = `<?xml version="1.0"?><TaxaSet><Taxon>
      <TaxId>154954</TaxId><ScientificName>Genypterus blacodes</ScientificName>
      <LineageEx>
        <Taxon><ScientificName>Actinopteri</ScientificName><Rank>class</Rank></Taxon>
        <Taxon><ScientificName>Ophidiiformes</ScientificName><Rank>order</Rank></Taxon>
      </LineageEx>
    </Taxon></TaxaSet>`;
    const fishGeneSummary = structuredClone(geneSummary);
    fishGeneSummary.result['7157']!.organism = {
      scientificname: 'Genypterus blacodes',
      commonname: 'pink cusk-eel',
      taxid: 154954,
    };
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NW_TEST</GBSeq_locus><GBSeq_length>100</GBSeq_length>
      <GBSeq_moltype>DNA</GBSeq_moltype><GBSeq_definition>Genypterus blacodes scaffold</GBSeq_definition>
      <GBSeq_primary-accession>NW_TEST</GBSeq_primary-accession><GBSeq_accession-version>NC_000017.11</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(100)}</GBSeq_sequence><GBSeq_feature-table>
        <GBFeature><GBFeature_key>mRNA</GBFeature_key><GBFeature_location>join(11..20,41..50)</GBFeature_location>
          <GBFeature_intervals><GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to><GBInterval_accession>NC_000017.11</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>41</GBInterval_from><GBInterval_to>50</GBInterval_to><GBInterval_accession>NC_000017.11</GBInterval_accession></GBInterval>
          </GBFeature_intervals><GBFeature_quals>
            <GBQualifier><GBQualifier_name>transcript_id</GBQualifier_name><GBQualifier_value>XM_TEST.1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>example transcript variant X1, mRNA</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
        <GBFeature><GBFeature_key>CDS</GBFeature_key><GBFeature_location>join(11..20,41..50)</GBFeature_location>
          <GBFeature_intervals><GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to><GBInterval_accession>NC_000017.11</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>41</GBInterval_from><GBInterval_to>50</GBInterval_to><GBInterval_accession>NC_000017.11</GBInterval_accession></GBInterval>
          </GBFeature_intervals><GBFeature_quals>
            <GBQualifier><GBQualifier_name>transcript_id</GBQualifier_name><GBQualifier_value>XM_TEST.1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>example isoform X1</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
      </GBSeq_feature-table></GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return fishGeneSummary;
      if (params.get('db') === 'taxonomy') return taxonomy;
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('7157', 'YjmC');
    expect(result).toMatchObject({
      ok: true,
      data: {
        geneId: '7157',
        geneSymbol: 'TP53',
        organism: 'Genypterus blacodes',
        taxonomicClass: 'Actinopteri',
        taxonomicOrder: 'Ophidiiformes',
        records: [
          {
            chrom: 'NC_000017.11',
            chromStart: 7668430,
            chromEnd: 7668470,
            blockCount: 2,
            blockSizes: [10, 10],
            blockStarts: [0, 30],
            transcriptAccession: 'XM_TEST.1',
            feature: 'CDS',
            product: 'example isoform X1',
            bed: 'NC_000017.11\t7668430\t7668470\t7157|TP53|XM_TEST.1|CDS\t0\t-\t7668430\t7668470\t0\t2\t10,10\t0,30\tGenypterus blacodes\tActinopteri\tOphidiiformes\t7157\tTP53\tXM_TEST.1\tCDS\texample isoform X1',
          },
        ],
        bed: expect.stringContaining('XM_TEST.1\tCDS\texample isoform X1'),
        lines: [
          'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t1\t10\tCDS',
          'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t11\t20\tCDS',
          'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t21\t40\tCDS',
          'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t41\t50\tCDS',
          'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t51\t19070\tCDS',
        ],
      },
    });
  });

  it('exports gene-range CDS segments for Genypterus blacodes YjmC', async () => {
    const summary = {
      header: { type: 'esummary' },
      result: {
        uids: ['142991958'],
        '142991958': {
          uid: '142991958',
          name: 'LOC142991958',
          description: 'putative oxidoreductase YjmC',
          organism: {
            scientificname: 'Genypterus blacodes',
            taxid: 154954,
          },
          genomicinfo: [
            {
              chraccver: 'NW_027466834.1',
              chrstart: 10431879,
              chrstop: 10437886,
              exoncount: 11,
            },
          ],
        },
      },
    };
    const taxonomy = `<TaxaSet><Taxon><TaxId>154954</TaxId>
      <ScientificName>Genypterus blacodes</ScientificName>
      <LineageEx>
        <Taxon><ScientificName>Actinopteri</ScientificName><Rank>class</Rank></Taxon>
        <Taxon><ScientificName>Ophidiiformes</ScientificName><Rank>order</Rank></Taxon>
      </LineageEx>
    </Taxon></TaxaSet>`;
    const intervals = (ranges: Array<[number, number]>) =>
      `<GBFeature_intervals>${ranges
        .map(
          ([from, to]) =>
            `<GBInterval><GBInterval_from>${from}</GBInterval_from><GBInterval_to>${to}</GBInterval_to><GBInterval_accession>NW_027466834.1</GBInterval_accession></GBInterval>`,
        )
        .join('')}</GBFeature_intervals>`;
    const qualifiers = (entries: Record<string, string>) =>
      `<GBFeature_quals>${Object.entries(entries)
        .map(
          ([name, value]) =>
            `<GBQualifier><GBQualifier_name>${name}</GBQualifier_name><GBQualifier_value>${value}</GBQualifier_value></GBQualifier>`,
        )
        .join('')}</GBFeature_quals>`;
    const feature = (
      key: 'mRNA' | 'CDS',
      ranges: Array<[number, number]>,
      entries: Record<string, string>,
    ) =>
      `<GBFeature><GBFeature_key>${key}</GBFeature_key>${intervals(ranges)}${qualifiers(entries)}</GBFeature>`;
    const mrnaX2: Array<[number, number]> = [
      [1, 153],
      [2842, 2990],
      [3088, 3276],
      [3631, 3692],
      [3830, 3883],
      [4073, 4171],
      [4305, 4440],
      [4571, 4689],
      [4865, 4960],
      [5358, 5468],
      [5563, 6008],
    ];
    const cdsX2: Array<[number, number]> = [
      [146, 153],
      [2842, 2990],
      [3088, 3276],
      [3631, 3692],
      [3830, 3883],
      [4073, 4171],
      [4305, 4440],
      [4571, 4689],
      [4865, 4960],
      [5358, 5468],
      [5563, 5628],
    ];
    const mrnaX1: Array<[number, number]> = [
      [2816, 2990],
      [3088, 3276],
      [3631, 3692],
      [3830, 3883],
      [4073, 4171],
      [4305, 4440],
      [4571, 4689],
      [4865, 4960],
      [5358, 5468],
      [5563, 6008],
    ];
    const cdsX1: Array<[number, number]> = [
      [2831, 2990],
      [3088, 3276],
      [3631, 3692],
      [3830, 3883],
      [4073, 4171],
      [4305, 4440],
      [4571, 4689],
      [4865, 4960],
      [5358, 5468],
      [5563, 5628],
    ];
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NW_027466834</GBSeq_locus><GBSeq_length>6008</GBSeq_length>
      <GBSeq_moltype>DNA</GBSeq_moltype>
      <GBSeq_definition>Genypterus blacodes chromosome</GBSeq_definition>
      <GBSeq_accession-version>NW_027466834.1</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(6008)}</GBSeq_sequence>
      <GBSeq_feature-table>
        ${feature('mRNA', mrnaX2, {
          gene: 'LOC142991958',
          product: 'putative oxidoreductase YjmC, transcript variant X2',
          transcript_id: 'XM_076142168.1',
          db_xref: 'GeneID:142991958',
        })}
        ${feature('CDS', cdsX2, {
          gene: 'LOC142991958',
          product: 'putative oxidoreductase YjmC isoform X2',
          protein_id: 'XP_075998283.1',
          db_xref: 'GeneID:142991958',
        })}
        ${feature('mRNA', mrnaX1, {
          gene: 'LOC142991958',
          product: 'putative oxidoreductase YjmC, transcript variant X1',
          transcript_id: 'XM_076142167.1',
          db_xref: 'GeneID:142991958',
        })}
        ${feature('CDS', cdsX1, {
          gene: 'LOC142991958',
          product: 'putative oxidoreductase YjmC isoform X1',
          protein_id: 'XP_075998282.1',
          db_xref: 'GeneID:142991958',
        })}
      </GBSeq_feature-table>
    </GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return summary;
      if (params.get('db') === 'taxonomy') return taxonomy;
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('142991958', 'YjmC');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.data.records.map((record) => record.transcriptAccession),
    ).toEqual(['XM_076142168.1', 'XM_076142167.1']);
    const segments: Array<[number, number]> = [
      [1, 145],
      [146, 153],
      [154, 2841],
      [2842, 2990],
      [2991, 3087],
      [3088, 3276],
      [3277, 3630],
      [3631, 3692],
      [3693, 3829],
      [3830, 3883],
      [3884, 4072],
      [4073, 4171],
      [4172, 4304],
      [4305, 4440],
      [4441, 4570],
      [4571, 4689],
      [4690, 4864],
      [4865, 4960],
      [4961, 5357],
      [5358, 5468],
      [5469, 5562],
      [5563, 5628],
      [5629, 6008],
    ];
    expect(result.data.lines).toEqual(
      segments.map(
        ([start, end]) =>
          `Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t${start}\t${end}\t${start === 1 || start === 5629 ? 'UTR' : 'CDS'}`,
      ),
    );
    expect(result.metadata.warnings).toBeUndefined();

    const batch = await database.getGeneCdsBed(
      ['142991958', '142991958'],
      'YjmC',
    );
    expect(batch.ok).toBe(true);
    if (!batch.ok) return;
    expect(batch.data).toHaveLength(2);
    expect(batch.data.map((gene) => gene.geneId)).toEqual([
      '142991958',
      '142991958',
    ]);
    expect(batch.data.map((gene) => gene.lines[0])).toEqual([
      'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\t1\t145\tUTR',
      'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC2\t1\t145\tUTR',
    ]);

    const numbered = await database.getGeneCdsBed('142991958', 'YjmC', 2);
    expect(numbered.ok).toBe(true);
    if (!numbered.ok) return;
    expect(numbered.data.lines[0]).toBe(
      'Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC2\t1\t145\tUTR',
    );

    const invalidNumber = await database.getGeneCdsBed('142991958', 'YjmC', 0);
    expect(invalidNumber).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
  });

  it('prefers a joined target mRNA when earlier target and neighboring mRNAs lack join', async () => {
    const summary = {
      header: { type: 'esummary' },
      result: {
        uids: ['117559396'],
        '117559396': {
          uid: '117559396',
          name: 'LOC117559396',
          description: 'uncharacterized oxidoreductase YjmC-like',
          organism: {
            scientificname: 'Gymnodraco acuticeps',
            taxid: 8218,
          },
          genomicinfo: [
            {
              chraccver: 'NW_022991003.1',
              chrstart: 1998208,
              chrstop: 2018892,
              exoncount: 11,
            },
          ],
        },
      },
    };
    const taxonomy = `<TaxaSet><Taxon><TaxId>8218</TaxId>
      <LineageEx>
        <Taxon><ScientificName>Actinopteri</ScientificName><Rank>class</Rank></Taxon>
        <Taxon><ScientificName>Perciformes</ScientificName><Rank>order</Rank></Taxon>
      </LineageEx>
    </Taxon></TaxaSet>`;
    const intervals = (ranges: Array<[number, number]>) =>
      `<GBFeature_intervals>${ranges
        .map(
          ([from, to]) =>
            `<GBInterval><GBInterval_from>${from}</GBInterval_from><GBInterval_to>${to}</GBInterval_to><GBInterval_accession>NW_022991003.1</GBInterval_accession></GBInterval>`,
        )
        .join('')}</GBFeature_intervals>`;
    const qualifiers = (entries: Record<string, string>) =>
      `<GBFeature_quals>${Object.entries(entries)
        .map(
          ([name, value]) =>
            `<GBQualifier><GBQualifier_name>${name}</GBQualifier_name><GBQualifier_value>${value}</GBQualifier_value></GBQualifier>`,
        )
        .join('')}</GBFeature_quals>`;
    const feature = (
      key: 'mRNA' | 'CDS',
      ranges: Array<[number, number]>,
      entries: Record<string, string>,
    ) =>
      `<GBFeature><GBFeature_key>${key}</GBFeature_key>${intervals(ranges)}${qualifiers(entries)}</GBFeature>`;
    const joinedIntervals: Array<[number, number]> = [
      [1, 247],
      [6819, 6967],
      [19938, 20685],
    ];
    const joinedCdsIntervals: Array<[number, number]> = [
      [240, 247],
      [6819, 6967],
      [19938, 20003],
    ];
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NW_022991003</GBSeq_locus><GBSeq_length>20685</GBSeq_length>
      <GBSeq_moltype>DNA</GBSeq_moltype>
      <GBSeq_definition>Gymnodraco acuticeps chromosome</GBSeq_definition>
      <GBSeq_accession-version>NW_022991003.1</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(20685)}</GBSeq_sequence>
      <GBSeq_feature-table>
        ${feature('mRNA', [[1, 278]], {
          gene: 'LOC117559397',
          transcript_id: 'XM_NEIGHBOR.1',
          db_xref: 'GeneID:117559397',
        })}
        ${feature('CDS', [[1, 74]], {
          gene: 'LOC117559397',
          transcript_id: 'XM_NEIGHBOR.1',
          db_xref: 'GeneID:117559397',
        })}
        ${feature('mRNA', [[1, 150]], {
          gene: 'LOC117559396',
          transcript_id: 'XM_SHORT.1',
          db_xref: 'GeneID:117559396',
        })}
        ${feature('CDS', [[1, 100]], {
          gene: 'LOC117559396',
          transcript_id: 'XM_SHORT.1',
          db_xref: 'GeneID:117559396',
        })}
        ${feature('mRNA', joinedIntervals, {
          gene: 'LOC117559396',
          transcript_id: 'XM_034236154.1',
          product: 'uncharacterized oxidoreductase YjmC-like',
          db_xref: 'GeneID:117559396',
        })}
        ${feature('CDS', joinedCdsIntervals, {
          gene: 'LOC117559396',
          transcript_id: 'XM_034236154.1',
          db_xref: 'GeneID:117559396',
        })}
      </GBSeq_feature-table>
    </GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return summary;
      if (params.get('db') === 'taxonomy') return taxonomy;
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('117559396', 'YjmC');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.data.records.map((record) => record.transcriptAccession),
    ).toEqual(['XM_SHORT.1', 'XM_034236154.1']);
    expect(result.data.lines).toEqual([
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t1\t239\tUTR',
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t240\t247\tCDS',
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t248\t6818\tCDS',
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t6819\t6967\tCDS',
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t6968\t19937\tCDS',
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t19938\t20003\tCDS',
      'Actinopteri_Perciformes_Gymnodraco_acuticeps_YjmC1\t20004\t20685\tUTR',
    ]);
  });

  it('matches CDS and mRNA annotations by product when CDS spans only a subset', async () => {
    const organismSummary = structuredClone(geneSummary);
    organismSummary.result['7157']!.organism = {
      scientificname: 'Homo sapiens',
      taxid: 9606,
    };
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NC_TEST</GBSeq_locus><GBSeq_length>100</GBSeq_length>
      <GBSeq_definition>Homo sapiens example scaffold</GBSeq_definition>
      <GBSeq_accession-version>NC_000017.11</GBSeq_accession-version>
      <GBSeq_feature-table>
        <GBFeature><GBFeature_key>mRNA</GBFeature_key>
          <GBFeature_intervals><GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to></GBInterval></GBFeature_intervals>
          <GBFeature_quals><GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier><GBQualifier><GBQualifier_name>transcript_id</GBQualifier_name><GBQualifier_value>XM_MATCH.1</GBQualifier_value></GBQualifier><GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>example protein</GBQualifier_value></GBQualifier></GBFeature_quals>
        </GBFeature>
        <GBFeature><GBFeature_key>CDS</GBFeature_key>
          <GBFeature_intervals><GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to></GBInterval></GBFeature_intervals>
          <GBFeature_quals><GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier><GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>example protein</GBQualifier_value></GBQualifier></GBFeature_quals>
        </GBFeature>
      </GBSeq_feature-table></GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return organismSummary;
      if (params.get('db') === 'taxonomy') {
        return `<TaxaSet><Taxon><TaxId>9606</TaxId><LineageEx>
          <Taxon><ScientificName>Mammalia</ScientificName><Rank>class</Rank></Taxon>
          <Taxon><ScientificName>Primates</ScientificName><Rank>order</Rank></Taxon>
        </LineageEx></Taxon></TaxaSet>`;
      }
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('7157', 'TP53');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.records[0]).toMatchObject({
      transcriptAccession: 'XM_MATCH.1',
    });
    // The feature boundary 11..20 splits the 19070 bp gene range into
    // one-based inclusive segments.
    expect(result.data.lines).toEqual([
      'Mammalia_Primates_Homo_sapiens_TP531\t1\t10\tCDS',
      'Mammalia_Primates_Homo_sapiens_TP531\t11\t20\tCDS',
      'Mammalia_Primates_Homo_sapiens_TP531\t21\t19070\tCDS',
    ]);
  });

  it('preserves CDS rows and reports taxonomy lookup failures as warnings', async () => {
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return geneSummary;
      if (params.get('db') === 'taxonomy') {
        throw new AxiosError(
          'taxonomy unavailable',
          'ERR_BAD_RESPONSE',
          undefined,
          undefined,
          {
            status: 503,
            statusText: 'Unavailable',
            headers: {},
            config: {} as never,
            data: '',
          },
        );
      }
      return `<?xml version="1.0"?><GBSet><GBSeq>
        <GBSeq_locus>NC_TEST</GBSeq_locus><GBSeq_length>100</GBSeq_length>
        <GBSeq_definition>Homo sapiens example scaffold</GBSeq_definition>
        <GBSeq_accession-version>NC_000017.11</GBSeq_accession-version>
        <GBSeq_feature-table>
          <GBFeature><GBFeature_key>mRNA</GBFeature_key>
            <GBFeature_intervals><GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to></GBInterval></GBFeature_intervals>
            <GBFeature_quals><GBQualifier><GBQualifier_name>transcript_id</GBQualifier_name><GBQualifier_value>NM_TEST.1</GBQualifier_value></GBQualifier><GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier></GBFeature_quals>
          </GBFeature>
          <GBFeature><GBFeature_key>CDS</GBFeature_key>
            <GBFeature_intervals><GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to></GBInterval></GBFeature_intervals>
            <GBFeature_quals><GBQualifier><GBQualifier_name>transcript_id</GBQualifier_name><GBQualifier_value>NM_TEST.1</GBQualifier_value></GBQualifier><GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier></GBFeature_quals>
          </GBFeature>
        </GBSeq_feature-table></GBSeq></GBSet>`;
    });

    const result = await database.getGeneCdsBed('7157', 'TP53');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.records[0]).toMatchObject({ feature: 'CDS' });
    expect(result.data.lines).toEqual([
      'Homo_sapiens_TP531\t1\t10\tCDS',
      'Homo_sapiens_TP531\t11\t20\tCDS',
      'Homo_sapiens_TP531\t21\t19070\tCDS',
    ]);
    expect(result.metadata.warnings?.[0]).toContain(
      'taxonomy lookup failed (HTTP_ERROR)',
    );
  });

  it('uses Entrez Gene XML location and CDS-only annotations for prokaryotic genes', async () => {
    const summary = {
      header: { type: 'esummary' },
      result: {
        uids: ['97617204'],
        '97617204': {
          uid: '97617204',
          name: 'comC',
          description: 'L-sulfolactate dehydrogenase',
          organism: {
            scientificname: 'Methanobrevibacter acididurans',
            taxid: 120963,
          },
          genomicinfo: [],
        },
      },
    };
    const geneXml = `<?xml version="1.0"?><Entrezgene-Set><Entrezgene>
      <Entrezgene_type value="protein-coding">6</Entrezgene_type>
      <Entrezgene_locus><Gene-commentary>
        <Gene-commentary_type value="genomic">1</Gene-commentary_type>
        <Gene-commentary_accession>NZ_CP166991</Gene-commentary_accession>
        <Gene-commentary_version>1</Gene-commentary_version>
        <Gene-commentary_seqs><Seq-loc><Seq-loc_int><Seq-interval>
          <Seq-interval_from>170993</Seq-interval_from>
          <Seq-interval_to>172015</Seq-interval_to>
          <Seq-interval_strand><Na-strand value="minus"/></Seq-interval_strand>
        </Seq-interval></Seq-loc_int></Seq-loc></Gene-commentary_seqs>
      </Gene-commentary></Entrezgene_locus>
    </Entrezgene></Entrezgene-Set>`;
    const taxonomy = `<?xml version="1.0"?><TaxaSet><Taxon>
      <TaxId>120963</TaxId><ScientificName>Methanobrevibacter acididurans</ScientificName>
      <LineageEx>
        <Taxon><ScientificName>Methanobacteria</ScientificName><Rank>class</Rank></Taxon>
        <Taxon><ScientificName>Methanobacteriales</ScientificName><Rank>order</Rank></Taxon>
      </LineageEx>
    </Taxon></TaxaSet>`;
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NZ_CP166991</GBSeq_locus><GBSeq_length>1023</GBSeq_length>
      <GBSeq_moltype>DNA</GBSeq_moltype>
      <GBSeq_definition>Methanobrevibacter acididurans chromosome</GBSeq_definition>
      <GBSeq_accession-version>NZ_CP166991.1</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(1023)}</GBSeq_sequence>
      <GBSeq_feature-table>
        <GBFeature><GBFeature_key>gene</GBFeature_key>
          <GBFeature_location>complement(1..1023)</GBFeature_location>
          <GBFeature_quals>
            <GBQualifier><GBQualifier_name>gene</GBQualifier_name><GBQualifier_value>comC</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:97617204</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
        <GBFeature><GBFeature_key>CDS</GBFeature_key>
          <GBFeature_location>complement(1..1023)</GBFeature_location>
          <GBFeature_intervals><GBInterval>
            <GBInterval_from>1</GBInterval_from><GBInterval_to>1023</GBInterval_to>
            <GBInterval_accession>NZ_CP166991.1</GBInterval_accession>
          </GBInterval></GBFeature_intervals>
          <GBFeature_quals>
            <GBQualifier><GBQualifier_name>gene</GBQualifier_name><GBQualifier_value>comC</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>L-sulfolactate dehydrogenase</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>protein_id</GBQualifier_name><GBQualifier_value>WP_409198425.1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:97617204</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
      </GBSeq_feature-table>
    </GBSeq></GBSet>`;
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') {
        return params.get('retmode') === 'xml' ? geneXml : summary;
      }
      if (params.get('db') === 'taxonomy') return taxonomy;
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('97617204', 'ComC');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.records).toEqual([
      expect.objectContaining({
        chrom: 'NZ_CP166991.1',
        chromStart: 170993,
        chromEnd: 172016,
        strand: '-',
        blockCount: 1,
        blockSizes: [1023],
        blockStarts: [0],
        transcriptAccession: 'WP_409198425.1',
      }),
    ]);
    expect(result.data.lines).toEqual([
      'Methanobacteria_Methanobacteriales_Methanobrevibacter_acididurans_ComC1\t1\t1023\tCDS',
    ]);
    expect(result.metadata.warnings).toBeUndefined();
    expect(
      requests.some(
        ({ params }) =>
          params.get('db') === 'gene' && params.get('retmode') === 'xml',
      ),
    ).toBe(true);
  });

  it('matches a CDS to its containing mRNA when transcript IDs and products differ', async () => {
    const taxonomy = `<TaxaSet><Taxon><TaxId>9606</TaxId><LineageEx>
      <Taxon><ScientificName>Mammalia</ScientificName><Rank>class</Rank></Taxon>
      <Taxon><ScientificName>Primates</ScientificName><Rank>order</Rank></Taxon>
    </LineageEx></Taxon></TaxaSet>`;
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NC_TEST</GBSeq_locus><GBSeq_length>100</GBSeq_length>
      <GBSeq_definition>Homo sapiens example scaffold</GBSeq_definition>
      <GBSeq_accession-version>NC_000017.11</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(100)}</GBSeq_sequence>
      <GBSeq_feature-table>
        <GBFeature><GBFeature_key>mRNA</GBFeature_key>
          <GBFeature_intervals>
            <GBInterval><GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to></GBInterval>
            <GBInterval><GBInterval_from>41</GBInterval_from><GBInterval_to>50</GBInterval_to></GBInterval>
          </GBFeature_intervals>
          <GBFeature_quals>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>uncharacterized oxidoreductase YjmC-like</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
        <GBFeature><GBFeature_key>CDS</GBFeature_key>
          <GBFeature_intervals>
            <GBInterval><GBInterval_from>15</GBInterval_from><GBInterval_to>20</GBInterval_to></GBInterval>
            <GBInterval><GBInterval_from>41</GBInterval_from><GBInterval_to>45</GBInterval_to></GBInterval>
          </GBFeature_intervals>
          <GBFeature_quals>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>LOW QUALITY PROTEIN: different product</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
      </GBSeq_feature-table>
    </GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return geneSummary;
      if (params.get('db') === 'taxonomy') return taxonomy;
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('7157', 'YjmC');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.records).toHaveLength(1);
    expect(result.data.lines).toEqual([
      'Mammalia_Primates_Homo_sapiens_YjmC1\t1\t10\tCDS',
      'Mammalia_Primates_Homo_sapiens_YjmC1\t11\t14\tUTR',
      'Mammalia_Primates_Homo_sapiens_YjmC1\t15\t20\tCDS',
      'Mammalia_Primates_Homo_sapiens_YjmC1\t21\t40\tCDS',
      'Mammalia_Primates_Homo_sapiens_YjmC1\t41\t45\tCDS',
      'Mammalia_Primates_Homo_sapiens_YjmC1\t46\t50\tUTR',
      'Mammalia_Primates_Homo_sapiens_YjmC1\t51\t19070\tCDS',
    ]);
  });

  it('reports when a genomic region has no matching mRNA or CDS features', async () => {
    const genomicRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NW_TEST</GBSeq_locus><GBSeq_length>100</GBSeq_length>
      <GBSeq_definition>Homo sapiens example scaffold</GBSeq_definition>
      <GBSeq_accession-version>NC_000017.11</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(100)}</GBSeq_sequence>
      <GBSeq_feature-table>
        <GBFeature><GBFeature_key>gene</GBFeature_key>
          <GBFeature_intervals><GBInterval>
            <GBInterval_from>11</GBInterval_from><GBInterval_to>20</GBInterval_to>
          </GBInterval></GBFeature_intervals>
          <GBFeature_quals>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
      </GBSeq_feature-table>
    </GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return geneSummary;
      if (params.get('db') === 'taxonomy') {
        return `<TaxaSet><Taxon><TaxId>9606</TaxId><LineageEx>
          <Taxon><ScientificName>Mammalia</ScientificName><Rank>class</Rank></Taxon>
          <Taxon><ScientificName>Primates</ScientificName><Rank>order</Rank></Taxon>
        </LineageEx></Taxon></TaxaSet>`;
      }
      return genomicRecord;
    });

    const result = await database.getGeneCdsBed('7157', 'TP53');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.records).toEqual([]);
    expect(result.data.lines).toEqual([]);
    expect(result.metadata.warnings).toContain(
      'No matching genomic mRNA or CDS features were available for this gene.',
    );
  });

  it('normalizes reverse-strand intervals and does not duplicate repeated CDS annotations', async () => {
    const reverseSummary = structuredClone(geneSummary);
    reverseSummary.result['7157']!.organism = {
      scientificname: 'Hemibagrus wyckioides',
      commonname: '',
      taxid: 337641,
    };
    reverseSummary.result['7157']!.genomicinfo = [
      {
        chrloc: 'LG14',
        chraccver: 'NC_080723.1',
        chrstart: 9_799_719,
        chrstop: 9_785_129,
        exoncount: 13,
      },
    ];
    const reverseRecord = `<?xml version="1.0"?><GBSet><GBSeq>
      <GBSeq_locus>NC_TEST</GBSeq_locus><GBSeq_length>100</GBSeq_length>
      <GBSeq_moltype>DNA</GBSeq_moltype><GBSeq_definition>Hemibagrus wyckioides scaffold</GBSeq_definition>
      <GBSeq_primary-accession>NC_TEST</GBSeq_primary-accession><GBSeq_accession-version>NC_080723.1</GBSeq_accession-version>
      <GBSeq_sequence>${'A'.repeat(100)}</GBSeq_sequence><GBSeq_feature-table>
        <GBFeature><GBFeature_key>mRNA</GBFeature_key><GBFeature_location>complement(join(81..100,41..60,1..20))</GBFeature_location>
          <GBFeature_intervals><GBInterval><GBInterval_from>100</GBInterval_from><GBInterval_to>81</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>60</GBInterval_from><GBInterval_to>41</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>20</GBInterval_from><GBInterval_to>1</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
          </GBFeature_intervals><GBFeature_quals>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>YjmC transcript variant X1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>transcript_id</GBQualifier_name><GBQualifier_value>XM_REVERSE.1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
        <GBFeature><GBFeature_key>CDS</GBFeature_key><GBFeature_location>complement(join(86..95,46..55,6..15))</GBFeature_location>
          <GBFeature_intervals><GBInterval><GBInterval_from>95</GBInterval_from><GBInterval_to>86</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>55</GBInterval_from><GBInterval_to>46</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>15</GBInterval_from><GBInterval_to>6</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
          </GBFeature_intervals><GBFeature_quals>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>YjmC isoform X1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
        <GBFeature><GBFeature_key>CDS</GBFeature_key><GBFeature_location>complement(join(86..95,46..55,6..15))</GBFeature_location>
          <GBFeature_intervals><GBInterval><GBInterval_from>95</GBInterval_from><GBInterval_to>86</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>55</GBInterval_from><GBInterval_to>46</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
            <GBInterval><GBInterval_from>15</GBInterval_from><GBInterval_to>6</GBInterval_to><GBInterval_accession>NC_080723.1</GBInterval_accession></GBInterval>
          </GBFeature_intervals><GBFeature_quals>
            <GBQualifier><GBQualifier_name>product</GBQualifier_name><GBQualifier_value>YjmC isoform X1</GBQualifier_value></GBQualifier>
            <GBQualifier><GBQualifier_name>db_xref</GBQualifier_name><GBQualifier_value>GeneID:7157</GBQualifier_value></GBQualifier>
          </GBFeature_quals>
        </GBFeature>
      </GBSeq_feature-table></GBSeq></GBSet>`;
    const { database } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return reverseSummary;
      if (params.get('db') === 'taxonomy') {
        return `<TaxaSet><Taxon><TaxId>337641</TaxId><LineageEx>
          <Taxon><ScientificName>Actinopteri</ScientificName><Rank>class</Rank></Taxon>
          <Taxon><ScientificName>Siluriformes</ScientificName><Rank>order</Rank></Taxon>
        </LineageEx></Taxon></TaxaSet>`;
      }
      return reverseRecord;
    });

    const result = await database.getGeneCdsBed('7157', 'YjmC');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.records).toHaveLength(1);
    expect(result.data.lines).toEqual([
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t1\t5\tUTR',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t6\t15\tCDS',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t16\t20\tUTR',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t21\t40\tCDS',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t41\t45\tUTR',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t46\t55\tCDS',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t56\t60\tUTR',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t61\t80\tCDS',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t81\t85\tUTR',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t86\t95\tCDS',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t96\t100\tUTR',
      'Actinopteri_Siluriformes_Hemibagrus_wyckioides_YjmC1\t101\t14591\tCDS',
    ]);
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
      maxRetries: 0,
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
    expect(requests).toHaveLength(3);
    expect(delays).toEqual([500, 1000]);
  });

  it('reuses and coalesces gene summary requests', async () => {
    const { database, requests } = makeDatabase(() => geneSummary);
    const results = await Promise.all([
      database.getGeneInfo('7157'),
      database.getGeneInfo('7157'),
    ]);

    expect(results.every((result) => result.ok)).toBe(true);
    expect(
      requests.filter(({ params }) => params.get('db') === 'gene'),
    ).toHaveLength(1);

    await database.getGeneInfo('7157');
    expect(
      requests.filter(({ params }) => params.get('db') === 'gene'),
    ).toHaveLength(1);
  });

  it('reuses and coalesces taxonomy requests', async () => {
    const taxonomy = `<TaxaSet><Taxon><TaxId>9606</TaxId><LineageEx>
      <Taxon><ScientificName>Mammalia</ScientificName><Rank>class</Rank></Taxon>
      <Taxon><ScientificName>Primates</ScientificName><Rank>order</Rank></Taxon>
    </LineageEx></Taxon></TaxaSet>`;
    const { database, requests } = makeDatabase(() => taxonomy);
    const results = await Promise.all([
      database.getTaxonomy(9606),
      database.getTaxonomy(9606),
    ]);

    expect(results[0]).toEqual(results[1]);
    expect(
      requests.filter(({ params }) => params.get('db') === 'taxonomy'),
    ).toHaveLength(1);
    await database.getTaxonomy(9606);
    expect(
      requests.filter(({ params }) => params.get('db') === 'taxonomy'),
    ).toHaveLength(1);
  });

  it('exports BED and reverse-strand FASTA with a single genomic request', async () => {
    const summary = {
      result: {
        uids: ['7157'],
        '7157': {
          ...geneSummary.result['7157'],
          genomicinfo: [
            { chraccver: 'NC_000017.11', chrstart: 103, chrstop: 100 },
          ],
        },
      },
    };
    const genomic = `<GBSet><GBSeq>
      <GBSeq_accession-version>NC_000017.11</GBSeq_accession-version>
      <GBSeq_sequence>acgr</GBSeq_sequence>
    </GBSeq></GBSet>`;
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return summary;
      if (params.get('db') === 'taxonomy')
        return '<TaxaSet><Taxon><TaxId>9606</TaxId></Taxon></TaxaSet>';
      return genomic;
    });

    const result = await database.getGeneBedAndFasta({
      geneId: '7157',
      geneNumber: 2,
    });

    expect(result.bed.ok).toBe(true);
    expect(result.fasta).toMatchObject({
      ok: true,
      data: { sequence: 'YCGT', moleculeType: 'genomic DNA' },
    });
    expect(requests.map(({ params }) => params.get('db'))).toEqual([
      'gene',
      'nuccore',
      'taxonomy',
    ]);
    expect(requests[1]?.params.get('strand')).toBe('1');
  });

  it('falls back to FASTA when genomic annotations cannot be parsed', async () => {
    const { database, requests } = makeDatabase((_url, params) => {
      if (params.get('db') === 'gene') return geneSummary;
      if (params.get('db') === 'taxonomy')
        return '<TaxaSet><Taxon><TaxId>9606</TaxId></Taxon></TaxaSet>';
      return params.get('rettype') === 'fasta'
        ? '>NC_000017.11\nACGT'
        : '<invalid/>';
    });

    const result = await database.getGeneBedAndFasta({ geneId: '7157' });

    expect(result.bed).toMatchObject({
      ok: false,
      error: { code: 'INVALID_UPSTREAM_PAYLOAD' },
    });
    expect(result.fasta).toMatchObject({
      ok: true,
      data: { sequence: 'ACGT' },
    });
    expect(
      requests
        .find(({ params }) => params.get('rettype') === 'fasta')
        ?.params.get('strand'),
    ).toBe('2');
  });

  it('batches distinct summaries and preserves input order and per-item failures', async () => {
    const { database, requests } = makeDatabase(() => ({
      result: { uids: [] },
    }));

    const results = await database.getGenesBedAndFasta([
      { geneId: '2' },
      { geneId: '' },
      { geneId: '1' },
    ]);

    expect(requests[0]?.params.get('id')).toBe('2,1');
    expect(results.map(({ bed }) => (bed.ok ? null : bed.error.code))).toEqual([
      'NOT_FOUND',
      'INVALID_INPUT',
      'NOT_FOUND',
    ]);
  });

  it('waits for Retry-After before retrying a throttled request', async () => {
    let now = 0;
    const starts: number[] = [];
    const adapter: AxiosAdapter = async (config) => {
      starts.push(now);
      const response = {
        data: geneSummary,
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
      if (starts.length === 1) {
        throw new AxiosError('Rate limited', undefined, config, undefined, {
          ...response,
          status: 429,
          headers: { 'retry-after': '2' },
        });
      }
      return response;
    };
    const database = new NcbiGeneDatabase({
      client: axios.create({ adapter }),
      scheduler: {
        sleep: async (milliseconds) => {
          now += milliseconds;
        },
      },
      now: () => now,
    });

    expect((await database.getGeneInfo('7157')).ok).toBe(true);
    expect(starts).toEqual([0, 2000]);
  });
});
