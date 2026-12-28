import axios, { type AxiosAdapter } from 'axios';
import { describe, expect, it } from 'vitest';
import { EbiGeneAlignmentService } from '../src/index.js';
import type { SequenceRecord } from '../src/index.js';

const sequences: SequenceRecord[] = [
  {
    accession: 'seq1',
    title: 'seq1 Example one',
    sequence: 'ATGATG',
    moleculeType: 'genomic DNA',
    length: 6,
    fasta: '>seq1 Example one\nATGATG',
  },
  {
    accession: 'seq2',
    title: 'seq2 Example two',
    sequence: 'ATGCTG',
    moleculeType: 'genomic DNA',
    length: 6,
    fasta: '>seq2 Example two\nATGCTG',
  },
];

describe('EbiGeneAlignmentService', () => {
  it('submits MAFFT with the selected L-INS-i algorithm parameters', async () => {
    let submission: URLSearchParams | undefined;
    const service = new EbiGeneAlignmentService({
      email: 'test@example.org',
      algorithm: 'linsi',
      client: axios.create({
        adapter: async (config) => {
          submission = new URLSearchParams(String(config.data));
          return {
            data: 'mafft-linsi-job',
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
          };
        },
      }),
    });

    const result = await service.startAlignment(sequences);

    expect(result.ok).toBe(true);
    expect(submission?.get('ffts')).toBe('localpair');
    expect(submission?.get('maxiterate')).toBe('100');
    expect(submission?.get('stype')).toBe('dna');
  });

  it('runs MAFFT then Simple Phylogeny and returns FASTA and Newick results', async () => {
    const requests: string[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const url = config.url ?? '';
      requests.push(url);
      let data: string;
      if (url.endsWith('/mafft/run/')) data = 'mafft-job';
      else if (url.endsWith('/simple_phylogeny/run/')) data = 'tree-job';
      else if (url.endsWith('/mafft/status/mafft-job')) data = 'FINISHED';
      else if (url.endsWith('/simple_phylogeny/status/tree-job'))
        data = 'FINISHED';
      else if (url.endsWith('/mafft/resulttypes/mafft-job')) {
        data =
          '<resultTypes><type><identifier>out</identifier><label>FASTA alignment</label></type></resultTypes>';
      } else if (url.endsWith('/simple_phylogeny/resulttypes/tree-job')) {
        data =
          '<resultTypes><type><identifier>tree</identifier><label>PHYLIP tree</label></type></resultTypes>';
      } else if (url.endsWith('/mafft/result/mafft-job/out')) {
        data = '>seq1\nATGATG\n>seq2\nATGCTG\n';
      } else if (url.endsWith('/simple_phylogeny/result/tree-job/tree')) {
        data = '(seq1:0.1,seq2:0.1);';
      } else {
        throw new Error(`Unexpected EBI request: ${url}`);
      }
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    const service = new EbiGeneAlignmentService({
      email: 'test@example.org',
      baseUrl: 'https://ebi.test',
      client: axios.create({ adapter }),
    });

    const started = await service.startAlignment(sequences);
    expect(started).toMatchObject({
      ok: true,
      data: { alignmentJobId: 'mafft-job', stage: 'alignment' },
    });
    if (!started.ok) return;
    const jobId = started.data.jobId;

    const aligned = await service.getStatus(jobId);
    expect(aligned).toMatchObject({
      ok: true,
      data: { stage: 'tree', status: 'queued', alignmentJobId: 'mafft-job' },
    });
    const fasta = await service.getResult(jobId, 'fasta');
    expect(fasta).toMatchObject({
      ok: true,
      data: { format: 'fasta', content: '>seq1\nATGATG\n>seq2\nATGCTG\n' },
    });

    const completed = await service.getStatus(jobId);
    expect(completed).toMatchObject({
      ok: true,
      data: { stage: 'complete', status: 'completed' },
    });
    const tree = await service.getResult(jobId, 'newick');
    expect(tree).toMatchObject({
      ok: true,
      data: { format: 'newick', content: '(seq1:0.1,seq2:0.1);' },
    });
    expect(requests).toContain('https://ebi.test/mafft/run/');
    expect(requests).toContain('https://ebi.test/simple_phylogeny/run/');
  });

  it('can finish after MAFFT without submitting a Simple Phylogeny job', async () => {
    const requests: string[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const url = config.url ?? '';
      requests.push(url);
      let data: string;
      if (url.endsWith('/mafft/run/')) data = 'mafft-only-job';
      else if (url.endsWith('/mafft/status/mafft-only-job')) data = 'FINISHED';
      else if (url.endsWith('/mafft/resulttypes/mafft-only-job')) {
        data =
          '<resultTypes><type><identifier>out</identifier><label>FASTA alignment</label></type></resultTypes>';
      } else if (url.endsWith('/mafft/result/mafft-only-job/out')) {
        data = '>seq1\nATGATG\n>seq2\nATGCTG\n';
      } else {
        throw new Error(`Unexpected EBI request: ${url}`);
      }
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    const service = new EbiGeneAlignmentService({
      email: 'test@example.org',
      baseUrl: 'https://ebi.test',
      buildTree: false,
      client: axios.create({ adapter }),
    });

    const started = await service.startAlignment(sequences);
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const completed = await service.getStatus(started.data.jobId);
    expect(completed).toMatchObject({
      ok: true,
      data: { stage: 'complete', status: 'completed' },
    });
    expect(await service.getResult(started.data.jobId, 'fasta')).toMatchObject({
      ok: true,
      data: { format: 'fasta', content: '>seq1\nATGATG\n>seq2\nATGCTG\n' },
    });
    expect(requests).not.toContain('https://ebi.test/simple_phylogeny/run/');
  });

  it('rejects duplicate sequence identifiers before submitting to EBI', async () => {
    const service = new EbiGeneAlignmentService({
      email: 'test@example.org',
      client: axios.create({
        adapter: async () => {
          throw new Error('unexpected request');
        },
      }),
    });
    const duplicate = sequences.map((record) => ({
      ...record,
      title: 'same id',
    }));

    expect(await service.startAlignment(duplicate)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
  });

  it('removes gap-containing columns when the Simple Phylogeny input exceeds 1 MB', async () => {
    const bases = 'A'.repeat(230_000);
    const gappedAlignment = `${bases}${'-'.repeat(40_000)}`;
    let treeSubmission: URLSearchParams | undefined;
    const adapter: AxiosAdapter = async (config) => {
      const url = config.url ?? '';
      let data: string;
      if (url.endsWith('/mafft/run/')) data = 'mafft-large';
      else if (url.endsWith('/simple_phylogeny/run/')) {
        treeSubmission = new URLSearchParams(String(config.data));
        data = 'tree-large';
      } else if (url.endsWith('/mafft/status/mafft-large')) data = 'FINISHED';
      else if (url.endsWith('/mafft/resulttypes/mafft-large')) {
        data =
          '<resultTypes><type><identifier>out</identifier><label>FASTA alignment</label></type></resultTypes>';
      } else if (url.endsWith('/mafft/result/mafft-large/out')) {
        data = Array.from(
          { length: 4 },
          (_, index) => `>input-${index + 1}\n${gappedAlignment}`,
        ).join('\n');
      } else {
        throw new Error(`Unexpected EBI request: ${url}`);
      }
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    const service = new EbiGeneAlignmentService({
      email: 'test@example.org',
      baseUrl: 'https://ebi.test',
      client: axios.create({ adapter }),
    });
    const input = Array.from({ length: 4 }, (_, index) => ({
      accession: `large-${index + 1}`,
      sequence: bases,
      moleculeType: 'genomic DNA' as const,
      length: bases.length,
      fasta: `>large-${index + 1}\n${bases}`,
    }));

    const started = await service.startAlignment(input);
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const status = await service.getStatus(started.data.jobId);
    expect(status).toMatchObject({
      ok: true,
      data: {
        stage: 'tree',
        status: 'queued',
        message: expect.stringContaining('удалено 40000 столбцов с гэпами'),
      },
    });
    expect(treeSubmission?.get('tossgaps')).toBe('true');
    expect(
      Buffer.byteLength(treeSubmission?.get('sequence') ?? '', 'utf8'),
    ).toBeLessThanOrEqual(1_000_000);
    expect(treeSubmission?.get('sequence')).not.toContain('-');
  });
});
