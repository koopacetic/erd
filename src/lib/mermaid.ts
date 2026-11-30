// Mermaid `erDiagram` export of the current view.
import type { Link, PkGuess, Table } from './model.ts';
import { flat } from './names.ts';
import type { Detail, EdgeLabel } from './view.ts';

export interface MermaidInput {
  tableIds: string[];
  byId: Map<string, Table>;
  pks: Map<string, PkGuess | null>;
  links: Link[];
  detail: Detail;
  edgeLabel: EdgeLabel;
  showSelf: boolean;
}

/** Mermaid identifiers: letters, digits, _ and - only. */
const ident = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^(?=\d)/, '_');
const typeName = (t: string) =>
  t
    .toLowerCase()
    .replace(/\(.*$/, '')
    .replace(/[^a-z0-9_]/g, '_') || 'string';
const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;

export function toMermaid(i: MermaidInput): string {
  const ids = new Set(i.tableIds);
  const links = i.links.filter((l) => l.status !== 'rejected' && ids.has(l.from) && ids.has(l.to) && (i.showSelf || l.from !== l.to));
  const fkCols = new Map<string, Set<string>>();
  for (const l of links) {
    const s = fkCols.get(l.from) ?? new Set<string>();
    for (const c of l.fromColumns) s.add(flat(c));
    fkCols.set(l.from, s);
  }
  // Short names when unique, schema-qualified otherwise.
  const counts = new Map<string, number>();
  for (const id of ids) {
    const n = i.byId.get(id)!.name;
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const nameOf = (id: string) => {
    const t = i.byId.get(id)!;
    return ident(counts.get(t.name)! > 1 ? `${t.schema}_${t.name}` : t.name);
  };
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));

  const out: string[] = [`%% ERD Explorer export: ${ids.size} tables, ${links.length} relationships`, 'erDiagram'];
  for (const id of [...ids].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) {
    const t = i.byId.get(id)!;
    const pk = new Set((i.pks.get(id)?.columns ?? []).map(flat));
    const fk = fkCols.get(id) ?? new Set<string>();
    const cols =
      i.detail === 'names'
        ? linked.has(id)
          ? []
          : t.columns.filter((c) => pk.has(flat(c.name)))
        : i.detail === 'keys'
          ? t.columns.filter((c) => pk.has(flat(c.name)) || fk.has(flat(c.name)))
          : t.columns;
    if (!cols.length) {
      if (!linked.has(id)) out.push(`  ${nameOf(id)} {`, '    string _no_columns_shown', '  }');
      continue;
    }
    out.push(`  ${nameOf(id)} {`);
    for (const c of cols) {
      const keys = [pk.has(flat(c.name)) && 'PK', fk.has(flat(c.name)) && 'FK'].filter(Boolean).join(', ');
      out.push(`    ${typeName(c.dataType)} ${ident(c.name)}${keys ? ` ${keys}` : ''}`);
    }
    out.push('  }');
  }
  for (const l of links) {
    const from = i.byId.get(l.from)!;
    // FK side is "many"; the PK side is "exactly one", or "zero or one" if the FK column is nullable.
    const nullable = l.fromColumns.some((c) => from.columns.find((x) => flat(x.name) === flat(c))?.nullable);
    const line = l.source === 'declared' ? '--' : '..';
    const label = edgeLabelText(l, i.edgeLabel);
    out.push(`  ${nameOf(l.from)} }o${line}${nullable ? 'o|' : '||'} ${nameOf(l.to)} : ${quote(label)}`);
  }
  return `${out.join('\n')}\n`;
}

function edgeLabelText(l: Link, mode: EdgeLabel): string {
  if (mode === 'role') return l.role ?? '';
  const from = l.fromColumns.join(', ');
  const to = l.toColumns.join(', ');
  if (mode === 'pkfk' && flat(from) !== flat(to)) return `${to} - ${from}`;
  return from; // Mermaid needs some label; the join column is the most useful default.
}
