import { XMLParser } from 'fast-xml-parser';
import type { GeneLocation } from '../../../types/index.js';
import { entrezGeneXmlSchema, geneXmlTypeSchema } from '../types/schemas.js';

const geneXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

export function parseGeneXmlLocation(
  xml: string,
  invalidPayload: (source: string, cause: unknown) => Error,
): GeneLocation | undefined {
  let parsedXml: unknown;
  try {
    parsedXml = geneXmlParser.parse(xml);
  } catch (error) {
    throw invalidPayload('EFetch Gene XML', error);
  }
  const parsed = entrezGeneXmlSchema.safeParse(parsedXml);
  if (!parsed.success) throw invalidPayload('EFetch Gene XML', parsed.error);
  const genes = parsed.data['Entrezgene-Set'].Entrezgene;
  const gene = Array.isArray(genes) ? genes[0] : genes;
  if (!gene) return undefined;

  const loci = gene.Entrezgene_locus;
  const blocks = loci ? (Array.isArray(loci) ? loci : [loci]) : [];
  for (const block of blocks) {
    const commentaries = block['Gene-commentary'];
    const entries = Array.isArray(commentaries) ? commentaries : [commentaries];
    for (const commentary of entries) {
      if (!commentary) continue;
      const type = geneXmlTypeValue(commentary['Gene-commentary_type']);
      if (type !== 'genomic') continue;
      const accessionBase = commentary['Gene-commentary_accession'];
      if (!accessionBase) continue;
      const version = commentary['Gene-commentary_version'];
      const accession = version ? `${accessionBase}.${version}` : accessionBase;
      const locations = commentary['Gene-commentary_seqs']?.['Seq-loc'];
      const locationEntries = Array.isArray(locations)
        ? locations
        : locations
          ? [locations]
          : [];
      for (const location of locationEntries) {
        const rawIntervals = location['Seq-loc_int']?.['Seq-interval'];
        const intervals = Array.isArray(rawIntervals)
          ? rawIntervals
          : rawIntervals
            ? [rawIntervals]
            : [];
        const interval = intervals[0];
        if (!interval) continue;
        const start =
          Math.min(interval['Seq-interval_from'], interval['Seq-interval_to']) +
          1;
        const stop =
          Math.max(interval['Seq-interval_from'], interval['Seq-interval_to']) +
          1;
        const strand =
          interval['Seq-interval_strand']?.['Na-strand']?.['@_value'];
        return {
          accession,
          start,
          stop,
          strand:
            strand === 'minus'
              ? 'reverse'
              : strand === 'plus'
                ? 'forward'
                : 'unknown',
        };
      }
    }
  }
  return undefined;
}

function geneXmlTypeValue(
  value: ReturnType<typeof geneXmlTypeSchema.parse> | undefined,
): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : value['@_value'];
}
