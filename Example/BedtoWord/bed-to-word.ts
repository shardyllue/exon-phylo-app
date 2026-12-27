import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Document, Packer, Paragraph, Tab, TextRun } from 'docx';
import { NcbiExon, type GeneCdsBed, type GeneSearchHit } from '@exon-phylo/api';

interface RequestedGene {
  organism: string;
  gene: string;
  /** Optional maximum number of matched gene IDs to process. */
  limit?: number;
}

const defaultRequestedGenes: RequestedGene[] = [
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
  { organism: 'Methanobrevibacter arboriphilus', gene: 'ComC', limit: 1},
];

let requestedGenes: RequestedGene[];
try {
  const inputPath = process.env.INPUT || process.argv[2];
  requestedGenes = inputPath
    ? await loadRequestedGenes(inputPath)
    : defaultRequestedGenes;
} catch (error) {
  console.error(`Не удалось прочитать входной список: ${errorMessage(error)}`);
  process.exit(2);
}
if (requestedGenes.length === 0) {
  console.error('Входной список не содержит ни одной пары «организм / ген».');
  process.exit(2);
}

const outputPath = resolve(process.env.OUTPUT ?? 'result.docx');
if (!outputPath.toLowerCase().endsWith('.docx')) {
  console.error('Путь результата должен иметь расширение .docx.');
  process.exit(2);
}
const exon = new NcbiExon({
  ...(process.env.NCBI_BASE_URL ? { baseUrl: process.env.NCBI_BASE_URL } : {}),
  ...(process.env.NCBI_EMAIL ? { email: process.env.NCBI_EMAIL } : {}),
  ...(process.env.NCBI_API_KEY ? { apiKey: process.env.NCBI_API_KEY } : {}),
  requestsPerSecond: 1,
  maxRetries: 2,
});
const outputRows: string[] = [];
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
  let requestFailed = false;
  const failRequest = (reason: string) => {
    requestFailed = true;
    console.error(`Нет строк для ${context}: ${reason}`);
  };

  try {
    const searchAttempt = searches[index]!;
    if ('error' in searchAttempt) {
      failRequest(errorMessage(searchAttempt.error));
      continue;
    }
    const search = searchAttempt.result;
    if (!search.ok) {
      failRequest(`${search.error.code}: ${search.error.message}`);
      continue;
    }
    reportWarnings(context, search.metadata.warnings);
    if (search.metadata.pagination?.hasMore) {
      failRequest('найдено больше 100 результатов поиска');
      continue;
    }
    if (search.data.length === 0) {
      failRequest('NCBI не вернул результатов поиска');
      continue;
    }

    const allCandidates = findCandidates(search.data, requested.gene);
    if (allCandidates.length === 0) {
      failRequest(
        `среди ${search.data.length} результатов нет точного совпадения по символу или описанию гена`,
      );
      continue;
    }
    if (
      requested.limit !== undefined &&
      requested.limit > allCandidates.length
    ) {
      console.warn(
        `Для ${context} запрошено ${requested.limit} ген(ов), найдено точных совпадений: ${allCandidates.length}; будут обработаны все найденные.`,
      );
    }
    const candidates =
      requested.limit === undefined
        ? allCandidates
        : allCandidates.slice(0, requested.limit);

    let processedCandidates = 0;
    const candidateIssues: string[] = [];
    const geneIds: string[] = [];
    for (const candidate of candidates) {
      let actualOrganism = candidate.organism;
      if (!actualOrganism) {
        const geneInfo = await exon.getGeneInfo(candidate.id);
        if (!geneInfo.ok) {
          candidateIssues.push(
            `Gene ID ${candidate.id}: ошибка получения сведений: ${geneInfo.error.code}: ${geneInfo.error.message}`,
          );
          continue;
        }
        actualOrganism = geneInfo.data.organism?.scientificName;
      }
      if (!actualOrganism) {
        candidateIssues.push(
          `у Gene ID ${candidate.id} не указано название организма`,
        );
        continue;
      }
      if (!organismMatches(requested.organism, actualOrganism)) {
        candidateIssues.push(
          `кандидат Gene ID ${candidate.id} относится к организму «${actualOrganism}»`,
        );
        continue;
      }
      geneIds.push(candidate.id);
    }

    let bedResults: { geneId: string; geneNumber: number; data: GeneCdsBed }[];
    if (geneIds.length > 0) {
      const batch = await exon.getGenesBedAndFasta(
        geneIds.map((geneId, geneIndex) => ({
          geneId,
          geneName: requested.gene,
          geneNumber: geneIndex + 1,
        })),
      );
      bedResults = [];
      for (const [geneIndex, item] of batch.entries()) {
        const geneId = geneIds[geneIndex]!;
        if (!item.bed.ok) {
          candidateIssues.push(
            `Gene ID ${geneId}: ${item.bed.error.code}: ${item.bed.error.message}`,
          );
          continue;
        }
        reportWarnings(
          `${context} / Gene ID ${geneId}`,
          item.bed.metadata.warnings,
        );
        bedResults.push({
          geneId,
          geneNumber: geneIndex + 1,
          data: item.bed.data,
        });
        if (!item.fasta.ok) {
          console.warn(
            `Не удалось получить дополнительную FASTA-запись для Gene ID ${geneId}: ${item.fasta.error.code}: ${item.fasta.error.message}`,
          );
        }
      }

      for (const resultItem of bedResults) {
        const { geneId, geneNumber, data: bed } = resultItem;
        const result = extractGeneRows(bed);
        if ('issue' in result) {
          candidateIssues.push(`Gene ID ${geneId}: ${result.issue}`);
          continue;
        }

        outputRows.push(...result.rows);
        processedCandidates += 1;
        console.log(
          `[${index + 1}/${requestedGenes.length}] Gene ID ${bed.geneId} (${requested.gene}${geneNumber}): ${result.rows.length} CDS-интервал(ов)`,
        );
      }
    }
    if (processedCandidates > 1) {
      console.log(
        `[${index + 1}/${requestedGenes.length}] ${context}: обработано точных совпадений: ${processedCandidates}`,
      );
    }
    if (processedCandidates === 0) {
      for (const issue of candidateIssues) {
        failRequest(issue);
      }
    } else {
      for (const issue of candidateIssues) {
        console.warn(`Пропущен кандидат для ${context}: ${issue}`);
      }
      if (candidateIssues.length > 0) {
        requestFailed = true;
        if (processedCandidates > 0) {
          console.error(
            `Частичная ошибка для ${context}: ${candidateIssues.length} кандидат(ов) пропущено.`,
          );
        }
      }
    }
  } catch (error) {
    failRequest(errorMessage(error));
  } finally {
    if (requestFailed) failures += 1;
  }
}

try {
  const document = new Document({
    sections: [
      {
        children: outputRows.map(
          (row) =>
            new Paragraph({
              children: [
                new TextRun({
                  children: row
                    .split('\t')
                    .flatMap((field, index, fields) => [
                      field,
                      ...(index < fields.length - 1 ? [new Tab()] : []),
                    ]),
                  font: 'Courier New',
                }),
              ],
            }),
        ),
      },
    ],
  });
  await writeFile(outputPath, await Packer.toBuffer(document));
  console.log(`Создан DOCX: ${outputPath} (${outputRows.length} строк CDS)`);
} catch (error) {
  console.error(`Не удалось записать DOCX: ${errorMessage(error)}`);
  process.exitCode = 1;
}

if (failures > 0) {
  console.error(
    `Обработка завершена с ошибками для ${failures} из ${requestedGenes.length} запросов.`,
  );
  process.exitCode = 1;
}

async function loadRequestedGenes(path: string): Promise<RequestedGene[]> {
  const text = await readFile(path, 'utf8');
  const genes: RequestedGene[] = [];
  const issues: string[] = [];
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parsed = parseRequestedLine(line);
    if ('error' in parsed) {
      issues.push(`строка ${index + 1}: ${parsed.error}`);
      continue;
    }
    genes.push(parsed.gene);
  }
  if (issues.length > 0) throw new Error(issues.join('; '));
  return genes;
}

function parseRequestedLine(
  line: string,
): { gene: RequestedGene } | { error: string } {
  const tabFields = line.split('\t').map((field) => field.trim());
  if (tabFields.length > 1) {
    if (
      (tabFields.length !== 2 && tabFields.length !== 3) ||
      !tabFields[0] ||
      !tabFields[1]
    ) {
      return { error: 'ожидается «организм<TAB>ген[<TAB>число]»' };
    }
    const limit =
      tabFields[2] === undefined || tabFields[2] === ''
        ? undefined
        : parseLimit(tabFields[2]);
    if (limit !== undefined && typeof limit === 'string') {
      return { error: limit };
    }
    return {
      gene: {
        organism: tabFields[0],
        gene: tabFields[1],
        ...(limit !== undefined ? { limit } : {}),
      },
    };
  }

  let tokens = line.split(/\s+/).filter(Boolean);
  let limit: number | undefined;
  if (tokens.length >= 2 && /^\d+$/.test(tokens.at(-1)!)) {
    const parsedLimit = parseLimit(tokens.at(-1)!);
    if (typeof parsedLimit === 'string') return { error: parsedLimit };
    limit = parsedLimit;
    tokens = tokens.slice(0, -1);
  }
  if (tokens.length < 2) {
    return { error: 'ожидается «организм ген [число]»' };
  }
  return {
    gene: {
      organism: tokens.slice(0, -1).join(' '),
      gene: tokens.at(-1)!,
      ...(limit !== undefined ? { limit } : {}),
    },
  };
}

function parseLimit(value: string): number | string {
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    return `число генов должно быть положительным целым, получено «${value}»`;
  }
  return Number(value);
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

function extractGeneRows(
  bed: GeneCdsBed,
): { rows: string[] } | { issue: string } {
  if (bed.records.length === 0 || bed.lines.length === 0) {
    return { issue: 'не найдено CDS-интервалов' };
  }
  if (!bed.organism || !bed.taxonomicClass || !bed.taxonomicOrder) {
    return {
      issue:
        'недостаточно таксономических данных для формирования метки строки',
    };
  }

  const rows: string[] = [];
  for (const line of bed.lines) {
    const fields = line.split('\t');
    if (fields.length !== 4 || fields.some((field) => field.length === 0)) {
      return { issue: 'API вернул строку CDS неожиданного формата' };
    }
    rows.push(line);
  }
  return { rows };
}

function organismMatches(requested: string, actual: string): boolean {
  const expected = normalize(requested);
  const observed = normalize(actual);
  if (expected === observed) return true;
  // NCBI often includes a strain or serovar after the species name, e.g.
  // "Methanobrevibacter arboriphilus JCM 13429 = DSM 1125".
  return (
    observed.startsWith(`${expected} `) &&
    /^[a-z]/.test(observed.charAt(expected.length + 1))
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
