import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nj } from '@holmrenser/nj';
import { EbiGeneAlignmentService, type SequenceRecord } from '@exon-phylo/api';

const exampleDirectory = dirname(fileURLToPath(import.meta.url));
const inputPath = resolve(exampleDirectory, process.env.INPUT ?? 'result.txt');
const alignmentOutputPath = resolve(
  exampleDirectory,
  process.env.ALIGNMENT_OUTPUT ?? 'alignment.fasta',
);
const treeOutputPath = resolve(
  exampleDirectory,
  process.env.TREE_OUTPUT ?? process.env.OUTPUT ?? 'tree.newick',
);
const email = process.env.EBI_EMAIL ?? process.env.NCBI_EMAIL;
const pollIntervalMs = Number(process.env.POLL_INTERVAL_MS ?? 30_000);

if (!email?.trim()) {
  throw new Error('Укажите email через EBI_EMAIL (или NCBI_EMAIL).');
}
if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 250) {
  throw new Error('POLL_INTERVAL_MS должен быть числом не меньше 250 мс.');
}

const input = await readFile(inputPath, 'utf8');
const sequences = parseFasta(extractFasta(input));
console.log(
  `Загружено последовательностей: ${sequences.length} (${inputPath})`,
);
console.log(
  'Оценка готовности по этапам (EBI не сообщает точный процент выполнения).',
);

const service = new EbiGeneAlignmentService({
  email,
  sequenceType: 'protein',
  buildTree: false,
});
const started = await service.startAlignment(sequences);
if (!started.ok) {
  throw new Error(`${started.error.code}: ${started.error.message}`);
}

const jobId = started.data.jobId;
const mafftJobId = started.data.alignmentJobId;
console.log(`ID задачи анализа: ${jobId}`);
if (mafftJobId) {
  console.log(`ID сессии MAFFT в EBI: ${mafftJobId}`);
  console.log('Страница MAFFT: https://www.ebi.ac.uk/jdispatcher/msa/mafft');
  console.log('Откройте страницу MAFFT и найдите задачу по этому Job ID.');
}
console.log(
  `Оценка: 5% — задача создана, ожидание MAFFT. Обновление каждые ${pollIntervalMs / 1_000} секунд.`,
);
let alignmentSaved = false;

while (true) {
  await wait(pollIntervalMs);
  const result = await service.getStatus(jobId);
  if (!result.ok) {
    const retryable =
      result.error.code === 'NETWORK_ERROR' ||
      result.error.code === 'TIMEOUT' ||
      result.error.code === 'RATE_LIMITED' ||
      (result.error.status !== undefined && result.error.status >= 500);
    if (retryable) {
      console.warn(
        `${new Date().toLocaleTimeString()} Не удалось обновить статус ` +
          `(${result.error.code}). Повтор через ${pollIntervalMs / 1_000} секунд: ` +
          result.error.message,
      );
      continue;
    }
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }

  const state = result.data;
  if (state.status === 'completed') {
    console.log(`${new Date().toLocaleTimeString()} MAFFT завершён.`);
  } else {
    const progress = estimateProgress(state.stage, state.status);
    const message = `Оценка: ${progress}% — ${stageName(state.stage)}, ${statusName(state.status)}`;
    console.log(`${new Date().toLocaleTimeString()} ${message}`);
  }

  if (!alignmentSaved && state.alignmentJobId && state.stage === 'complete') {
    const alignment = await service.getResult(jobId, 'fasta');
    if (!alignment.ok) {
      throw new Error(
        `Не удалось сохранить результат MAFFT: ${alignment.error.message}`,
      );
    }
    await mkdir(dirname(alignmentOutputPath), { recursive: true });
    await writeFile(
      alignmentOutputPath,
      restoreFastaLabels(alignment.data.content),
      'utf8',
    );
    alignmentSaved = true;
    console.log(`Выравнивание MAFFT сохранено: ${alignmentOutputPath}`);
  }

  if (state.status === 'failed' || state.status === 'cancelled') {
    throw new Error(
      state.message ?? `Задача завершилась со статусом ${state.status}.`,
    );
  }
  if (state.status !== 'completed') continue;

  const alignment = parseFasta(await readFile(alignmentOutputPath, 'utf8'));
  const gapFreeAlignment = selectGapFreeSites(alignment);
  console.log(
    `Для NJ используется сайтов без гэпов: ${gapFreeAlignment.siteCount}. ` +
      'Bootstrap: 1000 реплик, модель аминокислот: JTT.',
  );
  const tree = nj(
    {
      msa: gapFreeAlignment.sequences.map((sequence) => ({
        identifier: sequence.accession,
        sequence: sequence.sequence,
      })),
      alphabet: 'Protein',
      substitution_model: 'Jtt',
      n_bootstrap_samples: 1_000,
    },
    (event) => {
      if (event.type === 'BootstrapProgress') {
        console.log(`Bootstrap: ${event.completed}/${event.total}`);
      }
    },
  );
  const newick = `${restoreTreeLabels(tree.newick, alignment)}\n`;
  await mkdir(dirname(treeOutputPath), { recursive: true });
  await writeFile(treeOutputPath, newick, 'utf8');
  console.log(`Дерево NJ сохранено: ${treeOutputPath}`);
  console.log(`Анализ завершён. Выравнивание MAFFT: ${alignmentOutputPath}`);
  break;
}

function selectGapFreeSites(alignment: SequenceRecord[]) {
  const alignmentLength = alignment[0]?.sequence.length ?? 0;
  if (alignment.some((record) => record.sequence.length !== alignmentLength)) {
    throw new Error('MAFFT вернул последовательности разной длины.');
  }
  const positions = Array.from(
    { length: alignmentLength },
    (_, position) => position,
  ).filter((position) =>
    alignment.every(
      (record) =>
        record.sequence[position] !== '-' && record.sequence[position] !== '.',
    ),
  );
  if (positions.length === 0) {
    throw new Error(
      'В выравнивании нет сайтов без гэпов для построения NJ-дерева.',
    );
  }
  return {
    siteCount: positions.length,
    sequences: alignment.map((record) => ({
      ...record,
      sequence: positions.map((position) => record.sequence[position]).join(''),
    })),
  };
}

function parseFasta(content: string): SequenceRecord[] {
  const records: SequenceRecord[] = [];
  let title: string | undefined;
  let sequenceLines: string[] = [];
  let accessionIndex = 0;
  let accession: string | undefined;

  const saveRecord = () => {
    if (title === undefined) return;
    const sequence = sequenceLines.join('').replace(/\s+/g, '').toUpperCase();
    if (!sequence) {
      throw new Error(
        `В FASTA-записи '${title}' отсутствует последовательность.`,
      );
    }
    accession ??= `seq${String(++accessionIndex).padStart(3, '0')}`;
    const uniqueTitle = `${accession} ${title}`;
    records.push({
      accession,
      title: uniqueTitle,
      sequence,
      moleculeType: 'genomic DNA',
      length: sequence.length,
      fasta: `>${uniqueTitle}\n${sequence}`,
    });
  };

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('>')) {
      saveRecord();
      title = trimmed
        .slice(1)
        .trim()
        .replace(/^seq\d{3}\s+/, '');
      accession = trimmed.match(/^>\s*(seq\d{3})\s+/)?.[1];
      if (!title) throw new Error('В FASTA найдена запись без заголовка.');
      sequenceLines = [];
    } else {
      if (title === undefined) {
        throw new Error(
          'Файл должен начинаться с FASTA-заголовка, начинающегося с >.',
        );
      }
      sequenceLines.push(trimmed);
    }
  }
  saveRecord();

  if (records.length < 2) {
    throw new Error('Для выравнивания необходимо не менее двух FASTA-записей.');
  }
  return records;
}

function extractFasta(content: string) {
  const alignmentStart = 'MULTIPLE SEQUENCE ALIGNMENT (FASTA)';
  const treeStart = 'PHYLOGENETIC TREE (Newick)';
  const sectionStart = content.indexOf(alignmentStart);
  if (sectionStart === -1) return content;
  const fastaStart = sectionStart + alignmentStart.length;
  const treeSection = content.indexOf(treeStart, fastaStart);
  return content.slice(
    fastaStart,
    treeSection === -1 ? undefined : treeSection,
  );
}

function restoreTreeLabels(newick: string, sequences: SequenceRecord[]) {
  const labels = new Map(
    sequences.map((sequence, index) => {
      const identifier = `seq${String(index + 1).padStart(3, '0')}`;
      const originalTitle =
        sequence.title?.replace(/^\S+\s*/, '') ?? identifier;
      return [identifier, originalTitle.replace(/[^\p{L}\p{N}_.-]+/gu, '_')];
    }),
  );
  return newick.replace(
    /\bseq\d{3}(?=[:),])/g,
    (identifier) => labels.get(identifier) ?? identifier,
  );
}

function restoreFastaLabels(fasta: string) {
  return fasta.replace(/^>(seq\d{3})\s+/gm, '>');
}

function estimateProgress(
  stage: 'alignment' | 'tree' | 'complete' | 'none',
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled',
) {
  if (status === 'completed') return 100;
  if (stage === 'tree') return status === 'running' ? 85 : 60;
  return status === 'running' ? 35 : 5;
}

function stageName(stage: 'alignment' | 'tree' | 'complete' | 'none') {
  if (stage === 'alignment') return 'выравнивание MAFFT';
  if (stage === 'tree') return 'построение дерева';
  return 'анализ';
}

function statusName(
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled',
) {
  if (status === 'queued') return 'в очереди';
  if (status === 'running') return 'выполняется';
  if (status === 'completed') return 'готово';
  return status;
}

function wait(milliseconds: number) {
  return new Promise((resolveWait) => setTimeout(resolveWait, milliseconds));
}
