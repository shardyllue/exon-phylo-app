import { useState } from 'react';
import './search.css';

const initialInput = `Genypterus blacodes YjmC
Girardinichthys multiradiatus YjmC
Gobius niger YjmC
Gouania willdenowi YjmC
Gymnodraco acuticeps YjmC 3
Gymnoscopelus braueri YjmC
Gymnoscopelus microlampas YjmC
Halichoeres trimaculatus YjmC
Haplochromis burtoni YjmC
Hemibagrus wyckioides YjmC 2
Hippocampus comes YjmC
Hippocampus zosterae YjmC
Hippoglossus hippoglossus YjmC
Hippoglossus stenolepis YjmC
Hoplias malabaricus YjmC
Hypomesus transpacificus YjmC
Ictalurus furcatus YjmC
Kryptolebias marmoratus YjmC
Methanobacterium subterraneum ComC 1
Methanobrevibacter acididurans ComC 1
Methanobrevibacter arboriphilus ComC 1`;

interface SearchPanelProps {
  error: string;
  isSearching: boolean;
  collapsed: boolean;
  foundIdCount: number;
  onToggle: () => void;
  onSearch: (input: string) => void;
  onStop: () => void;
}

export function SearchPanel({
  error,
  isSearching,
  collapsed,
  foundIdCount,
  onToggle,
  onSearch,
  onStop,
}: SearchPanelProps) {
  const [input, setInput] = useState(initialInput);
  const lineCount = input.split(/\r?\n/).filter((line) => line.trim()).length;

  return (
    <section className="search-panel" aria-labelledby="input-heading">
      <div className="section-heading">
        <div>
          <p className="section-kicker">01 / ВВОД ДАННЫХ</p>
          <h2 id="input-heading">
            {collapsed ? 'Поиск генов' : 'Организмы и гены'}
          </h2>
          <p>
            {collapsed
              ? `Найдено NCBI Gene ID: ${foundIdCount} · ${lineCount} строк запроса`
              : 'На каждой строке: научное название, ген и необязательное число совпадений.'}
          </p>
        </div>
        <div className="search-panel-controls">
          {collapsed && (
            <span className="line-count">Найдено ID: {foundIdCount}</span>
          )}
          {collapsed && isSearching && (
            <button
              className="action-button stop-search-button"
              type="button"
              onClick={onStop}
            >
              Остановить
            </button>
          )}
          <button
            className="icon-button collapse-button"
            type="button"
            aria-expanded={!collapsed}
            aria-controls="gene-search-input"
            onClick={onToggle}
            title={collapsed ? 'Изменить запрос' : 'Свернуть запрос'}
          >
            <span aria-hidden="true">{collapsed ? '+' : '−'}</span>
            <span className="collapse-label">
              {collapsed ? 'Изменить' : 'Свернуть'}
            </span>
          </button>
        </div>
      </div>
      {!collapsed && (
        <div id="gene-search-input">
          <label className="visually-hidden" htmlFor="gene-input">
            Научное название организма, ген и необязательное количество
            совпадений
          </label>
          <textarea
            id="gene-input"
            className="gene-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            aria-describedby="input-help"
            disabled={isSearching}
          />
          <div className="panel-footer" id="input-help">
            <span>
              Пример: <code>Genypterus blacodes YjmC 2</code>
            </span>
            <button
              className="search-button"
              type="button"
              onClick={() => onSearch(input)}
              disabled={isSearching || !input.trim()}
            >
              Найти BED + FASTA
            </button>
            {isSearching && (
              <button
                className="action-button stop-search-button"
                type="button"
                onClick={onStop}
              >
                Остановить поиск
              </button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p className="error-message global-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
