import { useState } from 'react';
import { parseBedSearchInput, searchBedLines } from './lib/ncbiBed';
import './App.css';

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
Methanobacterium subterraneum YjmC
Methanobrevibacter acididurans YjmC
Methanobrevibacter arboriphilus YjmC`;

function App() {
  const [input, setInput] = useState(initialInput);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [progress, setProgress] = useState('');
  const [copied, setCopied] = useState(false);

  const runSearch = async () => {
    setError('');
    setOutput('');
    setProgress('Проверяю список…');
    setCopied(false);

    try {
      const entries = parseBedSearchInput(input);
      setIsSearching(true);
      setProgress(`Запускаю поиск для ${entries.length} строк…`);
      const result = await searchBedLines(entries, setProgress);
      setOutput(result);
      setProgress(result ? 'Поиск завершён.' : 'Результатов не получено.');
    } catch (searchError) {
      setError(
        searchError instanceof Error
          ? searchError.message
          : 'Не удалось выполнить поиск.',
      );
      setProgress('');
    } finally {
      setIsSearching(false);
    }
  };

  const copyOutput = async () => {
    await navigator.clipboard.writeText(output);
    setCopied(true);
  };

  return (
    <main className="workspace">
      <header className="page-header">
        <div>
          <p className="eyebrow">NCBI · GENOMICS</p>
          <h1>CDS BED search</h1>
        </div>
        <span className="format-badge">BED · TAB</span>
      </header>

      <section className="search-panel" aria-labelledby="input-heading">
        <div className="section-heading">
          <div>
            <h2 id="input-heading">Список генов</h2>
            <p>
              Один организм и ген на строку. Число в конце — лимит результатов.
            </p>
          </div>
          <span className="line-count">
            {input.split(/\r?\n/).filter((line) => line.trim()).length} строк
          </span>
        </div>
        <label className="visually-hidden" htmlFor="gene-input">
          Научное название организма, ген и необязательный лимит на каждой
          строке
        </label>
        <textarea
          id="gene-input"
          className="gene-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          aria-describedby="input-help"
        />
        <div className="panel-footer" id="input-help">
          <span>
            Пример: <code>Genypterus blacodes YjmC 2</code>
          </span>
          <button
            className="search-button"
            type="button"
            onClick={runSearch}
            disabled={isSearching || !input.trim()}
          >
            {isSearching ? 'Поиск…' : 'Найти BED'}
          </button>
        </div>
        {progress && (
          <p className="progress-message" role="status">
            {progress}
          </p>
        )}
        {error && (
          <p className="error-message" role="alert">
            {error}
          </p>
        )}
      </section>

      {(output || isSearching) && (
        <section className="results-panel" aria-labelledby="results-heading">
          <div className="section-heading results-heading">
            <div>
              <h2 id="results-heading">Результат</h2>
              <p>Координаты CDS в зрелой mRNA, разделитель — табуляция.</p>
            </div>
            {output && (
              <button
                className="copy-button"
                type="button"
                onClick={copyOutput}
              >
                {copied ? 'Скопировано' : 'Копировать'}
              </button>
            )}
          </div>
          {output ? (
            <pre className="result-output">{output}</pre>
          ) : (
            <div className="loading-placeholder">Запрашиваю NCBI…</div>
          )}
        </section>
      )}
      <footer className="page-footer">
        Данные и аннотации предоставлены NCBI Entrez.
      </footer>
    </main>
  );
}

export default App;
