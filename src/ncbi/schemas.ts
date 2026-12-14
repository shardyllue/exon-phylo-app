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
