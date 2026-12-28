import { useEffect, useRef, useState } from 'react';
import {
  NcbiExon,
  type GeneCdsBed,
  type GeneSearchHit,
} from '@exon-phylo/api';
import { parseSearchInput, type SearchInput } from './parseSearchInput';
import type {
  BedResultItem,
  BedRow,
  FastaEntry,
  FastaResultItem,
  ProgressState,
  SearchIssue,
} from './types';

const exon = new NcbiExon({
  timeoutMs: 30_000,
  requestsPerSecond: 1,
  maxRetries: 4,
});

export function useGeneSearch() {
  const [bedItems, setBedItems] = useState<BedResultItem[]>([]);
  const [fastaItems, setFastaItems] = useState<FastaResultItem[]>([]);
  const [bedRows, setBedRows] = useState<BedRow[]>([]);
  const [fastaEntries, setFastaEntries] = useState<FastaEntry[]>([]);
  const [bedIssues, setBedIssues] = useState<SearchIssue[]>([]);
  const [fastaIssues, setFastaIssues] = useState<SearchIssue[]>([]);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [foundIdCount, setFoundIdCount] = useState(0);
  const [searchComplete, setSearchComplete] = useState(false);
  const [error, setError] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const searchStartedAt = useRef(0);
  const stopRequested = useRef(false);

  useEffect(() => {
    if (!isSearching) return;
    const timer = window.setInterval(() => {
      setProgress((current) =>
        current
          ? { ...current, elapsedMs: Date.now() - searchStartedAt.current }
          : current,
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isSearching]);

  const stopSearch = () => {
    stopRequested.current = true;
  };

  const runSearch = async (input: string) => {
    setError('');
    setProgress(null);
    setBedItems([]);
    setFastaItems([]);
    setBedRows([]);
    setFastaEntries([]);
    setBedIssues([]);
    setFastaIssues([]);
    setFoundIdCount(0);
    setSearchComplete(false);

    let entries: SearchInput[];
    try {
      entries = parseSearchInput(input);
    } catch (searchError) {
      setError(
        searchError instanceof Error
          ? searchError.message
          : 'Проверьте формат списка.',
      );
      return;
    }

    stopRequested.current = false;
    setIsSearching(true);
    setProgress({
      processed: 0,
      total: entries.length,
      elapsedMs: 0,
      current: '',
    });
    const startedAt = Date.now();
    searchStartedAt.current = startedAt;
    const foundBedItems: BedResultItem[] = [];
    const foundFastaItems: FastaResultItem[] = [];
    const foundBedRows: BedRow[] = [];
    const foundFastaEntries: FastaEntry[] = [];
    const foundBedIssues: SearchIssue[] = [];
    const foundFastaIssues: SearchIssue[] = [];
    let totalIds = 0;
    let completed = false;

    try {
      for (const [index, entry] of entries.entries()) {
        if (stopRequested.current) break;
        const queryLabel = `${entry.organism} · ${entry.gene}`;
        setProgress({
          processed: index,
          total: entries.length,
          elapsedMs: Date.now() - startedAt,
          current: queryLabel,
        });

        let search: Awaited<ReturnType<typeof exon.searchGenes>>;
        try {
          search = await exon.searchGenes(entry);
        } catch (searchError) {
          const reason = errorMessage(searchError);
          foundBedIssues.push({ query: queryLabel, message: reason });
          foundFastaIssues.push({ query: queryLabel, message: reason });
          addFailedQueryItems(entry, reason);
          publish();
          setProgress({ ...progressFor(index + 1), current: queryLabel });
          if (stopRequested.current) break;
          continue;
        }

        if (search.ok === false) {
          const reason = `${search.error.code}: ${search.error.message}`;
          foundBedIssues.push({ query: queryLabel, message: reason });
          foundFastaIssues.push({ query: queryLabel, message: reason });
          addFailedQueryItems(entry, reason);
          publish();
          setProgress({ ...progressFor(index + 1), current: queryLabel });
          if (stopRequested.current) break;
          continue;
        }

        const candidates = search.data.slice(0, entry.limit);
        totalIds += candidates.length;
        setFoundIdCount(totalIds);

        if (search.metadata.warnings?.length) {
          const warning = search.metadata.warnings.join(' ');
          foundBedIssues.push({ query: queryLabel, message: warning });
          foundFastaIssues.push({ query: queryLabel, message: warning });
        }
        if (candidates.length === 0) {
          const reason = 'Совпадений в NCBI не найдено.';
          foundBedIssues.push({ query: queryLabel, message: reason });
          foundFastaIssues.push({ query: queryLabel, message: reason });
          addFailedQueryItems(entry, reason);
        }
        publish();
        if (stopRequested.current) break;

        for (const [geneIndex, candidate] of candidates.entries()) {
          if (stopRequested.current) break;
          const context = `${queryLabel} · Gene ID ${candidate.id}`;
          setProgress({
            processed: index,
            total: entries.length,
            elapsedMs: Date.now() - startedAt,
            current: context,
          });
          await loadCandidate(entry, candidate, geneIndex, context);
          publish();
        }

        setProgress({ ...progressFor(index + 1), current: queryLabel });
      }
      completed = !stopRequested.current;
    } catch (searchError) {
      setError(
        searchError instanceof Error
          ? searchError.message
          : 'Не удалось выполнить поиск.',
      );
    } finally {
      setSearchComplete(completed);
      setIsSearching(false);
      setProgress((current) =>
        current
          ? { ...current, elapsedMs: Date.now() - startedAt, current: '' }
          : current,
      );
    }

    function progressFor(processed: number): ProgressState {
      return {
        processed,
        total: entries.length,
        elapsedMs: Date.now() - startedAt,
        current: '',
      };
    }

    async function loadCandidate(
      entry: SearchInput,
      candidate: GeneSearchHit,
      geneIndex: number,
      context: string,
    ) {
      let title = taxonomicTitle(entry.organism, entry.gene, geneIndex + 1);
      try {
        const result = await exon.getGeneBedAndFasta({
          geneId: candidate.id,
          geneName: entry.gene,
          geneNumber: geneIndex + 1,
        });
        const bedMessages: string[] = [];
        const fastaMessages: string[] = [];
        let rows: BedRow[] = [];
        let cdsLines: string[] = [];
        let fastaEntry: FastaEntry | null = null;
        let bedTitle = title;

        if (result.bed.ok === false) {
          bedMessages.push(
            `${result.bed.error.code}: ${result.bed.error.message}`,
          );
        } else {
          rows = parseBedRecords(result.bed.data, entry);
          cdsLines = result.bed.data.lines;
          title = [
            result.bed.data.taxonomicClass ?? 'НеизвестныйКласс',
            result.bed.data.taxonomicOrder ?? 'НеизвестныйОтряд',
            entry.organism.replaceAll(' ', '_'),
            `${entry.gene}${geneIndex + 1}`,
          ].join('_');
          bedTitle = title;
          if (result.bed.data.records.length === 0) {
            bedMessages.push('Для записи не найдены CDS-координаты.');
          }
          if (result.bed.metadata.warnings?.length) {
            bedMessages.push(...result.bed.metadata.warnings);
          }
        }

        try {
          const proteinResult = await exon.getGeneProteinFasta(
            candidate.id,
            true,
            entry.gene,
          );
          if (proteinResult.ok === false) {
            fastaMessages.push(
              `${proteinResult.error.code}: ${proteinResult.error.message}`,
            );
          } else {
            const protein = proteinResult.data[0];
            if (!protein) {
              fastaMessages.push('Для записи не найдена белковая FASTA.');
            } else {
              fastaEntry = {
                organism: entry.organism,
                gene: entry.gene,
                title: protein.title ?? protein.accession,
                accession: protein.accession,
                sequence: protein.sequence,
              };
              if (proteinResult.metadata.warnings?.length) {
                fastaMessages.push(...proteinResult.metadata.warnings);
              }
            }
          }
        } catch (proteinError) {
          fastaMessages.push(errorMessage(proteinError));
        }

        foundBedItems.push({
          id: candidate.id,
          title: bedTitle,
          rows,
          cdsLines,
          messages: bedMessages,
          succeeded: rows.length > 0,
        });
        foundFastaItems.push({
          id: candidate.id,
          title,
          entry: fastaEntry,
          messages: fastaMessages,
          succeeded: fastaEntry !== null,
        });
        foundBedRows.push(...rows);
        if (fastaEntry) foundFastaEntries.push(fastaEntry);
        addIssues(foundBedIssues, context, bedMessages);
        addIssues(foundFastaIssues, context, fastaMessages);
      } catch (requestError) {
        const message = errorMessage(requestError);
        foundBedItems.push({
          id: candidate.id,
          title,
          rows: [],
          cdsLines: [],
          messages: [message],
          succeeded: false,
        });
        foundFastaItems.push({
          id: candidate.id,
          title,
          entry: null,
          messages: [message],
          succeeded: false,
        });
        foundBedIssues.push({ query: context, message });
        foundFastaIssues.push({ query: context, message });
      }
    }

    function publish() {
      setBedItems([...foundBedItems]);
      setFastaItems([...foundFastaItems]);
      setBedRows([...foundBedRows]);
      setFastaEntries([...foundFastaEntries]);
      setBedIssues([...foundBedIssues]);
      setFastaIssues([...foundFastaIssues]);
    }

    function addFailedQueryItems(entry: SearchInput, message: string) {
      const title = taxonomicTitle(entry.organism, entry.gene, 1);
      foundBedItems.push({
        title,
        rows: [],
        cdsLines: [],
        messages: [message],
        succeeded: false,
      });
      foundFastaItems.push({
        title,
        entry: null,
        messages: [message],
        succeeded: false,
      });
    }
  };

  return {
    bedItems,
    fastaItems,
    bedRows,
    fastaEntries,
    bedIssues,
    fastaIssues,
    progress: progress ? describeProgress(progress, isSearching) : null,
    foundIdCount,
    searchComplete,
    error,
    setError,
    isSearching,
    runSearch,
    stopSearch,
  };
}

function addIssues(issues: SearchIssue[], query: string, messages: string[]) {
  for (const message of messages) issues.push({ query, message });
}

function parseBedRecords(data: GeneCdsBed, entry: SearchInput): BedRow[] {
  return data.records.map((record) => ({
    organism: record.organism ?? entry.organism,
    gene: record.geneSymbol ?? entry.gene,
    accession: record.transcriptAccession,
    chromosome: record.chrom,
    start: record.chromStart,
    end: record.chromEnd,
    strand: record.strand,
    blocks: record.blockCount,
    bed: record.bed,
  }));
}

function describeProgress(
  progress: ProgressState,
  isSearching: boolean,
): string {
  const averageMs =
    progress.processed > 0 ? progress.elapsedMs / progress.processed : 0;
  const remainingMs =
    averageMs * Math.max(progress.total - progress.processed, 0);
  const state = `Обработано ${progress.processed} из ${progress.total}`;
  if (!isSearching) {
    return `${state} · завершено за ${formatDuration(progress.elapsedMs)}`;
  }
  const timing =
    progress.processed > 0
      ? `среднее ${formatDuration(averageMs)} на строку · осталось около ${formatDuration(remainingMs)}`
      : 'расчёт среднего времени…';
  return `${state} · ${timing}${progress.current ? ` · ${progress.current}` : ''}`;
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} сек.`;
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return restSeconds ? `${minutes} мин ${restSeconds} сек.` : `${minutes} мин.`;
}

function taxonomicTitle(
  organism: string,
  gene: string,
  number: number,
): string {
  return `НеизвестныйКласс_НеизвестныйОтряд_${organism.replaceAll(' ', '_')}_${gene}${number}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
