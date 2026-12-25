import { z } from 'zod';
import { genBankFeatureSchema } from '../types/schemas.js';

export function getFeatureQualifiers(
  feature: z.infer<typeof genBankFeatureSchema>,
): Record<string, string[]> {
  const raw = feature.GBFeature_quals?.GBQualifier;
  const qualifiers = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return qualifiers.reduce<Record<string, string[]>>((result, qualifier) => {
    (result[qualifier.GBQualifier_name] ??= []).push(
      qualifier.GBQualifier_value,
    );
    return result;
  }, {});
}

export function getIntervalKey(intervals: Array<{ start: number; end: number }>) {
  if (intervals.length === 0) return '';
  return intervals
    .map(({ start, end }) => `${Math.min(start, end)}-${Math.max(start, end)}`)
    .sort()
    .join(',');
}

