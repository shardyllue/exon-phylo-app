import { EmptyState } from '../../components/EmptyState';
import { BedResultList } from './records/BedResultList';
import {
  ResultsPanel,
  type ResultStatusProps,
} from '../../components/ResultsPanel';
import type { BedResultItem, BedRow } from '../search/types';
import { downloadBedText, downloadBedWord } from './bedExport';
import './bed.css';

interface BedResultsPanelProps extends ResultStatusProps {
  bedRows: BedRow[];
  items: BedResultItem[];
  onExport: (download: () => Promise<void>, format: string) => void;
}

export function BedResultsPanel({
  bedRows,
  items,
  onExport,
  ...status
}: BedResultsPanelProps) {
  return (
    <ResultsPanel
      {...status}
      kind="bed"
      title="Получение BED-формата"
      subtitle="Геномные координаты CDS · BED12 · начало с нуля"
      badge={`${bedRows.length} записей`}
      hasResults={bedRows.length > 0}
      successfulCount={items.filter((item) => item.succeeded).length}
      failedCount={items.filter((item) => !item.succeeded).length}
      onWord={() =>
        onExport(() => downloadBedWord(bedRows, status.issues), 'Word BED')
      }
      onText={() => downloadBedText(bedRows)}
    >
      {items.length > 0 ? (
        <>
          <BedResultList items={items} succeeded />
          <BedResultList items={items} succeeded={false} />
        </>
      ) : (
        <EmptyState isSearching={status.isSearching} kind="BED" />
      )}
    </ResultsPanel>
  );
}
