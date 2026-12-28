# Exon Phylo API library

Provider-neutral TypeScript gene database ports with an NCBI E-utilities adapter.
All adapter operations return `ApiResult<T>`: successful values carry provider,
request ID, optional warnings and pagination; failures carry a stable error code
and safe diagnostic message. HTTP response objects and upstream payloads are not
exposed.

## Usage

```ts
import { NcbiExon } from '@exon-phylo/api';

const exon = new NcbiExon({
  // Optional. Public E-utilities requests do not require an API key.
  email: 'researcher@example.org',
  // Optional; default is 3 requests per second.
  requestsPerSecond: 3,
});

const matches = await exon.searchGenes({
  organism: 'Homo sapiens',
  gene: 'TP53',
  limit: 10,
});
if (matches.ok) {
  const geneId = matches.data[0]?.id;
  if (geneId) {
    const info = await exon.getGeneInfo(geneId);
    const genomicFasta = await exon.getGeneFasta(geneId);
    const proteinFasta = await exon.getGeneProteinFasta(geneId);
    const transcripts = await exon.getGeneTranscripts(geneId);
    // transcripts.data contains a record per linked RefSeq RNA UID. Coding
    // records expose mRNA and CDS; non-coding/missing-CDS records omit `cds`.
  }
}
```

`SequenceRecord` provides parsed sequence, molecule type, length, accession,
metadata title, and ready-to-use FASTA text. Transcript records include their
full sequence in `sequence`; `mrna` is also set for records whose GenBank
`GBSeq_moltype` is mRNA. CDS sequence is extracted from the GenBank `CDS`
feature coordinates in the mature transcript record. A transcript without a
CDS keeps its sequence and omits `cds`; retrieval failures for only some
transcripts are returned as successful partial data with warnings.

`getGeneProteinFasta` accepts one Gene ID or an array of IDs and follows the
NCBI Gene-to-Protein links. It returns one protein FASTA record per input Gene
ID, using the first linked protein in NCBI's response order. Repeated Gene IDs
in the input array remain separate results. Records include their RefSeq
accession and NCBI title and are marked with molecule type `protein`. Pass
`true` as the optional `subscribe` argument to replace headers with taxonomic
class, order, scientific name, gene name, and the input gene number. For gene
name `YjmC`, array positions 1 and 2 produce headers ending in `..._YjmC1` and
`..._YjmC2`:

```ts
const proteins = await exon.getGeneProteinFasta(
  ['142991958', '142991959'],
  true,
);
if (proteins.ok) {
  for (const protein of proteins.data) {
    console.log(protein.fasta);
    // >Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1
    // MQFWRRLFQISKQQSRLSL...
  }
}
```

`getGeneFasta` accepts one Gene ID or an array of IDs. Pass `true` as the
optional `subscribe` argument to replace each FASTA header with the taxonomic
class, order, scientific name, gene name, and input gene number. Array results
keep input order and receive numbers starting at 1; without `subscribe`, NCBI's
original FASTA header is preserved:

```ts
const fasta = await exon.getGeneFasta(['142991958', '142991958'], true);
if (fasta.ok) {
  console.log(fasta.data[0].fasta); // >Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC1\n...
  console.log(fasta.data[1].fasta); // >Actinopteri_Ophidiiformes_Genypterus_blacodes_YjmC2\n...
}
```

To export genomic CDS coordinates with taxonomic class/order, gene ID, symbol,
and transcript accession in extended BED12, use `getGeneCdsBed`:

```ts
const cdsBed = await exon.getGeneCdsBed('142991958');
if (cdsBed.ok) {
  console.log(cdsBed.data.text); // organism, class, order, range, gene
  console.log(cdsBed.data.bed); // standard BED12 lines
  console.log(cdsBed.data.records); // individual BED12 coordinates and metadata
}
```

For a workflow that needs both outputs for each search hit, use the combined
export methods. They share the gene summary and genomic annotation request;
FASTA falls back to its dedicated endpoint if the annotation response does not
contain the requested sequence. The batch method preloads summaries in groups
and processes at most three genes concurrently while preserving input order:

```ts
const exports = await exon.getGenesBedAndFasta([
  { geneId: '142991958', geneName: 'YjmC', geneNumber: 1 },
  { geneId: '142991959', geneName: 'YjmC', geneNumber: 2 },
]);
for (const { bed, fasta } of exports) {
  if (bed.ok) console.log(bed.data.text);
  if (fasta.ok) console.log(fasta.data.fasta);
}
```

The combined methods return BED and FASTA independently, so a failure in one
format does not discard a successful result in the other. Requests are still
subject to the shared NCBI rate limiter. Transient network errors, HTTP 429, and
temporary server errors are retried twice by default; set `maxRetries` to change
the limit. `Retry-After` is honored, and a 429 pauses other requests using the
same limiter.

The readable `text` / `lines` output pairs genomic CDS and mRNA features by
transcript accession or variant and reports intervals relative to the gene's
genomic location (one-based, inclusive). It splits the gene span at annotated
CDS and exon boundaries from the first BED12 transcript. mRNA exon fragments
outside the CDS are labeled `UTR`; CDS fragments, introns, and regions outside
the selected mRNA remain labeled `CDS`. The label is
`Class_Order_Scientific_name_GeneName<number><TAB>start<TAB>end<TAB>CDS|UTR`.
The optional third argument to `getGeneCdsBed` sets that positive integer
`<number>` (default `1`), allowing callers to label multiple matched gene IDs
as `YjmC1`, `YjmC2`, and so on.
Pass an array of gene IDs to retrieve several genes in one call. Results are
returned in input order and numbered from 1 for that call:

```ts
const genes = await exon.getGeneCdsBed(['142991958', '142991958'], 'YjmC');
if (genes.ok) {
  console.log(genes.data[0].lines[0]); // ..._YjmC1\t...
  console.log(genes.data[1].lines[0]); // ..._YjmC2\t...
}
```

When multiple transcripts are annotated, all remain available in `records` and
`bed`; readable lines use the first returned transcript, preferring a joined
(multi-exon) mRNA when one is available.
Pass the gene label (for example, `YjmC`) as the optional second argument to
`getGeneCdsBed`; without it, the adapter derives a name from NCBI's annotation.
The readable text suffix is the gene number supplied by the caller (default
`1`); BED12 records retain their NCBI transcript accessions and are returned one
per annotated CDS transcript.
Standard genomic BED12 output remains available in `bed` and `records`.

The first 12 columns follow BED12: chromosome accession, zero-based start,
half-open end, name, score, strand, thick start/end, RGB, exon block count,
block sizes and block starts. Additional columns hold scientific name, class,
order, Gene ID, gene symbol, transcript accession, `CDS` and annotated product.
For
`Genypterus blacodes` / `YjmC`, values include class `Actinopteri`, order
`Ophidiiformes`, Gene ID `142991958`, and transcript accessions
`XM_076142168.1` and `XM_076142167.1`. There is one BED line per annotated CDS
transcript; NCBI genomic feature intervals are used so coordinates refer to the
genome, not the spliced transcript. Missing ranks are omitted from optional
metadata and reported in `metadata.warnings`.

CDS and mRNA features are paired by transcript accession, variant, product,
interval containment and finally by genomic interval. When ESummary has no
genomic location (common for prokaryotic genes), `getGeneCdsBed` falls back to
the genomic location in the Entrez Gene XML record and to CDS-only annotations.
For such non-spliced genes the CDS is mapped to itself, so transcript
coordinates equal the CDS length. When a genomic region contains only a `gene`
feature and no matching mRNA or CDS, an empty BED is returned with a warning.

`Exon` delegates only to the `GeneDatabase` and optional `SequenceAligner`
ports. `NcbiExon` wires in the NCBI database; alignment is intentionally an
abstraction only and no alignment algorithm is included.

## NCBI E-utilities behavior

The adapter follows the [NCBI E-utilities documentation](https://www.ncbi.nlm.nih.gov/books/NBK25500/)
and uses the official E-utilities base URL
`https://eutils.ncbi.nlm.nih.gov/entrez/eutils`:

| Operation          | Requests and relevant parameters                                                                                                                                                 | Response handling                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gene search        | `esearch.fcgi?db=gene&term=("organism"[Organism]) AND ("gene"[All Fields])&retmode=json&retmax=...&retstart=...`                                                                 | Validates `esearchresult.count`, `retstart`, `retmax`, and `idlist`, then uses ESummary for stable IDs and optional labels.                                                                                                                                                                                                                                                                     |
| Gene information   | `esummary.fcgi?db=gene&id=...&retmode=json`                                                                                                                                      | Maps the `result.uids` and per-UID records; `genomicinfo` coordinates, names, aliases and organism fields remain optional. Gene ESummary genomic endpoints are zero-based; each endpoint is incremented to expose one-based inclusive `GeneLocation` coordinates and EFetch `seq_start`/`seq_stop` coordinates. Reverse-strand endpoints are normalized low-to-high with `strand=2` for EFetch. |
| Gene genomic FASTA | ESummary for `genomicinfo`, then `efetch.fcgi?db=nuccore&id=<chraccver>&seq_start=...&seq_stop=...&strand=1                                                                      | 2&rettype=fasta&retmode=text`                                                                                                                                                                                                                                                                                                                                                                   | Parses and validates the FASTA header and sequence. The first ESummary genomic assembly location is used; multiple locations produce a warning. |
| RefSeq transcripts | `elink.fcgi?dbfrom=gene&db=nuccore&id=...&linkname=gene_nuccore_refseqrna&retmode=json`, followed by one `efetch.fcgi?db=nuccore&id=<uid>&rettype=gb&retmode=xml` per linked UID | Validates the link IDs and GenBank XML record, reads accession/title/molecule type/sequence, extracts CDS from the `CDS` feature, preserves noncoding transcripts, and warns on absent CDS or partial retrieval.                                                                                                                                                                                |

The XML adapter is based on NCBI GBSeq records where `GBSeq_sequence` is the
complete record sequence and `GBFeature_key=CDS` has a `GBFeature_location`
(observed as a one-based range such as `143..1324` for TP53 transcript
NM_000546.6). Simple and joined CDS ranges, including complement locations,
are extracted from the mature transcript sequence. The ELink
`gene_nuccore_refseqrna` relation can return many
distinct RefSeq RNA UIDs; every linked UID is retrieved, not only the first.
Some linked RNA records are noncoding and have no CDS feature. E-utilities may
return HTTP 429; failures include a safe status and `Retry-After` duration
when supplied. A server-directed wait longer than 30 seconds is reported as a
failure instead of automatically retrying that request.

The default limiter smoothly spaces every NCBI request (including concurrent
workflows) at 3 requests/second. Configure with `requestsPerSecond`. Optional
settings are `baseUrl`, `timeoutMs`, `tool`, `email`, `apiKey`, and search
limits; inject an Axios `client` for tests or custom transport. The default
limiter is shared across default-configured adapter instances; inject the same
`rateLimiter` instance to coordinate custom-configured instances. Basic public
access needs no key. Each adapter instance also keeps bounded in-memory caches:
search pages are reused for one minute, gene summaries for five minutes,
fallback locations for one hour, and taxonomy records for 24 hours.
Overlapping requests for the same IDs share one upstream request. Cache entries
are instance-local and are discarded when the adapter is released. Never put
real credentials in source control.

## Development

```sh
yarn
yarn test
yarn typecheck
yarn lint
yarn format:check
yarn build
```

`yarn playground` runs the manual connectivity example and makes a live NCBI
request. Automated tests mock Axios and do not rely on network availability.
