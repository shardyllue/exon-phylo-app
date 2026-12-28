import type { ReactNode } from 'react';
import type { SearchIssue } from '../features/search/types';

export interface ResultStatusProps {
  collapsed: boolean;
  onToggle: () => void;
  isSearching: boolean;
  progress: string;
  issues: SearchIssue[];
  isExporting: boolean;
  successfulCount?: number;
  failedCount?: number;
}

interface ResultsPanelProps extends ResultStatusProps {
  kind: 'bed' | 'fasta';
  title: string;
  subtitle: string;
  badge: string;
  hasResults: boolean;
  onWord: () => void;
  onText: () => void;
  children: ReactNode;
  topAction?: ReactNode;
  bottomAction?: ReactNode;
}

export function ResultsPanel({
  kind,
  title,
  subtitle,
  badge,
  collapsed,
  onToggle,
  isSearching,
  progress,
  successfulCount,
  failedCount,
  hasResults,
  onWord,
  onText,
  isExporting,
  topAction,
  bottomAction,
  children,
}: ResultsPanelProps) {
  const panelId = `${kind}-panel-content`;
  return (
    <section
      className={`results-panel ${kind}-panel`}
      aria-labelledby={`${kind}-heading`}
    >
      <div className="results-topline">
        <span className="section-kicker">
          {kind === 'bed' ? '02 / КООРДИНАТЫ' : '03 / ПОСЛЕДОВАТЕЛЬНОСТИ'}
        </span>
        <span className={`live-indicator ${isSearching ? 'is-live' : ''}`}>
          <span />
          {isSearching ? 'ВЫПОЛНЯЕТСЯ' : 'ГОТОВО'}
        </span>
      </div>
      <div className="section-heading results-heading">
        <div>
          <h2 id={`${kind}-heading`}>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <div className="panel-controls">
          <span className="result-count">{badge}</span>
          {collapsed && topAction}
          <button
            className="icon-button collapse-button"
            type="button"
            aria-expanded={!collapsed}
            aria-controls={panelId}
            onClick={onToggle}
            title={collapsed ? 'Развернуть окно' : 'Свернуть окно'}
          >
            <span aria-hidden="true">{collapsed ? '+' : '−'}</span>
            <span className="collapse-label">
              {collapsed ? 'Развернуть' : 'Свернуть'}
            </span>
          </button>
        </div>
      </div>
      <div className="progress-area" role="status">
        <div className="progress-line">
          <span>{progress}</span>
          {isSearching && <span className="spinner" aria-hidden="true" />}
        </div>
      </div>
      {!collapsed && (
        <div id={panelId}>
          <div className="result-actions">
            <button
              className="action-button primary-action"
              type="button"
              onClick={onWord}
              disabled={!hasResults || isExporting}
            >
              Получить Word
            </button>
            <button
              className="action-button"
              type="button"
              onClick={onText}
              disabled={!hasResults}
            >
              Получить TXT
            </button>
          </div>
          {children}
          {(successfulCount !== undefined || failedCount !== undefined) && (
            <div className="result-status-counts">
              <span>Успешно: {successfulCount ?? 0}</span>
              <span>Неуспешно: {failedCount ?? 0}</span>
            </div>
          )}
          {bottomAction && (
            <div className="panel-bottom-action">{bottomAction}</div>
          )}
        </div>
      )}
    </section>
  );
}
