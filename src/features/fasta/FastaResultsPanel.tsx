import { EmptyState } from '../../components/EmptyState';
import { FastaResultList } from './records/FastaResultList';
import {
  ResultsPanel,
  type ResultStatusProps,
} from '../../components/ResultsPanel';
import type { FastaEntry, FastaResultItem } from '../search/types';
import { downloadFastaText, downloadFastaWord } from './fastaExport';
import './fasta.css';

interface FastaResultsPanelProps extends ResultStatusProps {
  fastaEntries: FastaEntry[];
  items: FastaResultItem[];
  canAlign: boolean;
  onAlign: () => void;
  onExport: (download: () => Promise<void>, format: string) => void;
}

export function FastaResultsPanel({
  fastaEntries,
  items,
  canAlign,
  onAlign,
  onExport,
  ...status
}: FastaResultsPanelProps) {
  return (
    <ResultsPanel
      {...status}
      kind="fasta"
      title="Получение FastaProtein"
      subtitle="Заголовок и аминокислотная последовательность из NCBI"
      badge={`${fastaEntries.length} записей`}
      hasResults={fastaEntries.length > 0}
      successfulCount={items.filter((item) => item.succeeded).length}
      failedCount={items.filter((item) => !item.succeeded).length}
      onWord={() =>
        onExport(
          () => downloadFastaWord(fastaEntries, status.issues),
          'Word FASTA',
        )
      }
      onText={() => downloadFastaText(fastaEntries)}
      topAction={
        <button
          className="action-button primary-action align-compact-button"
          type="button"
          disabled={!canAlign}
          onClick={onAlign}
        >
          Выровнять
        </button>
      }
      bottomAction={
        <button
          className="action-button primary-action align-wide-button"
          type="button"
          disabled={!canAlign}
          onClick={onAlign}
        >
          Выровнять последовательности
        </button>
      }
    >
      {items.length > 0 ? (
        <>
          <FastaResultList items={items} succeeded />
          <FastaResultList items={items} succeeded={false} />
        </>
      ) : (
        <EmptyState isSearching={status.isSearching} kind="FASTA" />
      )}
    </ResultsPanel>
  );
}
