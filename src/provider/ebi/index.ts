import axios, { type AxiosInstance } from 'axios';
import { XMLParser } from 'fast-xml-parser';
import { GeneAlignmentService } from '../../core/GeneAlignment/index.js';
import {
  failure,
  success,
  type ApiResult,
} from '../../core/GeneDatabase/result.js';
import type {
  AlignmentFormat,
  AlignmentResult,
} from '../../types/alignment.js';
import type { SequenceRecord } from '../../types/sequence.js';
import type {
  GeneAlignmentJob,
  GeneAlignmentState,
} from '../../core/GeneAlignment/types.js';
import type {
  EbiGeneAlignmentOptions,
  EbiJob,
  EbiMafftAlgorithm,
  EbiResultType,
} from './types.js';

const DEFAULT_BASE_URL = 'https://www.ebi.ac.uk/Tools/services/rest';
const DEFAULT_TIMEOUT_MS = 30_000;
const SIMPLE_PHYLOGENY_MAX_INPUT_BYTES = 1_000_000;
const textEncoder = new TextEncoder();
const ACTIVE_REMOTE_STATUSES = new Set(['QUEUED', 'RUNNING', 'PENDING']);
const resultTypesParser = new XMLParser({
  ignoreAttributes: false,
  isArray: (name) => name === 'type',
});

export type { EbiGeneAlignmentOptions, EbiMafftAlgorithm } from './types.js';

/** EMBL-EBI MAFFT alignment followed by Simple Phylogeny tree construction. */
export class EbiGeneAlignmentService extends GeneAlignmentService {
  private readonly client: AxiosInstance;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly jobs = new Map<string, EbiJob>();
  private requestCounter = 0;

  constructor(private readonly options: EbiGeneAlignmentOptions) {
    super();
    if (!options.email.trim()) {
      throw new TypeError('A valid email address is required by EMBL-EBI.');
    }
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.client = options.client ?? axios.create();
  }

  async startAlignment(
    sequences: SequenceRecord[],
  ): Promise<ApiResult<GeneAlignmentJob>> {
    const requestId = this.nextRequestId();
    const fasta = this.toFasta(sequences);
    if (!fasta.ok) return fasta;

    try {
      const remoteId = await this.submit('mafft', {
        email: this.options.email,
        sequence: fasta.data,
        stype: this.options.sequenceType ?? 'dna',
        format: 'fasta',
        ...mafftAlgorithmParameters(this.options.algorithm ?? 'default'),
      });
      const job: EbiJob = {
        id: this.createLocalJobId(),
        stage: 'alignment',
        alignment: remoteId,
        status: 'queued',
      };
      this.jobs.set(job.id, job);
      return success(this.toState(job), {
        provider: 'ebi',
        requestId,
        warnings: [
          'EMBL-EBI does not expose a job cancellation endpoint; stopping only prevents further polling by this service.',
        ],
      });
    } catch (error) {
      return this.toFailure(error, requestId);
    }
  }

  async getStatus(jobId: string): Promise<ApiResult<GeneAlignmentState>> {
    const requestId = this.nextRequestId();
    const job = this.jobs.get(jobId);
    if (!job) return this.notFound(jobId, requestId);
    if (job.status === 'cancelled' || job.status === 'failed') {
      return success(this.toState(job), { provider: 'ebi', requestId });
    }

    try {
      await this.refreshJob(job);
      return success(this.toState(job), { provider: 'ebi', requestId });
    } catch (error) {
      if (this.isTerminalRemoteError(error)) {
        job.status = 'failed';
        const failureResult = this.toFailure(error, requestId);
        job.message = failureResult.ok
          ? 'EMBL-EBI job failed.'
          : failureResult.error.message;
        return success(this.toState(job), { provider: 'ebi', requestId });
      }
      return this.toFailure(error, requestId);
    }
  }

  async getResult(
    jobId: string,
    format: AlignmentFormat,
  ): Promise<ApiResult<AlignmentResult>> {
    const requestId = this.nextRequestId();
    const job = this.jobs.get(jobId);
    if (!job) return this.notFound(jobId, requestId);
    if (format === 'fasta' && job.alignment) {
      try {
        const content = await this.fetchResult(job.alignment, 'fasta');
        return success({ format, content }, { provider: 'ebi', requestId });
      } catch (error) {
        return this.toFailure(error, requestId);
      }
    }
    if (job.status === 'cancelled') {
      return failure(
        'INVALID_INPUT',
        'This alignment job was stopped by the client.',
        'ebi',
        requestId,
      );
    }
    if (job.status === 'failed' && format === 'newick') {
      return failure(
        'HTTP_ERROR',
        job.message ?? 'The alignment job failed.',
        'ebi',
        requestId,
      );
    }

    try {
      await this.refreshJob(job);
      if (format === 'newick' && job.tree && job.status === 'completed') {
        const content = await this.fetchResult(job.tree, 'newick');
        return success({ format, content }, { provider: 'ebi', requestId });
      }
      return failure(
        'INVALID_INPUT',
        format === 'newick'
          ? 'The phylogenetic tree is not ready yet.'
          : 'The sequence alignment is not ready yet.',
        'ebi',
        requestId,
      );
    } catch (error) {
      if (this.isTerminalRemoteError(error)) {
        job.status = 'failed';
        const failureResult = this.toFailure(error, requestId);
        job.message = failureResult.ok
          ? 'EMBL-EBI job failed.'
          : failureResult.error.message;
      }
      return this.toFailure(error, requestId);
    }
  }

  async stop(jobId: string): Promise<ApiResult<GeneAlignmentState>> {
    const requestId = this.nextRequestId();
    const job = this.jobs.get(jobId);
    if (!job) return this.notFound(jobId, requestId);
    if (job.status !== 'completed' && job.status !== 'failed') {
      job.status = 'cancelled';
      job.message =
        'Polling stopped locally. The remote EMBL-EBI job may continue running.';
    }
    return success(this.toState(job), {
      provider: 'ebi',
      requestId,
      warnings: [
        'The remote EMBL-EBI job cannot be cancelled through the available API.',
      ],
    });
  }

  private async refreshJob(job: EbiJob): Promise<void> {
    if (
      job.status === 'cancelled' ||
      job.status === 'failed' ||
      job.status === 'completed'
    ) {
      return;
    }
    if (job.transition) return job.transition;

    const transition = this.updateJob(job);
    job.transition = transition;
    try {
      await transition;
    } finally {
      delete job.transition;
    }
  }

  private async updateJob(job: EbiJob): Promise<void> {
    const remoteId = job.stage === 'alignment' ? job.alignment : job.tree;
    if (!remoteId) throw new Error('The remote job identifier is missing.');
    const tool = job.stage === 'alignment' ? 'mafft' : 'simple_phylogeny';
    const status = (await this.getText(`${tool}/status/${remoteId}`)).trim();
    if (this.isCancelled(job)) return;
    if (job.stage === 'tree') {
      this.setRemoteStatus(job, status);
      return;
    }
    if (ACTIVE_REMOTE_STATUSES.has(status)) {
      job.status =
        status === 'QUEUED' || status === 'PENDING' ? 'queued' : 'running';
      return;
    }
    if (status !== 'FINISHED') {
      throw new Error(`MAFFT job ended with status '${status}'.`);
    }

    const alignment = await this.fetchResult(remoteId, 'fasta');
    if (this.isCancelled(job)) return;
    if (this.options.buildTree === false) {
      job.status = 'completed';
      return;
    }
    job.stage = 'tree';
    job.status = 'running';
    const phylogenyInput = this.preparePhylogenyInput(alignment);
    const treeId = await this.submit('simple_phylogeny', {
      email: this.options.email,
      sequence: phylogenyInput.fasta,
      tree: 'phylip',
      clustering: 'Neighbour-joining',
      ...(phylogenyInput.filteredColumns ? { tossgaps: 'true' } : {}),
    });
    if (this.isCancelled(job)) return;
    job.tree = treeId;
    job.status = 'queued';
    if (phylogenyInput.filteredColumns) {
      const removedGapColumns =
        phylogenyInput.alignmentLength - phylogenyInput.ungappedColumns;
      const samplingMessage = phylogenyInput.sampledColumns
        ? `из ${phylogenyInput.ungappedColumns} безгэповых столбцов равномерно выбрано `
        : '';
      job.message =
        `Для построения дерева удалено ${removedGapColumns} столбцов с гэпами; ` +
        `${samplingMessage}используется ${phylogenyInput.retainedColumns} из ` +
        `${phylogenyInput.alignmentLength} столбцов. Полное выравнивание FASTA сохранено.`;
    }
  }

  private setRemoteStatus(job: EbiJob, status: string): void {
    if (ACTIVE_REMOTE_STATUSES.has(status)) {
      job.status =
        status === 'QUEUED' || status === 'PENDING' ? 'queued' : 'running';
    } else if (status === 'FINISHED') {
      job.status = 'completed';
    } else {
      throw new Error(`Simple Phylogeny job ended with status '${status}'.`);
    }
  }

  private preparePhylogenyInput(alignment: string) {
    const records = alignment
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .reduce<Array<{ id: string; sequence: string }>>((parsed, line) => {
        if (line.startsWith('>')) {
          parsed.push({
            id: `seq${String(parsed.length + 1).padStart(3, '0')}`,
            sequence: '',
          });
        } else {
          const record = parsed.at(-1);
          if (!record)
            throw new Error('MAFFT returned invalid FASTA alignment.');
          record.sequence += line;
        }
        return parsed;
      }, []);

    if (records.length < 2 || records.some((record) => !record.sequence)) {
      throw new Error('MAFFT returned an incomplete FASTA alignment.');
    }
    const alignmentLength = records[0]!.sequence.length;
    if (records.some((record) => record.sequence.length !== alignmentLength)) {
      throw new Error(
        'MAFFT returned sequences with inconsistent alignment lengths.',
      );
    }

    const compactFasta = (sequences: string[]) =>
      records
        .map((record, index) => `>${record.id}\n${sequences[index]}`)
        .join('\n') + '\n';
    const compactSequences = records.map((record) => record.sequence);
    const compactInput = compactFasta(compactSequences);
    if (
      byteLength(compactInput) <=
      SIMPLE_PHYLOGENY_MAX_INPUT_BYTES
    ) {
      return {
        fasta: compactInput,
        filteredColumns: false,
        sampledColumns: false,
        removedColumns: 0,
        retainedColumns: alignmentLength,
        ungappedColumns: alignmentLength,
        alignmentLength,
      };
    }

    const retainedPositions: number[] = [];
    for (let position = 0; position < alignmentLength; position += 1) {
      if (records.every((record) => record.sequence[position] !== '-')) {
        retainedPositions.push(position);
      }
    }
    if (retainedPositions.length === 0) {
      throw new Error(
        'Simple Phylogeny cannot build a tree: the alignment has no columns without gaps.',
      );
    }

    const filteredSequences = records.map((record) =>
      retainedPositions.map((position) => record.sequence[position]).join(''),
    );
    const ungappedInput = compactFasta(filteredSequences);
    const sampledColumns =
      byteLength(ungappedInput) >
      SIMPLE_PHYLOGENY_MAX_INPUT_BYTES;
    let selectedPositions = retainedPositions;
    if (sampledColumns) {
      const headersBytes = byteLength(compactFasta(records.map(() => '')));
      const maximumColumns = Math.floor(
        (SIMPLE_PHYLOGENY_MAX_INPUT_BYTES - headersBytes - 1) / records.length,
      );
      if (maximumColumns < 1) {
        throw new Error(
          "Sequence identifiers exceed Simple Phylogeny's 1 MB input limit.",
        );
      }
      const sampleSize = Math.min(maximumColumns, retainedPositions.length);
      selectedPositions = Array.from(
        { length: sampleSize },
        (_, index) =>
          retainedPositions[
            Math.floor((index * retainedPositions.length) / sampleSize)
          ]!,
      );
    }
    const preparedFasta = compactFasta(
      records.map((record) =>
        selectedPositions.map((position) => record.sequence[position]).join(''),
      ),
    );
    if (
      byteLength(preparedFasta) >
      SIMPLE_PHYLOGENY_MAX_INPUT_BYTES
    ) {
      throw new Error(
        'Could not reduce the Simple Phylogeny input below 1 MB.',
      );
    }

    return {
      fasta: preparedFasta,
      filteredColumns: true,
      sampledColumns,
      removedColumns: alignmentLength - retainedPositions.length,
      retainedColumns: selectedPositions.length,
      ungappedColumns: retainedPositions.length,
      alignmentLength,
    };
  }

  private async submit(tool: string, parameters: Record<string, string>) {
    const body = new URLSearchParams(parameters);
    const response = await this.client.post<string>(
      `${this.baseUrl}/${tool}/run/`,
      body,
      {
        timeout: this.timeoutMs,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        responseType: 'text',
        transformResponse: [(data: string) => data],
      },
    );
    const id = String(response.data).trim();
    if (!id || /\s/.test(id))
      throw new Error(`${tool} returned an invalid job ID.`);
    return id;
  }

  private async fetchResult(jobId: string, format: AlignmentFormat) {
    const response = await this.client.get<unknown>(
      `${this.baseUrl}/${format === 'fasta' ? 'mafft' : 'simple_phylogeny'}/resulttypes/${jobId}`,
      { timeout: this.timeoutMs, headers: { Accept: 'application/xml' } },
    );
    const types = this.parseResultTypes(response.data);
    const resultType = this.selectResultType(types, format);
    const result = await this.getText(
      `${format === 'fasta' ? 'mafft' : 'simple_phylogeny'}/result/${jobId}/${encodeURIComponent(resultType.identifier)}`,
    );
    if (!result.trim())
      throw new Error(`EBI returned an empty ${format} result.`);
    if (format === 'newick' && !result.trim().endsWith(';')) {
      throw new Error(
        'EBI returned a tree result that is not valid Newick text.',
      );
    }
    return result;
  }

  private async getText(path: string) {
    const response = await this.client.get<unknown>(`${this.baseUrl}/${path}`, {
      timeout: this.timeoutMs,
      responseType: 'text',
      transformResponse: [(data: string) => data],
      headers: { Accept: 'text/plain, application/xml' },
    });
    return typeof response.data === 'string'
      ? response.data
      : String(response.data);
  }

  private parseResultTypes(payload: unknown): EbiResultType[] {
    const xml = typeof payload === 'string' ? payload : String(payload);
    const parsed: unknown = resultTypesParser.parse(xml);
    const resultTypes: EbiResultType[] = [];
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const record = value as Record<string, unknown>;
      const identifier = this.stringProperty(record, 'identifier');
      if (identifier) {
        resultTypes.push({
          identifier,
          ...(this.stringProperty(record, 'label')
            ? { label: this.stringProperty(record, 'label') }
            : {}),
          ...(this.stringProperty(record, 'description')
            ? { description: this.stringProperty(record, 'description') }
            : {}),
          ...(this.stringProperty(record, 'mediaType')
            ? { mediaType: this.stringProperty(record, 'mediaType') }
            : {}),
          ...(this.stringProperty(record, 'fileSuffix')
            ? { fileSuffix: this.stringProperty(record, 'fileSuffix') }
            : {}),
        });
      }
      Object.values(record).forEach(visit);
    };
    visit(parsed);
    if (resultTypes.length === 0) {
      throw new Error('EBI returned an invalid result type list.');
    }
    return resultTypes;
  }

  private selectResultType(
    resultTypes: EbiResultType[],
    format: AlignmentFormat,
  ): EbiResultType {
    const type = resultTypes.find((candidate) => {
      const details =
        `${candidate.identifier} ${candidate.label ?? ''} ${candidate.description ?? ''} ${candidate.fileSuffix ?? ''}`.toLowerCase();
      return format === 'fasta'
        ? /fasta|pearson|alignment|^out\b/.test(details)
        : /newick|phylip|tree/.test(details);
    });
    if (!type) throw new Error(`EBI did not provide a ${format} result.`);
    return type;
  }

  private toFasta(sequences: SequenceRecord[]): ApiResult<string> {
    const requestId = this.nextRequestId();
    if (sequences.length < 2 || sequences.length > 500) {
      return failure(
        'INVALID_INPUT',
        'MAFFT requires between 2 and 500 sequences for this service.',
        'ebi',
        requestId,
      );
    }
    const records = sequences.map((record, index) => {
      const header = (
        record.title ||
        record.accession ||
        `sequence_${index + 1}`
      )
        .trim()
        .replace(/[\r\n]+/g, ' ');
      const sequence = record.sequence.replace(/\s+/g, '').toUpperCase();
      return { header, sequence };
    });
    if (records.some(({ sequence }) => !sequence)) {
      return failure(
        'INVALID_INPUT',
        'Sequences must not be empty.',
        'ebi',
        requestId,
      );
    }
    const identifiers = records.map(({ header }) =>
      header.split(/\s+/)[0]!.slice(0, 30),
    );
    if (new Set(identifiers).size !== identifiers.length) {
      return failure(
        'INVALID_INPUT',
        'Sequence identifiers must be unique (including their first 30 characters).',
        'ebi',
        requestId,
      );
    }
    const fasta =
      records
        .map(({ header, sequence }) => `>${header}\n${sequence}`)
        .join('\n') + '\n';
    if (fasta.length > 1_000_000) {
      return failure(
        'INVALID_INPUT',
        "The FASTA input exceeds EBI's 1 MB limit.",
        'ebi',
        requestId,
      );
    }
    return success(fasta, { provider: 'ebi', requestId });
  }

  private toState(job: EbiJob): GeneAlignmentState {
    const stage = job.status === 'completed' ? 'complete' : job.stage;
    return {
      jobId: job.id,
      status: job.status,
      stage,
      ...(job.alignment ? { alignmentJobId: job.alignment } : {}),
      ...(job.tree ? { treeJobId: job.tree } : {}),
      ...(job.message ? { message: job.message } : {}),
    };
  }

  private isCancelled(job: EbiJob) {
    return job.status === 'cancelled';
  }

  private notFound(jobId: string, requestId: string): ApiResult<never> {
    return failure(
      'NOT_FOUND',
      `No alignment job '${jobId}' was found.`,
      'ebi',
      requestId,
    );
  }

  private toFailure(error: unknown, requestId: string): ApiResult<never> {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      const code =
        status === 429
          ? 'RATE_LIMITED'
          : error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
            ? 'TIMEOUT'
            : status
              ? 'HTTP_ERROR'
              : 'NETWORK_ERROR';
      const responseMessage = this.responseMessage(error.response?.data);
      const message = [
        `EMBL-EBI request to '${error.config?.url ?? 'unknown endpoint'}' failed${status ? ` with HTTP ${status}` : ''}.`,
        responseMessage,
      ]
        .filter(Boolean)
        .join(' ');
      return failure(code, message, 'ebi', requestId, {
        ...(status ? { status } : {}),
      });
    }
    return failure(
      'INVALID_UPSTREAM_PAYLOAD',
      this.errorMessage(error),
      'ebi',
      requestId,
    );
  }

  private errorMessage(error: unknown) {
    return error instanceof Error
      ? error.message
      : 'Unexpected EMBL-EBI error.';
  }

  private isTerminalRemoteError(error: unknown) {
    return (
      !axios.isAxiosError(error) ||
      (error.response !== undefined &&
        error.response.status >= 400 &&
        error.response.status < 500 &&
        error.response.status !== 429)
    );
  }

  private responseMessage(payload: unknown) {
    if (payload && typeof payload === 'object') {
      const response = payload as Record<string, unknown>;
      const message = [response.message, response.error, response.detail]
        .filter((value): value is string => typeof value === 'string')
        .join(' ');
      if (message) return `EBI response: ${message.slice(0, 1_000)}`;
      return `EBI response: ${JSON.stringify(payload).slice(0, 1_000)}`;
    }
    if (typeof payload !== 'string') return '';
    const message = payload
      .replace(/<[^>]+>/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
    return message ? `EBI response: ${message.slice(0, 1_000)}` : '';
  }

  private stringProperty(record: Record<string, unknown>, property: string) {
    const value = record[property];
    return typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : undefined;
  }

  private createLocalJobId() {
    return `ebi-${this.requestCounter}-${Date.now().toString(36)}`;
  }

  private nextRequestId() {
    this.requestCounter += 1;
    return `ebi-${this.requestCounter}`;
  }
}

function mafftAlgorithmParameters(algorithm: EbiMafftAlgorithm) {
  switch (algorithm) {
    case 'linsi':
      return { ffts: 'localpair', maxiterate: '100' };
    case 'ginsi':
      return { ffts: 'globalpair', maxiterate: '100' };
    case 'einsi':
      return { ffts: 'genafpair', maxiterate: '100' };
    case 'default':
      return { ffts: 'none', maxiterate: '2' };
  }
}

function byteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}
