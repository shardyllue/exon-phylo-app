import { useState } from 'react';
import type { BedResultItem } from '../../search/types';
import './bedResultList.css';

interface BedResultListProps {
  items: BedResultItem[];
  succeeded: boolean;
}

export function BedResultList({ items, succeeded }: BedResultListProps) {
  const records = items.filter((item) => item.succeeded === succeeded);
  const heading = succeeded ? 'Успешно' : 'Неуспешно';

  return (
    <details
      className={`record-group ${succeeded ? 'is-success' : 'is-failure'}`}
    >
      <summary>
        {heading}
        <span>{records.length}</span>
      </summary>
      {records.length > 0 ? (
        <div className="record-group-list">
          {records.map((item, index) => (
            <BedRecord item={item} key={`${item.id ?? item.title}-${index}`} />
          ))}
        </div>
      ) : (
        <p className="record-group-empty">Записей пока нет.</p>
      )}
    </details>
  );
}

function BedRecord({ item }: { item: BedResultItem }) {
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>(
    'idle',
  );

  const copyLines = async () => {
    try {
      await navigator.clipboard.writeText(item.cdsLines.join('\n'));
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
  };

  return (
    <article className="record-item">
      <div className="record-item-heading">
        <div className="record-item-label">
          <span>{item.title}</span>
          <span className="record-summary-info">
            {item.rows.length
              ? `${item.rows.length} BED-зап.`
              : 'данные BED не получены'}
            {item.id ? ` · Gene ID ${item.id}` : ''}
          </span>
        </div>
        <button
          className="record-toggle-button"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          <span aria-hidden="true">{expanded ? '−' : '+'}</span>
          {expanded ? 'Свернуть' : 'Развернуть'}
        </button>
      </div>
      {expanded && (
        <div className="record-item-content">
          {item.cdsLines.length > 0 && (
            <div className="cds-lines" aria-label="CDS и UTR">
              {item.cdsLines.map((line, index) => (
                <div className="cds-line" key={`${line}-${index}`}>
                  <code>{line}</code>
                </div>
              ))}
            </div>
          )}
          {item.cdsLines.length > 0 && (
            <button
              className="copy-cds-button"
              type="button"
              onClick={() => void copyLines()}
              title={
                copyState === 'copied' ? 'Скопировано' : 'Копировать все строки'
              }
            >
              {copyState === 'copied'
                ? 'Скопировано'
                : copyState === 'error'
                  ? 'Ошибка копирования'
                  : 'Копировать все строки'}
            </button>
          )}
          {item.messages.map((message, index) => (
            <p className="record-message" key={`${message}-${index}`}>
              {message}
            </p>
          ))}
        </div>
      )}
    </article>
  );
}
