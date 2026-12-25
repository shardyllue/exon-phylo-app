import { z } from 'zod';
import { xmlText } from './common-schema.js';

export const genBankXmlSchema = z.object({
  GBSet: z.object({
    GBSeq: z.union([
      z.object({}).passthrough(),
      z.array(z.object({}).passthrough()),
    ]),
  }),
});

export const genBankRecordSchema = z
  .object({
    GBSeq_locus: xmlText.optional(),
    GBSeq_length: z
      .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
      .optional(),
    GBSeq_moltype: xmlText.optional(),
    GBSeq_definition: xmlText.optional(),
    'GBSeq_accession-version': xmlText.optional(),
    'GBSeq_primary-accession': xmlText.optional(),
    GBSeq_sequence: z
      .string()
      .regex(/^[ACGTURYSWKMBDHVN*\s.-]*$/i)
      .optional(),
    'GBSeq_feature-table': z
      .object({
        GBFeature: z
          .union([
            z.object({}).passthrough(),
            z.array(z.object({}).passthrough()),
          ])
          .optional(),
      })
      .optional(),
  })
  .passthrough();

const genBankIntervalSchema = z.object({
  GBInterval_from: z.union([
    z.number().int().positive(),
    z.string().regex(/^\d+$/).transform(Number),
  ]),
  GBInterval_to: z.union([
    z.number().int().positive(),
    z.string().regex(/^\d+$/).transform(Number),
  ]),
  GBInterval_accession: z.string().optional(),
});

const genBankQualifierSchema = z.object({
  GBQualifier_name: z.string(),
  GBQualifier_value: z.union([z.string(), z.number()]).transform(String),
});

export const genBankFeatureSchema = z.object({
  GBFeature_key: z.string(),
  GBFeature_location: z.string().optional(),
  GBFeature_intervals: z
    .object({
      GBInterval: z.union([
        genBankIntervalSchema,
        z.array(genBankIntervalSchema),
      ]),
    })
    .optional(),
  GBFeature_quals: z
    .object({
      GBQualifier: z.union([
        genBankQualifierSchema,
        z.array(genBankQualifierSchema),
      ]),
    })
    .optional(),
});
