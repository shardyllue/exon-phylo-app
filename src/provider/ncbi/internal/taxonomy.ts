import { XMLParser } from 'fast-xml-parser';
import { ncbiTaxonomySchema } from '../types/schemas.js';

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

export function parseTaxonomy(
  xml: string,
  invalidPayload: (source: string, cause: unknown) => Error,
) {
  let parsedXml: unknown;
  try {
    parsedXml = xmlParser.parse(xml);
  } catch (error) {
    throw invalidPayload('EFetch taxonomy XML', error);
  }
  const parsed = ncbiTaxonomySchema.safeParse(parsedXml);
  if (!parsed.success)
    throw invalidPayload('EFetch taxonomy XML', parsed.error);

  const nodes = parsed.data.TaxaSet.Taxon.LineageEx?.Taxon;
  const lineage =
    nodes === undefined ? [] : Array.isArray(nodes) ? nodes : [nodes];
  return {
    taxonomicClass: lineage.find((node) => node.Rank === 'class')
      ?.ScientificName,
    taxonomicOrder: lineage.find((node) => node.Rank === 'order')
      ?.ScientificName,
  };
}
