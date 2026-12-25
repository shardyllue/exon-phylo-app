import { z } from 'zod';
import { nonNegativeInteger, stringOrNumber } from './common-schema.js';

export const esearchSchema = z.object({
  esearchresult: z.object({
    count: nonNegativeInteger,
    retstart: nonNegativeInteger,
    retmax: nonNegativeInteger,
    idlist: z.array(stringOrNumber),
  }),
});
