export function inferGeneName(description?: string): string | undefined {
  const match = description?.match(/\b([A-Za-z0-9]+)\s*$/);
  return match?.[1];
}

export function toLabelPart(value: string): string {
  return value
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function buildTaxonomicGeneLabel(input: {
  taxonomicClass?: string;
  taxonomicOrder?: string;
  organism?: string;
  geneName?: string;
  geneDescription?: string;
  geneSymbol?: string;
  geneId: string;
  geneNumber: number;
}): string {
  const taxonomicLabel = [
    input.taxonomicClass,
    input.taxonomicOrder,
    input.organism,
  ]
    .filter((value): value is string => value !== undefined)
    .map(toLabelPart)
    .join('_');
  const resolvedGeneName =
    input.geneName?.trim() ||
    inferGeneName(input.geneDescription) ||
    input.geneSymbol ||
    input.geneId;
  return `${taxonomicLabel}_${toLabelPart(resolvedGeneName)}${input.geneNumber}`;
}

export function buildGeneRelativeCdsLines(
  geneLength: number,
  cdsIntervals: Array<{ start: number; end: number }>,
  mrnaIntervals: Array<{ start: number; end: number }>,
  label: string,
): string[] {
  const boundaries = new Set([1, geneLength + 1]);
  for (const interval of [...cdsIntervals, ...mrnaIntervals]) {
    const clippedStart = Math.max(1, Math.min(interval.start, interval.end));
    const clippedEnd = Math.min(
      geneLength,
      Math.max(interval.start, interval.end),
    );
    if (clippedStart > clippedEnd) continue;
    boundaries.add(clippedStart);
    boundaries.add(clippedEnd + 1);
  }

  const sortedBoundaries = [...boundaries].sort((left, right) => left - right);
  return sortedBoundaries.slice(0, -1).map((start, index) => {
    const end = sortedBoundaries[index + 1]! - 1;
    const isUtr =
      mrnaIntervals.some(
        (interval) =>
          start >= Math.min(interval.start, interval.end) &&
          end <= Math.max(interval.start, interval.end),
      ) &&
      !cdsIntervals.some(
        (interval) =>
          start >= Math.min(interval.start, interval.end) &&
          end <= Math.max(interval.start, interval.end),
      );
    return `${label}\t${start}\t${end}\t${isUtr ? 'UTR' : 'CDS'}`;
  });
}
