// Summary numbers and review queues for the Resolve links page.
import { AUTO_ACCEPT, type Column, type Dataset, isAmbiguous, type Link, type PkGuess, type Table } from './model.ts';
import { entityOf, flat, keyParts } from './names.ts';

export interface Stats {
  tables: number;
  columns: number;
  catalogs: number;
  schemas: number;
  views: number;
  pk: { declared: number; inferredHigh: number; inferredReview: number; none: number; viewsSkipped: number; noFks: number };
  fk: { declared: number; inferredHigh: number; inferredReview: number; ambiguous: number; rejected: number; manual: number };
  unlinkedColumns: number;
  orphans: number;
}

export type StatFilter =
  | 'pk-declared'
  | 'pk-high'
  | 'pk-review'
  | 'pk-none'
  | 'pk-nofk'
  | 'fk-declared'
  | 'fk-high'
  | 'fk-review'
  | 'fk-ambiguous'
  | 'fk-rejected'
  | 'fk-manual'
  | 'col-unlinked'
  | 'orphans';

/** Categories where the user is expected to do something. */
export const ACTIONABLE = new Set<StatFilter>(['pk-review', 'pk-none', 'pk-nofk', 'fk-review', 'fk-ambiguous', 'col-unlinked', 'orphans']);

export const isView = (type: string) => /VIEW/i.test(type);

export function pkCategory(pk: PkGuess | null | undefined): 'pk-declared' | 'pk-high' | 'pk-review' | 'pk-none' {
  if (!pk) return 'pk-none';
  if (pk.source !== 'inferred') return 'pk-declared';
  return pk.confidence >= AUTO_ACCEPT ? 'pk-high' : 'pk-review';
}

export function linkCategory(l: Link): StatFilter {
  if (l.status === 'rejected') return 'fk-rejected';
  if (l.source === 'declared') return 'fk-declared';
  if (l.source === 'user' && !isAmbiguous(l)) return 'fk-manual';
  if (isAmbiguous(l) && l.status !== 'accepted') return 'fk-ambiguous';
  return l.confidence >= AUTO_ACCEPT || l.status === 'accepted' ? 'fk-high' : 'fk-review';
}

const live = (links: Link[]) => links.filter((l) => l.status !== 'rejected');

/** Tables with a PK but no outgoing FK: often fine (dimensions), sometimes a missed link. */
export function tablesWithPkNoFks(ds: Dataset, pks: Map<string, PkGuess | null>, links: Link[], reviewed: Set<string>): Table[] {
  const hasOut = new Set(live(links).map((l) => l.from));
  return ds.tables.filter((t) => !isView(t.type) && pks.get(t.id) && !hasOut.has(t.id) && !reviewed.has(`table:${t.id}`));
}

/** Key-looking columns (…_id, …_key, …_code) that take part in no link and aren't the table's own single-column PK. */
export function unlinkedKeyColumns(
  ds: Dataset,
  pks: Map<string, PkGuess | null>,
  links: Link[],
  reviewed: Set<string>,
): { table: Table; column: Column }[] {
  const used = new Set<string>();
  for (const l of live(links)) {
    for (const c of l.fromColumns) used.add(`${l.from}|${flat(c)}`);
    for (const c of l.toColumns) used.add(`${l.to}|${flat(c)}`);
  }
  const out: { table: Table; column: Column }[] = [];
  for (const t of ds.tables) {
    if (isView(t.type)) continue;
    const pk = pks.get(t.id);
    const ownKey = pk && pk.columns.length === 1 ? flat(pk.columns[0]) : null;
    const pkCols = new Set((pk?.columns ?? []).map(flat));
    const { entity, full } = entityOf(t.name);
    for (const c of t.columns) {
      const f = flat(c.name);
      const kp = keyParts(c.name);
      if (f === ownKey || used.has(`${t.id}|${f}`) || !kp) continue;
      // The table's own key inside a composite PK (email_address.email_address_id) isn't a missing FK.
      if (pkCols.has(f) && (kp.stem === entity || kp.stem === full)) continue;
      // Business / natural keys (customer_alternate_key, product_bk) identify rows; they don't point anywhere.
      if (kp.suffix === 'bk' || /(alternate|natural|business|surrogate)$/.test(kp.stem)) continue;
      if (reviewed.has(`col:${t.id}|${f}`)) continue;
      out.push({ table: t, column: c });
    }
  }
  return out;
}

export function orphanTables(ds: Dataset, links: Link[], reviewed: Set<string>): Table[] {
  const linked = new Set(live(links).flatMap((l) => [l.from, l.to]));
  return ds.tables.filter((t) => !linked.has(t.id) && !reviewed.has(`table:${t.id}`));
}

export function computeStats(ds: Dataset, pks: Map<string, PkGuess | null>, links: Link[], reviewed: Set<string>): Stats {
  const s: Stats = {
    tables: ds.tables.length,
    columns: ds.tables.reduce((n, t) => n + t.columns.length, 0),
    catalogs: new Set(ds.tables.map((t) => t.catalog)).size,
    schemas: new Set(ds.tables.map((t) => `${t.catalog}.${t.schema}`)).size,
    views: ds.tables.filter((t) => isView(t.type)).length,
    pk: { declared: 0, inferredHigh: 0, inferredReview: 0, none: 0, viewsSkipped: 0, noFks: tablesWithPkNoFks(ds, pks, links, reviewed).length },
    fk: { declared: 0, inferredHigh: 0, inferredReview: 0, ambiguous: 0, rejected: 0, manual: 0 },
    unlinkedColumns: unlinkedKeyColumns(ds, pks, links, reviewed).length,
    orphans: orphanTables(ds, links, reviewed).length,
  };
  for (const t of ds.tables) {
    if (isView(t.type)) {
      s.pk.viewsSkipped++;
      continue;
    }
    const c = pkCategory(pks.get(t.id));
    if (c === 'pk-declared') s.pk.declared++;
    else if (c === 'pk-high') s.pk.inferredHigh++;
    else if (c === 'pk-review') s.pk.inferredReview++;
    else s.pk.none++;
  }
  for (const l of links) {
    const c = linkCategory(l);
    if (c === 'fk-rejected') s.fk.rejected++;
    else if (c === 'fk-declared') s.fk.declared++;
    else if (c === 'fk-manual') s.fk.manual++;
    else if (c === 'fk-ambiguous') s.fk.ambiguous++;
    else if (c === 'fk-high') s.fk.inferredHigh++;
    else s.fk.inferredReview++;
  }
  return s;
}
