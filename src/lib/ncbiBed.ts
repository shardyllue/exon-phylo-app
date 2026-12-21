const EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const REQUEST_INTERVAL_MS = 350;
let nextRequestAt = 0;

export interface BedSearchInput {
  organism: string;
  gene: string;
  limit: number;
}

interface SearchEntry {
  input: BedSearchInput;
  geneId: string;
}

interface GeneSummary {
  uid?: string;
  name?: string;
  description?: string;
  organism?: { scientificname?: string; taxid?: number | string };
  genomicinfo?: Array<{
    chraccver?: string;
    chrstart?: number | string;
    chrstop?: number | string;
  }>;
}

interface FeatureInterval {
  start: number;
  end: number;
}

interface GenomicFeature {
  key: string;
  product?: string;
  transcriptAccession?: string;
  intervals: FeatureInterval[];
}

export function parseBedSearchInput(text: string): BedSearchInput[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const parts = line.split(/\s+/);
      const countText = /^\d+$/.test(parts.at(-1) ?? '')
        ? parts.pop()
        : undefined;
      const gene = parts.pop();
      if (parts.length < 2 || !gene) {
        throw new Error(
          `Строка ${index + 1}: ожидается «научное название гена [количество]».`,
        );
      }
      const organism = parts.join(' ');
      const limit = countText === undefined ? 1 : Number(countText);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new Error(
          `Строка ${index + 1}: количество должно быть от 1 до 50.`,
        );
      }
      return { organism, gene, limit };
    });
}

export async function searchBedLines(
  inputs: BedSearchInput[],
  onProgress: (message: string) => void,
): Promise<string> {
  const searchResults = await Promise.allSettled(
    inputs.map(async (input) => ({
      input,
      geneIds: await searchGeneIds(input),
    })),
  );
  const entries: SearchEntry[] = [];
  const messages: string[] = [];

  for (let index = 0; index < searchResults.length; index += 1) {
    const result = searchResults[index]!;
    const input = inputs[index]!;
    if (result.status === 'rejected') {
      messages.push(
        `# ${input.organism} ${input.gene}: ${getErrorMessage(result.reason)}`,
      );
      continue;
    }
    if (result.value.geneIds.length === 0) {
      messages.push(
        `# ${input.organism} ${input.gene}: совпадений не найдено.`,
      );
      continue;
    }
    entries.push(...result.value.geneIds.map((geneId) => ({ input, geneId })));
  }

  onProgress(
    `Найдены записи генов: ${entries.length}. Получаю аннотации и CDS…`,
  );
  if (entries.length === 0) return messages.join('\n');

  const summaries = await fetchGeneSummaries(
    entries.map(({ geneId }) => geneId),
  );
  const taxIds = [
    ...new Set(
      entries.flatMap(({ geneId }) => {
        const taxId = summaries.get(geneId)?.organism?.taxid;
        return taxId === undefined ? [] : [String(taxId)];
      }),
    ),
  ];
  let taxonomy: Map<string, { className?: string; order?: string }>;
  try {
    taxonomy = await fetchTaxonomy(taxIds);
  } catch (error) {
    taxonomy = new Map();
    messages.push(
      `# Таксономия: ${getErrorMessage(error)}; продолжу без класса и отряда.`,
    );
  }
  const linesByEntry = await Promise.allSettled(
    entries.map(async (entry) => {
      const summary = summaries.get(entry.geneId);
      if (!summary) throw new Error('NCBI не вернул сведения о гене.');
      return formatGeneCds(entry, summary, taxonomy);
    }),
  );

  for (let index = 0; index < linesByEntry.length; index += 1) {
    const result = linesByEntry[index]!;
    const entry = entries[index]!;
    if (result.status === 'rejected') {
      messages.push(
        `# ${entry.input.organism} ${entry.input.gene} (${entry.geneId}): ${getErrorMessage(result.reason)}`,
      );
      continue;
    }
    if (result.value.length === 0) {
      messages.push(
        `# ${entry.input.organism} ${entry.input.gene} (${entry.geneId}): CDS/mRNA аннотации не найдены.`,
      );
      continue;
    }
    messages.push(...result.value);
  }
  return messages.join('\n');
}

async function searchGeneIds(input: BedSearchInput): Promise<string[]> {
  const term = `("${escapeTerm(input.organism)}"[Organism]) AND ("${escapeTerm(input.gene)}"[All Fields])`;
  const payload = await eutilsJson('esearch.fcgi', {
    db: 'gene',
    term,
    retmode: 'json',
    retmax: input.limit,
  });
  const result = getObject(payload).esearchresult;
  const ids = getObject(result).idlist;
  return Array.isArray(ids) ? ids.map(String) : [];
}

async function fetchGeneSummaries(geneIds: string[]) {
  const output = new Map<string, GeneSummary>();
  for (let offset = 0; offset < geneIds.length; offset += 200) {
    const ids = geneIds.slice(offset, offset + 200);
    const payload = await eutilsJson('esummary.fcgi', {
      db: 'gene',
      id: ids.join(','),
      retmode: 'json',
    });
    const result = getObject(getObject(payload).result);
    for (const id of ids) {
      const record = result[id];
      if (record && typeof record === 'object') {
        output.set(id, record as GeneSummary);
      }
    }
  }
  return output;
}

async function fetchTaxonomy(taxIds: string[]) {
  const taxonomy = new Map<string, { className?: string; order?: string }>();
  if (taxIds.length === 0) return taxonomy;
  const xml = await eutilsText('efetch.fcgi', {
    db: 'taxonomy',
    id: taxIds.join(','),
    retmode: 'xml',
  });
  const document = parseXml(xml);
  for (const taxon of Array.from(
    document.querySelectorAll('TaxaSet > Taxon'),
  )) {
    const taxId = taxon.querySelector(':scope > TaxId')?.textContent;
    if (!taxId) continue;
    let className: string | undefined;
    let order: string | undefined;
    for (const lineageNode of Array.from(
      taxon.querySelectorAll('LineageEx > Taxon'),
    )) {
      const rank = lineageNode.querySelector(':scope > Rank')?.textContent;
      const scientificName = lineageNode.querySelector(
        ':scope > ScientificName',
      )?.textContent;
      if (rank === 'class') className = scientificName ?? undefined;
      if (rank === 'order') order = scientificName ?? undefined;
    }
    taxonomy.set(taxId, { className, order });
  }
  return taxonomy;
}

async function formatGeneCds(
  entry: SearchEntry,
  summary: GeneSummary,
  taxonomy: Map<string, { className?: string; order?: string }>,
): Promise<string[]> {
  const location = summary.genomicinfo?.[0];
  const accession = location?.chraccver;
  const rawStart = Number(location?.chrstart);
  const rawStop = Number(location?.chrstop);
  if (!accession || !Number.isFinite(rawStart) || !Number.isFinite(rawStop)) {
    throw new Error('В записи гена нет геномной локализации.');
  }
  const geneStart = Math.min(rawStart, rawStop) + 1;
  const geneStop = Math.max(rawStart, rawStop) + 1;
  const strand = rawStart <= rawStop ? '+' : '-';
  const xml = await eutilsText('efetch.fcgi', {
    db: 'nuccore',
    id: accession,
    seq_start: geneStart,
    seq_stop: geneStop,
    strand: 1,
    rettype: 'gb',
    retmode: 'xml',
  });
  const document = parseXml(xml);
  const taxId = summary.organism?.taxid;
  const ranks = taxId === undefined ? undefined : taxonomy.get(String(taxId));
  const scientificName =
    summary.organism?.scientificname ?? entry.input.organism;
  const label = [
    ranks?.className,
    ranks?.order,
    scientificName,
    entry.input.gene,
  ]
    .filter((part): part is string => Boolean(part))
    .map(toLabelPart)
    .join('_');
  const features = Array.from(
    document.querySelectorAll('GBSeq_feature-table > GBFeature'),
  )
    .map(readFeature)
    .filter((feature): feature is GenomicFeature => feature !== undefined);
  const messengerRnas = features.filter((feature) => feature.key === 'mRNA');
  const codingFeatures = Array.from(
    new Map(
      features
        .filter((feature) => feature.key === 'CDS')
        .map((feature) => [
          [
            feature.transcriptAccession,
            feature.product,
            feature.intervals
              .map(({ start, end }) => `${start}-${end}`)
              .join(','),
          ].join('|'),
          feature,
        ]),
    ).values(),
  );
  const mrnaByVariant = new Map<string, GenomicFeature>();
  const mrnaByAccession = new Map<string, GenomicFeature>();
  for (const mrna of messengerRnas) {
    const variant = getVariant(mrna.product);
    if (variant) mrnaByVariant.set(variant, mrna);
    if (mrna.transcriptAccession) {
      mrnaByAccession.set(mrna.transcriptAccession, mrna);
    }
  }

  const transcripts = codingFeatures.flatMap((cds, index) => {
    const variant = getVariant(cds.product);
    const mrna =
      (cds.transcriptAccession
        ? mrnaByAccession.get(cds.transcriptAccession)
        : undefined) ??
      (variant ? mrnaByVariant.get(variant) : undefined) ??
      (codingFeatures.length === messengerRnas.length
        ? messengerRnas[index]
        : undefined);
    if (!mrna) return [];
    return [{ cds, mrna, variant }];
  });
  transcripts.sort((left, right) => {
    const leftNumber = Number(left.variant?.match(/\d+/)?.[0] ?? 0);
    const rightNumber = Number(right.variant?.match(/\d+/)?.[0] ?? 0);
    return leftNumber - rightNumber;
  });

  return transcripts.flatMap(({ cds, mrna }, index) => {
    const number = String(index + 1);
    const transcriptLabel = `${label}${number}`;
    const exons = mrna.intervals
      .map((interval) => ({
        start: Math.min(interval.start, interval.end),
        end: Math.max(interval.start, interval.end),
      }))
      .sort((left, right) =>
        strand === '-' ? right.start - left.start : left.start - right.start,
      );
    let offset = 0;
    const ranges = exons.flatMap((exon) => {
      const exonOffset = offset;
      offset += exon.end - exon.start + 1;
      return cds.intervals.flatMap((codingInterval) => {
        const start = Math.max(exon.start, codingInterval.start);
        const end = Math.min(exon.end, codingInterval.end);
        if (start > end) return [];
        return [
          strand === '-'
            ? {
                start: exonOffset + exon.end - end + 1,
                end: exonOffset + exon.end - start + 1,
              }
            : {
                start: exonOffset + start - exon.start + 1,
                end: exonOffset + end - exon.start + 1,
              },
        ];
      });
    });
    ranges.sort((left, right) => left.start - right.start);
    return ranges.map(
      ({ start, end }) => `${transcriptLabel}\t${start}\t${end}\tCDS`,
    );
  });
}

function readFeature(featureElement: Element): GenomicFeature | undefined {
  const key = featureElement.querySelector(
    ':scope > GBFeature_key',
  )?.textContent;
  if (key !== 'mRNA' && key !== 'CDS') return undefined;
  const qualifiers = Array.from(
    featureElement.querySelectorAll('GBFeature_quals > GBQualifier'),
  );
  const qualifierValue = (name: string) =>
    qualifiers
      .find(
        (qualifier) =>
          qualifier.querySelector(':scope > GBQualifier_name')?.textContent ===
          name,
      )
      ?.querySelector(':scope > GBQualifier_value')?.textContent ?? undefined;
  const product = qualifierValue('product');
  const transcriptAccession = qualifierValue('transcript_id');
  const intervals = Array.from(
    featureElement.querySelectorAll('GBFeature_intervals > GBInterval'),
  )
    .map((interval) => {
      const from = Number(
        interval.querySelector(':scope > GBInterval_from')?.textContent,
      );
      const to = Number(
        interval.querySelector(':scope > GBInterval_to')?.textContent,
      );
      return { start: Math.min(from, to), end: Math.max(from, to) };
    })
    .filter(
      (interval) =>
        Number.isFinite(interval.start) && Number.isFinite(interval.end),
    );
  return { key, product, transcriptAccession, intervals };
}

async function eutilsJson(
  path: string,
  params: Record<string, string | number>,
) {
  const response = await eutilsResponse(path, params);
  return (await response.json()) as unknown;
}

async function eutilsText(
  path: string,
  params: Record<string, string | number>,
) {
  const response = await eutilsResponse(path, params);
  return response.text();
}

async function eutilsResponse(
  path: string,
  params: Record<string, string | number>,
) {
  const wait = Math.max(0, nextRequestAt - Date.now());
  nextRequestAt = Math.max(Date.now(), nextRequestAt) + REQUEST_INTERVAL_MS;
  if (wait > 0)
    await new Promise((resolve) => window.setTimeout(resolve, wait));
  const query = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)]),
  );
  const response = await fetch(`${EUTILS_BASE}/${path}?${query}`);
  if (!response.ok) throw new Error(`NCBI ответил HTTP ${response.status}.`);
  return response;
}

function parseXml(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.querySelector('parsererror')) {
    throw new Error('NCBI вернул некорректный XML.');
  }
  return document;
}

function getObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function escapeTerm(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

function getVariant(product?: string) {
  return product
    ?.match(/\b(?:variant|isoform)\s+(X\d+)\b/i)?.[1]
    ?.toUpperCase();
}

function toLabelPart(value: string) {
  return value
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Неизвестная ошибка NCBI.';
}
