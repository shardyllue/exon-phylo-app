import { z } from 'zod';

export const stringOrNumber = z.union([z.string(), z.number()]).transform(String);
export const nonNegativeInteger = z
  .union([z.string().regex(/^\d+$/).transform(Number), z.number()])
  .pipe(z.number().int().nonnegative());
export const optionalString = z
  .union([z.string(), z.number(), z.null()])
  .transform((value) => (value === null ? undefined : String(value)))
  .optional();
export const optionalNumber = z
  .union([z.number(), z.string(), z.null()])
  .transform((value) => {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
    return undefined;
  })
  .optional();

export const xmlText = z.union([z.string(), z.number()]).transform(String);

export const geneXmlText = z.union([z.string(), z.number()]).transform(String);
