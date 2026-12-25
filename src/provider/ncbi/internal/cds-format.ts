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

export function buildGeneRelativeCdsLines(
  geneLength: number,
  featureIntervals: Array<{ start: number; end: number }>,
  label: string,
): string[] {
  const boundaries = new Set([1, geneLength + 1]);
  for (const interval of featureIntervals) {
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
    return `${label}\t${start}\t${end}\tCDS`;
  });
}

