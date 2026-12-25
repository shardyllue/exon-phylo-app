export function normalizeProduct(value?: string) {
  return value
    ?.replace(/^LOW QUALITY PROTEIN:\s*/i, '')
    .trim()
    .toLocaleLowerCase('en');
}

export function getTranscriptVariant(product?: string): string | undefined {
  return product
    ?.match(/\b(?:variant|isoform)\s+(X?\d+)\b/i)?.[1]
    ?.toUpperCase();
}
