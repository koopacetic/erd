// Core data model shared by the parser, inference, UI and worker.

export interface Column {
  name: string;
  /** 0-based position within the table (normalized across dialects). */
  ordinal: number;
  dataType: string;
  nullable: boolean;
}

export interface Table {
  /** catalog.schema.table */
  id: string;
  catalog: string;
  schema: string;
  name: string;
  type: string;
  columns: Column[];
  /** Declared PK columns, in key order. Empty when none is declared. */
  declaredPk: string[];
}

export type LinkSource = 'declared' | 'inferred' | 'user';

export interface Link {
  id: string;
  from: string;
  fromColumns: string[];
  to: string;
  toColumns: string[];
  source: LinkSource;
  confidence: number;
  reasons: string[];
  /** Role prefix for role-playing FKs, e.g. "order" in order_date_key. */
  role?: string;
  /** Other plausible targets when the choice was ambiguous. */
  alternatives?: string[];
  /** Review state. Declared and high-confidence links start accepted. */
  status?: LinkStatus;
}

/** Several plausible targets and none clearly preferred (shown as a choice on Resolve links). */
export const isAmbiguous = (l: Link) => !!l.alternatives?.length && l.reasons.some((r) => r.startsWith('ambiguous'));

export type LinkStatus = 'accepted' | 'pending' | 'rejected';
/** Inferred links at or above this confidence start accepted. */
export const AUTO_ACCEPT = 0.8;

export interface PkGuess {
  columns: string[];
  source: 'declared' | 'inferred' | 'user';
  confidence: number;
  reasons: string[];
}

export interface Dataset {
  tables: Table[];
  declaredLinks: Link[];
  warnings: string[];
}

/** Progress callback: a stage name, an optional detail line and an optional 0..1 fraction. */
export type OnProgress = (stage: string, detail?: string, fraction?: number) => void;

export function linkId(from: string, fromColumns: string[], to: string, toColumns: string[]): string {
  return `${from}(${fromColumns.join(',')})->${to}(${toColumns.join(',')})`;
}
