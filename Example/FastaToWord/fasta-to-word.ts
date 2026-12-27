import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import {
  NcbiExon,
  type GeneSearchHit,
  type SequenceRecord,
} from '@exon-phylo/api';

interface RequestedGene {
  organism: string;
  gene: string;
  limit?: number;
}

const requestedGenes: RequestedGene[] = [
  { organism: 'Genypterus blacodes', gene: 'YjmC' },
  { organism: 'Girardinichthys multiradiatus', gene: 'YjmC' },
  { organism: 'Gobius niger', gene: 'YjmC' },
  { organism: 'Gouania willdenowi', gene: 'YjmC' },
  { organism: 'Gymnodraco acuticeps', gene: 'YjmC', limit: 3 },
  { organism: 'Gymnoscopelus braueri', gene: 'YjmC' },
  { organism: 'Gymnoscopelus microlampas', gene: 'YjmC' },
  { organism: 'Halichoeres trimaculatus', gene: 'YjmC' },
  { organism: 'Haplochromis burtoni', gene: 'YjmC' },
  { organism: 'Hemibagrus wyckioides', gene: 'YjmC', limit: 2 },
  { organism: 'Hippocampus comes', gene: 'YjmC' },
  { organism: 'Hippocampus zosterae', gene: 'YjmC' },
  { organism: 'Hippoglossus hippoglossus', gene: 'YjmC' },
  { organism: 'Hippoglossus stenolepis', gene: 'YjmC' },
  { organism: 'Hoplias malabaricus', gene: 'YjmC' },
  { organism: 'Hypomesus transpacificus', gene: 'YjmC' },
  { organism: 'Ictalurus furcatus', gene: 'YjmC' },
  { organism: 'Kryptolebias marmoratus', gene: 'YjmC' },
  { organism: 'Methanobacterium subterraneum', gene: 'ComC', limit: 1},
  { organism: 'Methanobrevibacter acididurans', gene: 'ComC', limit: 1},
  { organism: 'Methanobrevibacter arboriphilus', gene: 'ComC', limit: 1 },
];

const exon = new NcbiExon({
  ...(process.env.NCBI_BASE_URL ? { baseUrl: process.env.NCBI_BASE_URL } : {}),
  ...(process.env.NCBI_EMAIL ? { email: process.env.NCBI_EMAIL } : {}),
  ...(process.env.NCBI_API_KEY ? { apiKey: process.env.NCBI_API_KEY } : {}),
  requestsPerSecond: 1,
  maxRetries: 2,
});
const fastaEntries: string[] = [];
let failures = 0;
const searches = await Promise.all(
  requestedGenes.map(async (requested) => {
    try {
      return {
        result: await exon.searchGenes({
          organism: requested.organism,
          gene: requested.gene,
          limit: 100,
        }),
      };
    } catch (error) {
      return { error };
    }
  }),
);

for (const [index, requested] of requestedGenes.entries()) {
  const context = `${requested.organism} / ${requested.gene}`;
  console.log(`[${index + 1}/${requestedGenes.length}] Поиск: ${context}`);

  try {
    const searchAttempt = searches[index]!;
    if ('error' in searchAttempt) {
      reportFailure(context, errorMessage(searchAttempt.error));
      continue;
    }
    const search = searchAttempt.result;
    if (!search.ok) {
      reportFailure(context, `${search.error.code}: ${search.error.message}`);
      continue;
    }
    reportWarnings(context, search.metadata.warnings);
    if (search.metadata.pagination?.hasMore) {
      reportFailure(context, 'найдено больше 100 результатов поиска');
      continue;
    }

    const allCandidates = findCandidates(search.data, requested.gene).filter(
      (hit) =>
        !hit.organism || organismMatches(requested.organism, hit.organism),
    );
    if (allCandidates.length === 0) {
      reportFailure(context, 'NCBI не вернул точных совпадений');
      continue;
    }
    const candidates = requested.limit
      ? allCandidates.slice(0, requested.limit)
      : allCandidates;

    const fastaResults = await mapWithConcurrency(candidates, 3, (candidate) =>
      exon.getGeneFasta(candidate.id, true),
    );
    for (const [geneIndex, result] of fastaResults.entries()) {
      const candidate = candidates[geneIndex]!;
      if (!result.ok) {
        reportFailure(
          `${context} / Gene ID ${candidate.id}`,
          `${result.error.code}: ${result.error.message}`,
        );
        continue;
      }
      reportWarnings(
        `${context} / Gene ID ${candidate.id}`,
        result.metadata.warnings,
      );
      const record = withGeneNumber(result.data, requested.gene, geneIndex + 1);
      fastaEntries.push(...formatFasta(record));
      console.log(
        `[${index + 1}/${requestedGenes.length}] Добавлена FASTA-запись ${record.title}`,
      );
    }
  } catch (error) {
    reportFailure(context, errorMessage(error));
  }
}

const outputPath = resolve(process.env.OUTPUT ?? 'result.docx');
const textOutputPath = resolve(
  process.env.TEXT_OUTPUT || outputPath.replace(/\.docx$/i, '.txt'),
);
try {
  const document = new Document({
    sections: [
      {
        children: fastaEntries.map(
          (line) =>
            new Paragraph({
              children: [new TextRun({ text: line, font: 'Courier New' })],
            }),
        ),
      },
    ],
  });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, await Packer.toBuffer(document));
  console.log(
    `Создан DOCX: ${outputPath} (${fastaEntries.length} строк FASTA)`,
  );
} catch (error) {
  console.error(`Не удалось записать DOCX: ${errorMessage(error)}`);
  process.exitCode = 1;
}

try {
  await mkdir(dirname(textOutputPath), { recursive: true });
  const textEntries = fastaEntries.filter((line) => line.length > 0);
  await writeFile(
    textOutputPath,
    textEntries.length > 0 ? `${textEntries.join('\n')}\n` : '',
    'utf8',
  );
  console.log(
    `Создан FASTA TXT: ${textOutputPath} (${textEntries.length} записей)`,
  );
} catch (error) {
  console.error(`Не удалось записать FASTA TXT: ${errorMessage(error)}`);
  process.exitCode = 1;
}

if (failures > 0) {
  console.error(`Обработка завершена с ошибками для ${failures} записей.`);
  process.exitCode = 1;
}

function findCandidates(hits: GeneSearchHit[], term: string): GeneSearchHit[] {
  const exactSymbols = hits.filter(
    (hit) => hit.symbol && normalize(hit.symbol) === normalize(term),
  );
  if (exactSymbols.length > 0) return exactSymbols;

  const escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactWord = new RegExp(
    `(^|[^\\p{L}\\p{N}])${escapedTerm}(?![\\p{L}\\p{N}])`,
    'iu',
  );
  return hits.filter((hit) => exactWord.test(hit.description ?? ''));
}

function withGeneNumber(
  record: SequenceRecord,
  requestedGene: string,
  geneNumber: number,
): SequenceRecord {
  const currentTitle =
    record.title ?? record.fasta.slice(1).split(/\r?\n/, 1)[0] ?? '';
  const taxonomicPrefix = currentTitle.slice(0, currentTitle.lastIndexOf('_'));
  const title = `${taxonomicPrefix}_${requestedGene}${geneNumber}`;
  return {
    ...record,
    title,
    fasta: `>${title}\n${record.sequence}`,
  };
}

function formatFasta(record: SequenceRecord): string[] {
  return [`>${record.title ?? ''}`, record.sequence, ''];
}

async function mapWithConcurrency<Input, Output>(
  inputs: Input[],
  concurrency: number,
  map: (input: Input, index: number) => Promise<Output>,
): Promise<Output[]> {
  const results = new Array<Output>(inputs.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(inputs.length, concurrency) }, async () => {
      while (nextIndex < inputs.length) {
        const index = nextIndex++;
        results[index] = await map(inputs[index]!, index);
      }
    }),
  );
  return results;
}

function organismMatches(requested: string, actual: string): boolean {
  const expected = normalize(requested);
  const observed = normalize(actual);
  return (
    expected === observed ||
    (observed.startsWith(`${expected} `) &&
      /^[a-z]/.test(observed.charAt(expected.length + 1)))
  );
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

function reportWarnings(context: string, warnings: string[] | undefined): void {
  for (const warning of warnings ?? []) {
    console.warn(`Предупреждение для ${context}: ${warning}`);
  }
}

function reportFailure(context: string, reason: string): void {
  failures += 1;
  console.error(`Не удалось получить FASTA для ${context}: ${reason}`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
