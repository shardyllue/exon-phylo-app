import { Exon } from '../core/exon.js';
import {
  NcbiGeneDatabase,
  type NcbiGeneDatabaseOptions,
} from './ncbi-gene-database.js';

/** Convenience facade that wires the NCBI gene database into Exon. */
export class NcbiExon extends Exon {
  readonly database: NcbiGeneDatabase;

  constructor(options: NcbiGeneDatabaseOptions = {}) {
    const database = new NcbiGeneDatabase(options);
    super(database);
    this.database = database;
  }
}
