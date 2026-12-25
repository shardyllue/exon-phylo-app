import { z } from 'zod';
import { xmlText } from './common-schema.js';

const taxonomyNodeSchema: z.ZodType<{
  TaxId?: string;
  ScientificName?: string;
  Rank?: string;
  LineageEx?: { Taxon: unknown };
}> = z
  .object({
    TaxId: xmlText.optional(),
    ScientificName: xmlText.optional(),
    Rank: xmlText.optional(),
    LineageEx: z
      .object({
        Taxon: z.union([
          z.object({}).passthrough(),
          z.array(z.object({}).passthrough()),
        ]),
      })
      .optional(),
  })
  .passthrough();

export const ncbiTaxonomySchema = z.object({
  TaxaSet: z.object({
    Taxon: taxonomyNodeSchema,
  }),
});
