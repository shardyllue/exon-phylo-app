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
  console.log('Gene search:', matches.data);
  const geneId = matches.data[0]?.id;

  if (!geneId) {
    console.error('NCBI returned no genes matching the search.');
  } else {
    const [info, genomicFasta, transcripts] = await Promise.all([
      exon.getGeneInfo(geneId),
      exon.getGeneFasta(geneId),
      exon.getGeneTranscripts(geneId),
    ]);

    if (info.ok) console.log('Gene information:', info.data);
    else console.error('Gene information failed:', info.error);

    if (genomicFasta.ok) console.log('Genomic FASTA:', genomicFasta.data.fasta);
    else console.error('Genomic FASTA retrieval failed:', genomicFasta.error);

    if (transcripts.ok) {
      console.log(
        'Transcripts:',
        transcripts.data.map((transcript) => ({
          accession: transcript.accession,
          title: transcript.title,
          moleculeType: transcript.moleculeType,
          mrnaFasta: transcript.mrna?.fasta,
          cdsFasta: transcript.cds?.fasta,
        })),
      );
      if (transcripts.metadata.warnings?.length) {
        console.warn(
          'Transcript retrieval warnings:',
          transcripts.metadata.warnings,
        );
      }
    } else {
      console.error('Transcript retrieval failed:', transcripts.error);
    }

    const cdsBed = await exon.getGeneCdsBed(geneId, 'YjmC');
    if (cdsBed.ok) {
      console.log('CDS summary lines:\n' + cdsBed.data.text);
      console.log('BED12 file contents:\n' + cdsBed.data.bed);
      if (cdsBed.metadata.warnings?.length) {
        console.warn('CDS BED warnings:', cdsBed.metadata.warnings);
      }
    } else {
      console.error('CDS BED retrieval failed:', cdsBed.error);
    }
  }
}
