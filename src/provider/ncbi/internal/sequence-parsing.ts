import type { MoleculeType } from '../../../types/index.js';

export function inferMoleculeType(value?: string): MoleculeType {
  const molecule = value?.toLowerCase();
  if (molecule === 'mrna') return 'mRNA';
  if (molecule?.includes('rna')) return 'RNA';
  return 'unknown';
}

export function extractFeatureSequence(
  sequence: string,
  location: string,
): string | undefined {
  const normalized = location.trim().replaceAll('<', '').replaceAll('>', '');
  const operator = /^(complement|join|order)\(([\s\S]*)\)$/.exec(normalized);
  if (operator) {
    const operation = operator[1];
    const inner = operator[2]!;
    if (operation === 'complement') {
      const part = extractFeatureSequence(sequence, inner);
      return part === undefined ? undefined : reverseComplement(part);
    }
    const parts: string[] = [];
    let depth = 0;
    let partStart = 0;
    for (let index = 0; index < inner.length; index += 1) {
      const character = inner[index];
      if (character === '(') depth += 1;
      if (character === ')') depth -= 1;
      if (character === ',' && depth === 0) {
        parts.push(inner.slice(partStart, index));
        partStart = index + 1;
      }
    }
    parts.push(inner.slice(partStart));
    const extracted = parts.map((part) =>
      extractFeatureSequence(sequence, part),
    );
    return extracted.some((part) => part === undefined)
      ? undefined
      : extracted.join('');
  }
  const match = /^(\d+)(?:\.\.(\d+))?$/.exec(normalized);
  if (!match) return undefined;
  const start = Number(match[1]);
  const stop = Number(match[2] ?? match[1]);
  if (start < 1 || stop < start || stop > sequence.length) return undefined;
  return sequence.slice(start - 1, stop);
}

export function reverseComplement(sequence: string): string {
  const complement: Record<string, string> = {
    A: 'T',
    C: 'G',
    G: 'C',
    T: 'A',
    U: 'A',
    R: 'Y',
    Y: 'R',
    S: 'S',
    W: 'W',
    K: 'M',
    M: 'K',
    B: 'V',
    D: 'H',
    H: 'D',
    V: 'B',
    N: 'N',
  };
  return [...sequence]
    .reverse()
    .map((base) => complement[base] ?? base)
    .join('');
}
