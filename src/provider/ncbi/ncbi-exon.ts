import { Exon } from '../../core/GeneDatabase/index.js';
import { NcbiGeneDatabase, type GeneExportRequest } from './index.js';
import type { NcbiGeneDatabaseOptions } from './types/options.js';

/** Convenience facade that wires the NCBI gene database into Exon. */
export class NcbiExon extends Exon {
  readonly database: NcbiGeneDatabase;

  constructor(options: NcbiGeneDatabaseOptions = {}) {
    const database = new NcbiGeneDatabase(options);
    super(database);
    this.database = database;
  }

  getGeneBedAndFasta(request: GeneExportRequest) {
    return this.database.getGeneBedAndFasta(request);
  }

  getGenesBedAndFasta(requests: readonly GeneExportRequest[]) {
    return this.database.getGenesBedAndFasta(requests);
  }
}
