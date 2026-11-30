// Parses pasted metadata (TSV / CSV, with headers) into a Dataset.
import { type Dataset, type Link, linkId, type OnProgress, type Table } from './model.ts';

/** Canonical field -> accepted header spellings (lowercased, non-alphanumerics removed). */
const HEADER_ALIASES: Record<string, string[]> = {
  catalog: ['tablecatalog', 'catalog', 'database', 'tablecat', 'project'],
  schema: ['tableschema', 'schema', 'dataset', 'tableschem', 'owner'],
  table: ['tablename', 'table', 'name'],
  tableType: ['tabletype', 'kind'],
  column: ['columnname', 'column', 'col'],
  ordinal: ['ordinalposition', 'ordinal', 'position', 'columnid'],
  dataType: ['datatype', 'type', 'columntype', 'fulldatatype'],
  nullable: ['isnullable', 'nullable'],
  pk: ['pkconstraint', 'pk', 'primarykey', 'ispk'],
  fk: ['fkconstraint', 'fk', 'foreignkey'],
  refCatalog: ['refcatalog', 'referencedcatalog'],
  refSchema: ['refschema', 'referencedschema'],
  refTable: ['reftable', 'referencedtable', 'referencedtablename'],
  refColumn: ['refcolumn', 'referencedcolumn', 'referencedcolumnname'],
};

const REQUIRED = ['table', 'column'] as const;

export interface ParseResult {
  dataset: Dataset;
  rowCount: number;
  format: 'tsv' | 'csv';
  mappedHeaders: Record<string, string>;
}

/** Minimal RFC-4180-ish delimited parser (quotes, escaped quotes, CRLF). */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

function mapHeaders(header: string[]): Map<string, number> {
  const normalized = header.map(norm);
  const out = new Map<string, number>();
  const used = new Set<number>();
  // Most specific aliases first, so "table_type" is not taken as "type" for dataType.
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) {
      const idx = normalized.indexOf(alias);
      if (idx >= 0 && !used.has(idx)) {
        out.set(field, idx);
        used.add(idx);
        break;
      }
    }
  }
  return out;
}

const NULLISH = new Set(['', 'null', 'none', '\\n']);
const val = (s: string | undefined) => (s === undefined || NULLISH.has(s.trim().toLowerCase()) ? '' : s.trim());

export function parseMetadata(text: string, onProgress?: OnProgress): ParseResult {
  const nl = text.indexOf('\n');
  const firstLine = nl < 0 ? text : text.slice(0, nl);
  const format = (firstLine.split('\t').length >= firstLine.split(',').length ? 'tsv' : 'csv') as 'tsv' | 'csv';
  onProgress?.('Reading input', `Detected ${format.toUpperCase()} · ${(text.length / 1024).toFixed(0)} KB`);
  const rows = parseDelimited(text, format === 'tsv' ? '\t' : ',');
  if (rows.length < 2) throw new Error('Expected a header row and at least one data row.');
  const headers = mapHeaders(rows[0]);
  for (const r of REQUIRED) {
    if (!headers.has(r)) throw new Error(`Missing required column "${r}". Found: ${rows[0].join(', ')}`);
  }
  const get = (row: string[], f: string) => {
    const i = headers.get(f);
    return i === undefined ? '' : val(row[i]);
  };

  const warnings: string[] = [];
  const tables = new Map<string, Table>();
  // fk constraint key -> { from, to, pairs[] }
  const fks = new Map<string, { from: string; to: string; pairs: [string, string, number][] }>();
  const pkOrder = new Map<string, [string, number][]>();
  let minOrdinal = Infinity;

  const total = rows.length - 1;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (onProgress && r % 250 === 0) {
      onProgress('Ingesting tables', `Table ${tables.size.toLocaleString()} · row ${r.toLocaleString()} of ${total.toLocaleString()}`, r / total);
    }
    const catalog = get(row, 'catalog');
    const schema = get(row, 'schema');
    const name = get(row, 'table');
    const column = get(row, 'column');
    if (!name || !column) continue;
    const id = [catalog, schema, name].filter(Boolean).join('.');
    let t = tables.get(id);
    if (!t) {
      t = { id, catalog, schema, name, type: get(row, 'tableType') || 'TABLE', columns: [], declaredPk: [] };
      tables.set(id, t);
    }
    const ordinalRaw = get(row, 'ordinal');
    const ordinal = ordinalRaw === '' ? t.columns.length : Number(ordinalRaw);
    if (!t.columns.some((c) => c.name === column)) {
      minOrdinal = Math.min(minOrdinal, ordinal);
      const nullableRaw = get(row, 'nullable').toLowerCase();
      t.columns.push({
        name: column,
        ordinal,
        dataType: get(row, 'dataType').toUpperCase(),
        nullable: !(nullableRaw === 'no' || nullableRaw === 'false' || nullableRaw === 'n' || nullableRaw === '0'),
      });
    }
    if (get(row, 'pk')) {
      const list = pkOrder.get(id) ?? [];
      if (!list.some(([c]) => c === column)) list.push([column, ordinal]);
      pkOrder.set(id, list);
    }
    const fk = get(row, 'fk');
    const refTable = get(row, 'refTable');
    if (fk && refTable) {
      const toId = [get(row, 'refCatalog'), get(row, 'refSchema'), refTable].filter(Boolean).join('.');
      const key = `${id}|${fk}`;
      const entry = fks.get(key) ?? { from: id, to: toId, pairs: [] };
      if (!entry.pairs.some(([c]) => c === column)) entry.pairs.push([column, get(row, 'refColumn'), ordinal]);
      fks.set(key, entry);
    }
  }

  onProgress?.('Ingesting tables', `${tables.size.toLocaleString()} tables, ${total.toLocaleString()} rows`, 1);
  // Normalize ordinals to 0-based (Databricks is 0-based, most others are 1-based).
  const shift = Number.isFinite(minOrdinal) && minOrdinal > 0 ? minOrdinal : 0;
  for (const t of tables.values()) {
    for (const c of t.columns) c.ordinal -= shift;
    t.columns.sort((a, b) => a.ordinal - b.ordinal);
    t.declaredPk = (pkOrder.get(t.id) ?? []).sort((a, b) => a[1] - b[1]).map(([c]) => c);
  }

  const declaredLinks: Link[] = [];
  for (const { from, to, pairs } of fks.values()) {
    pairs.sort((a, b) => a[2] - b[2]);
    const fromColumns = pairs.map((p) => p[0]);
    const toColumns = pairs.map((p) => p[1]);
    if (!tables.has(to)) warnings.push(`FK from ${from} references ${to}, which is not in the input.`);
    declaredLinks.push({
      id: linkId(from, fromColumns, to, toColumns),
      from,
      fromColumns,
      to,
      toColumns,
      source: 'declared',
      confidence: 1,
      reasons: ['declared constraint'],
    });
  }

  const dataRows = rows.length - 1;
  if (dataRows === 1000 || dataRows === 10000 || dataRows === 100000) {
    warnings.push(
      `Exactly ${dataRows.toLocaleString()} rows: the results grid may have been truncated. Use "Download full results" instead of copying.`,
    );
  }

  const mappedHeaders: Record<string, string> = {};
  for (const [f, i] of headers) mappedHeaders[f] = rows[0][i];
  return { dataset: { tables: [...tables.values()], declaredLinks, warnings }, rowCount: dataRows, format, mappedHeaders };
}
