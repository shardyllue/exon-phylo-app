import { EmptyState } from '../../components/EmptyState';
import { BedResultList } from './records/BedResultList';
import {
  ResultsPanel,
  type ResultStatusProps,
} from '../../components/ResultsPanel';
import type { BedResultItem } from '../search/types';
import { downloadBedText, downloadBedWord } from './bedExport';
import './bed.css';

interface BedResultsPanelProps extends ResultStatusProps {
  items: BedResultItem[];
  onExport: (download: () => Promise<void>, format: string) => void;
}

export function BedResultsPanel({
  items,
  onExport,
  ...status
}: BedResultsPanelProps) {
  const cdsLineCount = items.reduce(
    (count, item) => count + item.cdsLines.length,
    0,
  );

  return (
    <ResultsPanel
      {...status}
      kind="bed"
      title="Получение BED-формата"
      subtitle="Строки CDS в формате API · таб-разделители"
      badge={`${cdsLineCount} записей`}
      hasResults={cdsLineCount > 0}
      successfulCount={items.filter((item) => item.succeeded).length}
      failedCount={items.filter((item) => !item.succeeded).length}
      onWord={() => onExport(() => downloadBedWord(items), 'Word BED')}
      onText={() => downloadBedText(items)}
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
