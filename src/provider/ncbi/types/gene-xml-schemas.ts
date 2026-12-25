import { z } from 'zod';
import { geneXmlText } from './common-schema.js';

export const geneXmlTypeSchema = z.union([
  z.object({ '@_value': z.string().optional() }).passthrough(),
  z.string(),
]);

const geneXmlIntervalSchema = z
  .object({
    'Seq-interval_from': z
      .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
      .pipe(z.number().int().nonnegative()),
    'Seq-interval_to': z
      .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
      .pipe(z.number().int().nonnegative()),
    'Seq-interval_strand': z
      .object({
        'Na-strand': z
          .object({ '@_value': z.string().optional() })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const geneXmlSeqLocSchema = z
  .object({
    'Seq-loc_int': z
      .object({
        'Seq-interval': z.union([
          geneXmlIntervalSchema,
          z.array(geneXmlIntervalSchema),
        ]),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const geneXmlCommentaryProductSchema = z
  .object({
    'Gene-commentary_type': geneXmlTypeSchema.optional(),
    'Gene-commentary_label': geneXmlText.optional(),
    'Gene-commentary_accession': geneXmlText.optional(),
    'Gene-commentary_version': geneXmlText.optional(),
  })
  .passthrough();

const geneXmlCommentarySchema = z
  .object({
    'Gene-commentary_type': geneXmlTypeSchema.optional(),
    'Gene-commentary_accession': geneXmlText.optional(),
    'Gene-commentary_version': geneXmlText.optional(),
    'Gene-commentary_label': geneXmlText.optional(),
    'Gene-commentary_seqs': z
      .object({
        'Seq-loc': z.union([geneXmlSeqLocSchema, z.array(geneXmlSeqLocSchema)]),
      })
      .passthrough()
      .optional(),
    'Gene-commentary_products': z
      .object({
        'Gene-commentary': z.union([
          geneXmlCommentaryProductSchema,
          z.array(geneXmlCommentaryProductSchema),
        ]),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const entrezGeneSchema = z
  .object({
    Entrezgene_type: geneXmlTypeSchema.optional(),
    Entrezgene_gene: z
      .object({
        'Gene-ref': z
          .object({
            'Gene-ref_locus': geneXmlText.optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
    Entrezgene_locus: z
      .union([
        z
          .object({
            'Gene-commentary': z.union([
              geneXmlCommentarySchema,
              z.array(geneXmlCommentarySchema),
            ]),
          })
          .passthrough(),
        z.array(
          z
            .object({
              'Gene-commentary': z.union([
                geneXmlCommentarySchema,
                z.array(geneXmlCommentarySchema),
              ]),
            })
            .passthrough(),
        ),
      ])
      .optional(),
  })
  .passthrough();

export const entrezGeneXmlSchema = z.object({
  'Entrezgene-Set': z.object({
    Entrezgene: z.union([entrezGeneSchema, z.array(entrezGeneSchema)]),
  }),
});
