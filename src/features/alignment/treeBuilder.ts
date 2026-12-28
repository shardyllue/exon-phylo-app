import type { NJEvent } from '@holmrenser/nj';

export async function buildPhylogeneticTree(
  alignment: string,
  bootstrapReplicates: number,
  onProgress: (completed: number, total: number) => void = () => {},
) {
  const { nj } = await import('@holmrenser/nj');
  const records = parseAlignment(alignment);
  const alignmentLength = records[0]!.sequence.length;
  const retainedPositions = Array.from(
    { length: alignmentLength },
    (_, index) => index,
  ).filter((index) =>
    records.every(
      (record) =>
        record.sequence[index] !== '-' && record.sequence[index] !== '.',
    ),
  );

  if (retainedPositions.length === 0) {
    throw new Error(
      'В выравнивании нет сайтов без гэпов для построения дерева.',
    );
  }

  const result = nj(
    {
      msa: records.map((record) => ({
        identifier: record.identifier,
        sequence: retainedPositions
          .map((position) => record.sequence[position])
          .join(''),
      })),
      alphabet: 'Protein',
      substitution_model: 'Jtt',
      n_bootstrap_samples: bootstrapReplicates,
    },
    (event: NJEvent) => {
      if (event.type === 'BootstrapProgress') {
        onProgress(event.completed, event.total);
      }
    },
  );

  return result.newick;
}

function parseAlignment(content: string) {
  const records: Array<{ identifier: string; sequence: string }> = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('>')) {
      records.push({
        identifier: `seq${String(records.length + 1).padStart(3, '0')}`,
        sequence: '',
      });
      continue;
    }
    const record = records.at(-1);
    if (!record) {
      throw new Error('Получено некорректное FASTA-выравнивание.');
    }
    record.sequence += trimmed.toUpperCase();
  }

  if (records.length < 2 || records.some((record) => !record.sequence)) {
    throw new Error('Для построения дерева нужны минимум две FASTA-записи.');
  }
  const alignmentLength = records[0]!.sequence.length;
  if (records.some((record) => record.sequence.length !== alignmentLength)) {
    throw new Error('MAFFT вернул последовательности разной длины.');
  }
  return records;
}
