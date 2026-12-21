import { z } from 'zod';

const stringOrNumber = z.union([z.string(), z.number()]).transform(String);
const nonNegativeInteger = z
  .union([z.string().regex(/^\d+$/).transform(Number), z.number()])
  .pipe(z.number().int().nonnegative());
const optionalString = z
  .union([z.string(), z.number(), z.null()])
  .transform((value) => (value === null ? undefined : String(value)))
  .optional();
const optionalNumber = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number), z.null()])
  .transform((value) => value ?? undefined)
  .optional();

export const esearchSchema = z.object({
  esearchresult: z.object({
    count: nonNegativeInteger,
    retstart: nonNegativeInteger,
    retmax: nonNegativeInteger,
    idlist: z.array(stringOrNumber),
  }),
});

const genomicInfoSchema = z.object({
  chrloc: optionalString,
  chraccver: z.string().min(1),
  chrstart: nonNegativeInteger,
  chrstop: nonNegativeInteger,
  exoncount: optionalNumber,
});

export const geneSummarySchema = z.object({
  header: z.object({ type: z.string().optional() }).optional(),
  result: z.record(z.string(), z.unknown()),
});

export const linkSchema = z.object({
  linksets: z.array(
    z.object({
      ids: z.array(stringOrNumber).optional(),
      linksetdbs: z
        .array(
          z.object({
            linkname: z.string().optional(),
            links: z.array(stringOrNumber),
          }),
        )
        .optional(),
    }),
  ),
});

export const geneSummaryRecordSchema = z.object({
  uid: optionalString,
  status: optionalString,
  currentid: optionalString,
  name: optionalString,
  description: optionalString,
  summary: optionalString,
  otheraliases: optionalString,
  nomenclaturename: optionalString,
  chromosome: optionalString,
  maplocation: optionalString,
  mim: z
    .union([
      z.array(z.union([z.string(), z.number()])),
      z.string(),
      z.number(),
      z.null(),
    ])
    .transform((value) => value ?? undefined)
    .optional(),
  nomenclaturestatus: optionalString,
  organism: z
    .object({
      scientificname: optionalString,
      commonname: optionalString,
      taxid: z
        .union([
          z.number(),
          z.string().regex(/^\d+$/).transform(Number),
          z.null(),
        ])
        .transform((value) => value ?? undefined)
        .optional(),
    })
    .optional(),
  genomicinfo: z
    .array(genomicInfoSchema)
    .nullable()
    .optional()
    .transform((value) => value ?? []),
});

const xmlText = z.union([z.string(), z.number()]).transform(String);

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
