import { NcbiExon } from '../src/index.js';

const exon = new NcbiExon({
  // Optional. Public E-utilities requests do not require an API key.
  email: 'researcher@example.org',
  // Optional; default is 3 requests per second.
  requestsPerSecond: 2,
});

const matches = await exon.searchGenes({
  organism: 'Genypterus blacodes',
  gene: 'YjmC',
  limit: 10,
});

if (!matches.ok) {
  console.error('Gene search failed:', matches.error);
} else {
  const geneId = matches.data[0]?.id;

  const cds = await exon.getGeneCdsBed(geneId);
  console.log(cds);
}
