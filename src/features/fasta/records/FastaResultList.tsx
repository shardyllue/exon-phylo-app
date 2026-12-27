import { useState } from 'react';
import type { FastaResultItem } from '../../search/types';
import './fastaResultList.css';

interface FastaResultListProps {
  items: FastaResultItem[];
  succeeded: boolean;
}

export function FastaResultList({ items, succeeded }: FastaResultListProps) {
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
            <FastaRecord
              item={item}
              key={`${item.id ?? item.title}-${index}`}
            />
          ))}
        </div>
      ) : (
        <p className="record-group-empty">Записей пока нет.</p>
      )}
    </details>
  );
}

function FastaRecord({ item }: { item: FastaResultItem }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <article className="record-item">
      <div className="record-item-heading">
        <div className="record-item-label">
          <span>{item.title}</span>
          <span className="record-summary-info">
            {item.entry
              ? `${item.entry.accession} · ${item.entry.sequence.length.toLocaleString()} нуклеотидов${item.id ? ` · Gene ID ${item.id}` : ''}`
              : `данные FASTA не получены${item.id ? ` · Gene ID ${item.id}` : ''}`}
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
          {item.entry && (
            <pre className="fasta-sequence">
              &gt;{item.entry.title}
              {'\n'}
              {wrapSequence(item.entry.sequence)}
            </pre>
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

function wrapSequence(sequence: string): string {
  return sequence.match(/.{1,80}/g)?.join('\n') ?? sequence;
}
