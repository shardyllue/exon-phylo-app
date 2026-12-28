import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EbiGeneAlignmentService,
  type EbiMafftAlgorithm,
  type GeneAlignmentState,
  type SequenceRecord,
} from '@exon-phylo/api';
import type { FastaEntry } from '../search/types';
import {
  downloadAlignmentPdf,
  downloadAlignmentWord,
  downloadTextResult,
} from './alignmentExport';
import {
  PhylogeneticTree,
} from './PhylogeneticTree';
import {
  getTreeInternalNodes,
  getTreeOutgroups,
  longestTerminalOutgroup,
  rootNewickForSelection,
} from './treeNewick';
import { buildPhylogeneticTree } from './treeBuilder';
import './alignment.css';

interface AlignmentPanelProps {
  sequences: FastaEntry[];
  collapsed: boolean;
  onToggle: () => void;
}

const POLL_INTERVAL_MS = 10_000;
const DEFAULT_BOOTSTRAP_REPLICATES = 1_000;
const MAX_BOOTSTRAP_REPLICATES = 10_000;

export function AlignmentPanel({
  sequences,
  collapsed,
  onToggle,
}: AlignmentPanelProps) {
  const [email, setEmail] = useState('');
  const [algorithm, setAlgorithm] = useState<EbiMafftAlgorithm>('linsi');
  const [bootstrapEnabled, setBootstrapEnabled] = useState(true);
  const [bootstrapReplicates, setBootstrapReplicates] = useState(
    DEFAULT_BOOTSTRAP_REPLICATES,
  );
  const [status, setStatus] = useState<GeneAlignmentState | null>(null);
  const [alignment, setAlignment] = useState('');
  const [tree, setTree] = useState('');
  const [treeOutgroup, setTreeOutgroup] = useState('');
  const [alignmentError, setAlignmentError] = useState('');
  const [treeError, setTreeError] = useState('');
  const [treeProgress, setTreeProgress] = useState<number | null>(null);
  const [isBuildingTree, setIsBuildingTree] = useState(false);
  const [treePanelCollapsed, setTreePanelCollapsed] = useState(false);
  const [treeTextCollapsed, setTreeTextCollapsed] = useState(true);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingResults, setIsLoadingResults] = useState(false);
  const serviceRef = useRef<EbiGeneAlignmentService | null>(null);

  const isWorking =
    isSubmitting ||
    isLoadingResults ||
    isBuildingTree ||
    (status !== null &&
      status.status !== 'completed' &&
      status.status !== 'failed' &&
      status.status !== 'cancelled');

  const startAlignment = async () => {
    setError('');
    setStatus(null);
    setAlignment('');
    setTree('');
    setAlignmentError('');
    setTreeError('');
    setTreeProgress(null);
    setIsSubmitting(true);
    try {
      const service = new EbiGeneAlignmentService({
        email: email.trim(),
        sequenceType: 'protein',
        algorithm,
        buildTree: false,
      });
      serviceRef.current = service;
      const result = await service.startAlignment(toSequenceRecords(sequences));
      if (result.ok === false)
        throw new Error(`${result.error.code}: ${result.error.message}`);
      setStatus(result.data);
      if (result.data.status === 'completed')
        await loadResults(service, result.data.jobId);
    } catch (startError) {
      setError(messageFromError(startError));
    } finally {
      setIsSubmitting(false);
    }
  };

  const loadResults = useCallback(
    async (service: EbiGeneAlignmentService, jobId: string) => {
      setIsLoadingResults(true);
      setError('');
      setAlignmentError('');
      setTreeError('');
      try {
        const [alignmentResult] = await Promise.allSettled([
          service.getResult(jobId, 'fasta'),
        ]);
        if (alignmentResult.status === 'fulfilled') {
          if (alignmentResult.value.ok === true) {
            setAlignment(alignmentResult.value.data.content);
          } else {
            setAlignmentError(alignmentResult.value.error.message);
          }
        } else {
          setAlignmentError(messageFromError(alignmentResult.reason));
        }
      } finally {
        setIsLoadingResults(false);
      }
    },
    [],
  );

  const refreshStatus = useCallback(
    async (jobId: string) => {
      const service = serviceRef.current;
      if (!service) return;
      try {
        const result = await service.getStatus(jobId);
        if (result.ok === false)
          throw new Error(`${result.error.code}: ${result.error.message}`);
        setError('');
        setStatus(result.data);
        if (result.data.status === 'completed')
          await loadResults(service, jobId);
        if (
          result.data.status === 'failed' ||
          result.data.status === 'cancelled'
        ) {
          setError(
            result.data.message ?? 'Задача выравнивания завершилась с ошибкой.',
          );
        }
      } catch (statusError) {
        setError(messageFromError(statusError));
        setStatus((current) =>
          current
            ? {
                ...current,
                message:
                  'Не удалось обновить статус. Повторная проверка через 10 секунд.',
              }
            : current,
        );
      }
    },
    [loadResults],
  );

  useEffect(() => {
    if (
      !status ||
      status.status === 'completed' ||
      status.status === 'failed' ||
      status.status === 'cancelled'
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void refreshStatus(status.jobId);
    }, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [status, refreshStatus]);

  const progress = isBuildingTree
    ? {
        percent: treeProgress ?? 0,
        label: 'Строим филогенетическое дерево в браузере',
      }
    : statusProgress(status, isWorking, isLoadingResults);

  return (
    <>
      <section
        className="results-panel alignment-panel"
        aria-labelledby="alignment-heading"
      >
        <div className="results-topline">
          <span className="section-kicker">04 / ВЫРАВНИВАНИЕ</span>
          <span className={`live-indicator ${isWorking ? 'is-live' : ''}`}>
            <span />
            {isWorking
              ? 'ВЫПОЛНЯЕТСЯ'
              : status?.status === 'completed'
                ? 'ГОТОВО'
                : status?.status === 'failed' || status?.status === 'cancelled'
                  ? 'ОШИБКА'
                  : 'ОЖИДАЕТ ЗАПУСКА'}
          </span>
        </div>
        <div className="section-heading results-heading">
          <div>
            <h2 id="alignment-heading">Alignment</h2>
            <p>
              Выравнивание белковых последовательностей через EMBL‑EBI и
              локальное построение филогенетического дерева
            </p>
          </div>
          <div className="panel-controls">
            <span className="result-count">
              {sequences.length} последовательностей
            </span>
            <button
              className="icon-button collapse-button"
              type="button"
              aria-expanded={!collapsed}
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
        {!collapsed && (
          <div className="alignment-content">
            <div className="alignment-options">
              <label className="alignment-field" htmlFor="alignment-email">
                <span>Email для EMBL‑EBI</span>
                <input
                  id="alignment-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={isWorking}
                />
              </label>
              <label className="alignment-field" htmlFor="alignment-algorithm">
                <span>Алгоритм MAFFT</span>
                <select
                  id="alignment-algorithm"
                  value={algorithm}
                  onChange={(event) =>
                    setAlgorithm(event.target.value as EbiMafftAlgorithm)
                  }
                  disabled={isWorking}
                >
                  <option value="linsi">
                    L-INS-i · localpair, 100 итераций
                  </option>
                  <option value="default">Стандартный</option>
                  <option value="ginsi">
                    G-INS-i · globalpair, 100 итераций
                  </option>
                  <option value="einsi">
                    E-INS-i · genafpair, 100 итераций
                  </option>
                </select>
              </label>
              <label
                className="alignment-checkbox"
                htmlFor="alignment-bootstrap"
              >
                <input
                  id="alignment-bootstrap"
                  type="checkbox"
                  checked={bootstrapEnabled}
                  onChange={(event) =>
                    setBootstrapEnabled(event.target.checked)
                  }
                  disabled={isWorking}
                />
                <span>Bootstrap-поддержка ветвей</span>
              </label>
              <label
                className="alignment-field"
                htmlFor="alignment-bootstrap-replicates"
              >
                <span>Число bootstrap-реплик</span>
                <input
                  id="alignment-bootstrap-replicates"
                  type="number"
                  min={1}
                  max={MAX_BOOTSTRAP_REPLICATES}
                  step={1}
                  value={bootstrapReplicates}
                  onChange={(event) =>
                    setBootstrapReplicates(Number(event.target.value))
                  }
                  disabled={!bootstrapEnabled || isWorking}
                />
              </label>
            </div>
            <div className="alignment-submit-row">
              <button
                className="action-button primary-action"
                type="button"
                onClick={() => void startAlignment()}
                disabled={
                  !isValidEmail(email) ||
                  isWorking ||
                  (bootstrapEnabled &&
                    (!Number.isInteger(bootstrapReplicates) ||
                      bootstrapReplicates < 1 ||
                      bootstrapReplicates > MAX_BOOTSTRAP_REPLICATES))
                }
              >
                {isWorking ? 'Выполняется…' : 'Выровнять на EMBL‑EBI'}
              </button>
            </div>
            <p className="alignment-status-message">
              Итерационные стратегии могут выполняться заметно дольше на больших
              наборах последовательностей.
            </p>
            <div
              className="alignment-progress"
              role="status"
              aria-live="polite"
            >
              <div className="alignment-progress-heading">
                <span>
                  {isBuildingTree
                    ? `Построение Neighbor-Joining дерева${treeProgress === null ? '…' : ` · bootstrap ${treeProgress}%`}`
                    : progress.label}
                </span>
                {isWorking && <span className="spinner" aria-hidden="true" />}
              </div>
              <div
                className="alignment-progress-track"
                aria-label={`Примерная готовность ${progress.percent}%`}
              >
                <span style={{ width: `${progress.percent}%` }} />
              </div>
              <div className="alignment-progress-caption">
                <span>
                  {isBuildingTree
                    ? `${treeProgress ?? 0}% · bootstrap`
                    : `${progress.percent}% · примерная оценка по этапам`}
                </span>
                {status && isWorking && !isBuildingTree && (
                  <span>Проверяем статус каждые 10 секунд</span>
                )}
              </div>
              {status?.message && (
                <p className="alignment-status-message">{status.message}</p>
              )}
            </div>
            {error && (
              <p className="alignment-error" role="alert">
                {error}
              </p>
            )}
            {(alignment || tree) && (
              <div className="alignment-downloads">
                {alignment && tree && (
                  <button
                    className="action-button primary-action"
                    type="button"
                    onClick={() => void handleWordDownload()}
                  >
                    Скачать Word
                  </button>
                )}
                {alignment && (
                  <button
                    className="action-button"
                    type="button"
                    onClick={() =>
                      downloadTextResult(alignment, 'alignment.fasta')
                    }
                  >
                    Скачать выравнивание FASTA
                  </button>
                )}
              </div>
            )}
            {(alignment || alignmentError) && (
              <details className="alignment-result" open>
                <summary>Белковое выравнивание (FASTA)</summary>
                {alignment ? (
                  <pre>{alignment}</pre>
                ) : (
                  <p className="alignment-error" role="alert">
                    {alignmentError}
                  </p>
                )}
              </details>
            )}
          </div>
        )}
      </section>
      {(alignment || tree || treeError) && (
        <section
          className="results-panel tree-panel"
          aria-labelledby="tree-panel-heading"
        >
          <div className="results-topline">
            <span className="section-kicker">05 / ФИЛОГЕНЕТИЧЕСКОЕ ДЕРЕВО</span>
            <span
              className={`live-indicator ${isBuildingTree ? 'is-live' : ''}`}
            >
              <span />
              {isBuildingTree
                ? 'ВЫПОЛНЯЕТСЯ'
                : tree
                  ? 'ГОТОВО'
                  : 'ОЖИДАЕТ ЗАПУСКА'}
            </span>
          </div>
          <div className="section-heading results-heading">
            <div>
              <h2 id="tree-panel-heading">Филогенетическое дерево</h2>
              <p>Neighbor-Joining · модель JTT · сайты без гэпов</p>
            </div>
            <div className="panel-controls">
              {tree && (
                <>
                  <button
                    className="action-button"
                    type="button"
                    onClick={() =>
                      downloadTextResult(tree, 'phylogenetic-tree.newick')
                    }
                  >
                    Скачать исходный Newick
                  </button>
                  <button
                    className="action-button"
                    type="button"
                    onClick={() =>
                      downloadTextResult(
                        rootNewickForSelection(tree, treeOutgroup),
                        'phylogenetic-tree.nwk',
                      )
                    }
                  >
                    Экспорт .nwk
                  </button>
                  <button
                    className="action-button"
                    type="button"
                    onClick={() => void handlePdfDownload()}
                  >
                    Экспорт PDF
                  </button>
                </>
              )}
              <button
                className="icon-button collapse-button"
                type="button"
                aria-expanded={!treePanelCollapsed}
                aria-controls="tree-panel-content"
                onClick={() => setTreePanelCollapsed((collapsed) => !collapsed)}
                title={treePanelCollapsed ? 'Развернуть окно' : 'Свернуть окно'}
              >
                <span aria-hidden="true">{treePanelCollapsed ? '+' : '−'}</span>
                <span className="collapse-label">
                  {treePanelCollapsed ? 'Развернуть' : 'Свернуть'}
                </span>
              </button>
            </div>
          </div>
          {!treePanelCollapsed && (
            <div className="tree-panel-content" id="tree-panel-content">
              {tree && (
                <>
                  <TreeOutgroupSelect
                    newick={tree}
                    value={treeOutgroup}
                    onChange={setTreeOutgroup}
                  />
                  <PhylogeneticTree newick={tree} rootSelection={treeOutgroup} />
                </>
              )}
              {treeError && (
                <p className="alignment-error" role="alert">
                  {treeError}
                </p>
              )}
              {!tree && !treeError && (
                <div className="alignment-submit-row">
                  <button
                    className="action-button primary-action"
                    type="button"
                    onClick={buildTree}
                    disabled={isWorking}
                  >
                    {isBuildingTree ? 'Строим дерево…' : 'Построить дерево'}
                  </button>
                </div>
              )}
              {tree && (
                <details
                  className="alignment-result tree-newick-result"
                  open={!treeTextCollapsed}
                  onToggle={(event) =>
                    setTreeTextCollapsed(!event.currentTarget.open)
                  }
                >
                  <summary>Newick</summary>
                  <pre>
                    {rootNewickForSelection(tree, treeOutgroup)}
                  </pre>
                </details>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );

  async function handleWordDownload() {
    try {
      await downloadAlignmentWord(alignment, tree);
    } catch (downloadError) {
      setError(messageFromError(downloadError));
    }
  }

  async function handlePdfDownload() {
    try {
      await downloadAlignmentPdf(tree);
    } catch (downloadError) {
      setError(messageFromError(downloadError));
    }
  }

  async function buildTree() {
    if (!alignment || isBuildingTree) return;
    setError('');
    setTreeError('');
    setTreeProgress(null);
    setIsBuildingTree(true);

    try {
      const newick = await buildPhylogeneticTree(
        alignment,
        bootstrapEnabled ? bootstrapReplicates : 0,
        (completed, total) => {
          setTreeProgress(Math.round((completed / total) * 100));
        },
      );
      const restoredTree = restoreTreeLabels(newick, sequences);
      setTree(restoredTree);
      setTreeOutgroup('');
      setTreeProgress(100);
    } catch (treeBuildError) {
      setTreeError(messageFromError(treeBuildError));
    } finally {
      setIsBuildingTree(false);
    }
  }
}

function TreeOutgroupSelect({
  newick,
  value,
  onChange,
}: {
  newick: string;
  value: string;
  onChange: (outgroup: string) => void;
}) {
  const outgroups = getTreeOutgroups(newick);
  const internalNodes = getTreeInternalNodes(newick);
  const defaultOutgroup = longestTerminalOutgroup(newick);

  return (
    <label className="alignment-field tree-outgroup-field">
      Внешняя группа для укоренения
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Исходное укоренение</option>
        {outgroups.map((leaf, index) => (
          <option key={`${leaf.name}-${index}`} value={`tip:${leaf.name}`}>
            {leaf.name}
            {leaf.name === defaultOutgroup ? ' · самая длинная ветвь' : ''}
          </option>
        ))}
        {internalNodes.map((node) => (
          <option key={node.key} value={`node:${node.key}`}>
            Клада из {node.leaves.length} листьев
            {node.support ? ` · bootstrap ${node.support}` : ''}
            {` · длина ${node.length}`}
            {` · ${node.leaves.slice(0, 3).join(', ')}`}
          </option>
        ))}
      </select>
    </label>
  );
}

function toSequenceRecords(entries: FastaEntry[]): SequenceRecord[] {
  return entries.map((entry, index) => {
    const title = `seq${String(index + 1).padStart(3, '0')} ${entry.title}`;
    const sequence = entry.sequence.replace(/\s+/g, '').toUpperCase();
    return {
      accession: `seq${String(index + 1).padStart(3, '0')}`,
      title,
      sequence,
      moleculeType: 'genomic DNA',
      length: sequence.length,
      fasta: `>${title}\n${sequence}`,
    };
  });
}

function restoreTreeLabels(newick: string, sequences: FastaEntry[]) {
  return sequences.reduce((treeText, sequence, index) => {
    const identifier = `seq${String(index + 1).padStart(3, '0')}`;
    const label = sequence.title.replace(/[^\p{L}\p{N}_.-]+/gu, '_');
    return treeText.replaceAll(identifier, label);
  }, newick);
}

function statusProgress(
  status: GeneAlignmentState | null,
  isWorking: boolean,
  isLoadingResults: boolean,
) {
  if (!status) {
    return { percent: 0, label: 'Укажите email и запустите выравнивание' };
  }
  if (isLoadingResults) {
    return { percent: 95, label: 'Забираем готовое выравнивание' };
  }
  if (status.status === 'completed')
    return { percent: 100, label: 'Выравнивание готово' };
  if (status.stage === 'tree') {
    return {
      percent: status.status === 'running' ? 80 : 60,
      label:
        status.status === 'running'
          ? 'Строим филогенетическое дерево'
          : 'Выравнивание готово · ожидаем построения дерева',
    };
  }
  return {
    percent: status.status === 'running' ? 35 : 5,
    label:
      status.status === 'running'
        ? 'Выравниваем последовательности с помощью MAFFT'
        : isWorking
          ? 'Задача отправлена · ожидаем запуска MAFFT'
          : 'Готово к запуску',
  };
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function messageFromError(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Не удалось выполнить выравнивание.';
}
