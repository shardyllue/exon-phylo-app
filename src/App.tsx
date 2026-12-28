import { useState } from 'react';
import './App.css';
import { AlignmentPanel } from './features/alignment/AlignmentPanel';
import { BedResultsPanel } from './features/bed/BedResultsPanel';
import { FastaResultsPanel } from './features/fasta/FastaResultsPanel';
import { SearchPanel } from './features/search/SearchPanel';
import { useGeneSearch } from './features/search/useGeneSearch';

function App() {
  const {
    fastaEntries,
    bedItems,
    fastaItems,
    bedIssues,
    fastaIssues,
    progress,
    searchComplete,
    foundIdCount,
    error,
    setError,
    isSearching,
    runSearch,
    stopSearch,
  } = useGeneSearch();
  const [isExporting, setIsExporting] = useState(false);
  const [bedCollapsed, setBedCollapsed] = useState(false);
  const [fastaCollapsed, setFastaCollapsed] = useState(false);
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [alignmentOpen, setAlignmentOpen] = useState(false);
  const [alignmentCollapsed, setAlignmentCollapsed] = useState(false);

  const handleSearch = (input: string) => {
    setAlignmentOpen(false);
    setBedCollapsed(false);
    setFastaCollapsed(false);
    setSearchCollapsed(true);
    void runSearch(input);
  };

  const handleExport = async (
    download: () => Promise<void>,
    format: string,
  ) => {
    setIsExporting(true);
    try {
      await download();
    } catch (exportError) {
      setError(exportErrorMessage(exportError, format));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <main className="workspace">
      <header className="page-header">
        <div>
          <p className="eyebrow">NCBI · SEQUENCE WORKSPACE</p>
          <h1>Поиск генов</h1>
          <p className="header-description">
            BED12-координаты и FASTA-последовательности в одном поиске
          </p>
        </div>
        <span className="format-badge">GENOMICS DESK</span>
      </header>

      <SearchPanel
        error={error}
        isSearching={isSearching}
        collapsed={searchCollapsed}
        foundIdCount={foundIdCount}
        onToggle={() => setSearchCollapsed((collapsed) => !collapsed)}
        onSearch={handleSearch}
        onStop={stopSearch}
      />

      {progress && (
        <>
          <BedResultsPanel
            items={bedItems}
            issues={bedIssues}
            collapsed={bedCollapsed}
            onToggle={() => setBedCollapsed((collapsed) => !collapsed)}
            isSearching={isSearching}
            progress={progress}
            isExporting={isExporting}
            onExport={handleExport}
          />
          <FastaResultsPanel
            fastaEntries={fastaEntries}
            items={fastaItems}
            issues={fastaIssues}
            collapsed={fastaCollapsed}
            onToggle={() => setFastaCollapsed((collapsed) => !collapsed)}
            isSearching={isSearching}
            progress={progress}
            isExporting={isExporting}
            onExport={handleExport}
            canAlign={
              searchComplete &&
              !isSearching &&
              fastaEntries.length >= 2 &&
              fastaEntries.length <= 500
            }
            onAlign={() => {
              setAlignmentOpen(true);
              setAlignmentCollapsed(false);
            }}
          />
        </>
      )}

      {alignmentOpen && (
        <AlignmentPanel
          sequences={fastaEntries}
          collapsed={alignmentCollapsed}
          onToggle={() => setAlignmentCollapsed((collapsed) => !collapsed)}
        />
      )}

      <footer className="page-footer">
        Данные и аннотации предоставлены NCBI Entrez.
      </footer>
    </main>
  );
}

function exportErrorMessage(error: unknown, format: string): string {
  return error instanceof Error
    ? `Не удалось создать файл ${format}: ${error.message}`
    : `Не удалось создать файл ${format}.`;
}

export default App;
