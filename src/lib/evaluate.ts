// Scores inferred PKs / FKs against declared constraints (ground truth).

import type { InferenceResult } from './infer.ts';
import type { Dataset, Link, PkGuess } from './model.ts';
import { flat } from './names.ts';

export interface PkRow {
  table: string;
  declared: string[];
  inferred: string[];
  confidence?: number;
  reasons?: string[];
}
export interface FkRow {
  link: Link;
  note?: string /** For wrong-target rows: what inference produced. */;
  inferred?: Link;
}

export interface Evaluation {
  tables: number;
  pk: { declared: number; exact: PkRow[]; wrong: PkRow[]; missed: PkRow[]; extra: PkRow[]; bothNone: number };
  fk: { declared: number; matched: FkRow[]; missed: FkRow[]; wrongTarget: FkRow[]; extra: FkRow[] };
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.map(flat).includes(flat(x)));
const fkKey = (l: Link) => `${l.from}|${[...l.fromColumns].map(flat).sort().join(',')}|${l.to}`;
const colKey = (l: Link) => `${l.from}|${[...l.fromColumns].map(flat).sort().join(',')}`;

export function evaluate(truth: Dataset, result: InferenceResult): Evaluation {
  const pk: Evaluation['pk'] = { declared: 0, exact: [], wrong: [], missed: [], extra: [], bothNone: 0 };
  for (const t of truth.tables) {
    const g: PkGuess | null | undefined = result.pks.get(t.id);
    const row: PkRow = { table: t.id, declared: t.declaredPk, inferred: g?.columns ?? [], confidence: g?.confidence, reasons: g?.reasons };
    if (t.declaredPk.length) pk.declared++;
    if (!t.declaredPk.length && !g) pk.bothNone++;
    else if (!t.declaredPk.length) pk.extra.push(row);
    else if (!g) pk.missed.push(row);
    else if (sameSet(t.declaredPk, g.columns)) pk.exact.push(row);
    else pk.wrong.push(row);
  }

  const fk: Evaluation['fk'] = { declared: truth.declaredLinks.length, matched: [], missed: [], wrongTarget: [], extra: [] };
  const inferredByKey = new Map(result.links.map((l) => [fkKey(l), l]));
  const inferredByCols = new Map(result.links.map((l) => [colKey(l), l]));
  const truthKeys = new Set(truth.declaredLinks.map(fkKey));
  const truthCols = new Set(truth.declaredLinks.map(colKey));
  for (const l of truth.declaredLinks) {
    if (inferredByKey.has(fkKey(l))) fk.matched.push({ link: inferredByKey.get(fkKey(l))! });
    else if (inferredByCols.has(colKey(l))) {
      const got = inferredByCols.get(colKey(l))!;
      const offered = got.alternatives?.includes(l.to) ? ' — correct target offered as an alternative' : '';
      fk.wrongTarget.push({ link: l, inferred: got, note: `inferred -> ${got.to} (${got.reasons.join('; ')})${offered}` });
    } else fk.missed.push({ link: l });
  }
  for (const l of result.links) {
    if (!truthKeys.has(fkKey(l)) && !truthCols.has(colKey(l))) fk.extra.push({ link: l });
  }
  return { tables: truth.tables.length, pk, fk };
}

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : 'n/a');

/** How trustworthy each confidence band is: share of inferred items that match the constraints. */
export function calibration(e: Evaluation): string {
  const fkAll = [...e.fk.matched.map((r) => ({ l: r.link, ok: true })), ...e.fk.extra.map((r) => ({ l: r.link, ok: false }))];
  const pkAll = [...e.pk.exact.map((r) => ({ c: r.confidence ?? 0, ok: true })), ...e.pk.wrong.map((r) => ({ c: r.confidence ?? 0, ok: false }))];
  const band = (lo: number, hi: number) => {
    const f = fkAll.filter((x) => x.l.confidence >= lo && x.l.confidence < hi);
    const p = pkAll.filter((x) => x.c >= lo && x.c < hi);
    return `| ${lo.toFixed(2)}–${hi > 1 ? '1.00' : hi.toFixed(2)} | ${p.filter((x) => x.ok).length}/${p.length} | ${f.filter((x) => x.ok).length}/${f.length} |`;
  };
  return ['| Confidence | PK correct | FK matching a constraint |', '|---|---|---|', band(0.8, 1.01), band(0.65, 0.8), band(0, 0.65)].join('\n');
}

export function summaryLine(e: Evaluation): string {
  const { pk, fk } = e;
  const fkInferred = fk.matched.length + fk.wrongTarget.length + fk.extra.length;
  return [
    `PK exact ${pk.exact.length}/${pk.declared} (${pct(pk.exact.length, pk.declared)})`,
    `wrong ${pk.wrong.length}, missed ${pk.missed.length}, extra ${pk.extra.length}`,
    `| FK recall ${fk.matched.length}/${fk.declared} (${pct(fk.matched.length, fk.declared)})`,
    `precision vs constraints ${pct(fk.matched.length, fkInferred)}`,
    `wrong target ${fk.wrongTarget.length}, missed ${fk.missed.length}, extra ${fk.extra.length}`,
  ].join(', ');
}

export function toMarkdown(title: string, e: Evaluation): string {
  const short = (id: string) => id.split('.').slice(1).join('.');
  const linkStr = (l: Link) => `\`${short(l.from)}(${l.fromColumns.join(', ')})\` → \`${short(l.to)}(${l.toColumns.join(', ')})\``;
  const out: string[] = [
    `### ${title}`,
    '',
    summaryLine(e),
    '',
    calibration(e),
    '',
    '(FK "wrong target" items are excluded from the FK column; all of them are flagged ambiguous below 0.65.)',
    '',
  ];
  const pkTable = (label: string, rows: PkRow[]) => {
    if (!rows.length) return;
    out.push(`**PK ${label} (${rows.length})**`, '', '| Table | Declared | Inferred | Why |', '|---|---|---|---|');
    for (const r of rows)
      out.push(`| ${short(r.table)} | ${r.declared.join(', ') || '—'} | ${r.inferred.join(', ') || '—'} | ${r.reasons?.join('; ') ?? ''} |`);
    out.push('');
  };
  pkTable('wrong', e.pk.wrong);
  pkTable('missed', e.pk.missed);
  pkTable('inferred where none is declared', e.pk.extra);
  const fkList = (label: string, rows: FkRow[], withReasons = false) => {
    if (!rows.length) return;
    out.push(`**FK ${label} (${rows.length})**`, '');
    for (const r of rows)
      out.push(
        `- ${linkStr(r.link)}${r.note ? `: ${r.note}` : ''}${withReasons ? `: ${r.link.reasons.join('; ')} (conf ${r.link.confidence})` : ''}`,
      );
    out.push('');
  };
  fkList('wrong target', e.fk.wrongTarget);
  fkList('missed', e.fk.missed);
  fkList('inferred, not declared (review: many are plausible)', e.fk.extra, true);
  return out.join('\n');
}
