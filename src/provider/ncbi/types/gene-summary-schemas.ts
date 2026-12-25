import { z } from 'zod';
import {
  nonNegativeInteger,
  optionalNumber,
  optionalString,
  stringOrNumber,
} from './common-schema.js';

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
