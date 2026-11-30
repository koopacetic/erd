// Lexical normalization of table and column names.
//
// Works on two kinds of names:
//  - separated names (snake_case, kebab, CamelCase): split into tokens
//  - unseparated lowercase names (Unity Catalog lowercases CamelCase sources,
//    e.g. FactInternetSales -> factinternetsales): matched as plain strings

/** Table-name prefixes that mark a table's role rather than its entity. */
export const TABLE_PREFIXES = ['dim', 'd', 'fact', 'fct', 'f', 'stg', 'int', 'tbl', 'bridge', 'brg', 'xref', 'lkp', 'ref', 'raw', 'src'];
/** Decorative table-name suffixes. "history" is deliberately NOT stripped: it is a signal. */
export const TABLE_SUFFIXES = ['tn', 'tbl', 'table', 'v', 'vw', 'view', 'snapshot', 'current', 'scd2'];
/** Column suffixes that mark a key column, strongest first. */
export const STRONG_KEY_SUFFIXES = ['key', 'id', 'sk', 'pk', 'code', 'bk'];

export function tokenize(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function singularize(word: string): string {
  if (word.length <= 3) return word;
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(word)) return word;
  if (/uses$/.test(word)) return word.slice(0, -2);
  if (/(x|ch|sh|ss)es$/.test(word)) return word.slice(0, -2);
  if (/s$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Concatenated, lowercase, separator-free form used for all comparisons. */
export const flat = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface EntityName {
  /** Entity in flat form, e.g. "invoice" for fact_invoices / invoice_tn / dimInvoice. */
  entity: string;
  /** Full table name in flat form (singularized), e.g. "factcallcenter". */
  full: string;
  /** The stripped prefix, if any (e.g. "dim", "fact"). */
  prefix?: string;
}

export function entityOf(tableName: string): EntityName {
  const tokens = tokenize(tableName);
  const full = singularize(flat(tableName));
  if (tokens.length > 1) {
    const t = [...tokens];
    let prefix: string | undefined;
    if (TABLE_PREFIXES.includes(t[0]) && t.length > 1) prefix = t.shift();
    if (TABLE_SUFFIXES.includes(t[t.length - 1]) && t.length > 1) t.pop();
    t[t.length - 1] = singularize(t[t.length - 1]);
    return { entity: t.join(''), full, prefix };
  }
  // Unseparated name: strip multi-letter prefixes/suffixes only when a
  // meaningful remainder (>= 4 chars) is left, so "factory" stays "factory".
  let s = tokens[0] ?? flat(tableName);
  let prefix: string | undefined;
  for (const p of [...TABLE_PREFIXES].filter((p) => p.length >= 3).sort((a, b) => b.length - a.length)) {
    if (s.startsWith(p) && s.length - p.length >= 4) {
      prefix = p;
      s = s.slice(p.length);
      break;
    }
  }
  for (const x of [...TABLE_SUFFIXES].filter((x) => x.length >= 3).sort((a, b) => b.length - a.length)) {
    if (s.endsWith(x) && s.length - x.length >= 4) {
      s = s.slice(0, -x.length);
      break;
    }
  }
  return { entity: singularize(s), full, prefix };
}

/**
 * Per-table column prefix (TPC style): every column starts with the same short
 * abbreviation of the table name, e.g. store_sales.ss_*, partsupp.ps_*,
 * inventory.inv_*, date_dim.d_*. Returns the prefix without the separator, or null.
 *
 * The prefix must be 1-4 chars, an in-order subsequence of the table name that
 * starts at its first letter, and not a whole word of the table name
 * (dim_date.date_key is a real name, not a prefix).
 */
export function columnPrefix(tableName: string, columns: string[]): string | null {
  if (columns.length < 2) return null;
  const m = /^([a-z]{1,4})_./i.exec(columns[0]);
  if (!m) return null;
  const p = m[1].toLowerCase();
  if (!columns.every((c) => c.toLowerCase().startsWith(`${p}_`) && c.length > p.length + 1)) return null;
  if (tokenize(tableName).includes(p)) return null;
  const t = flat(tableName);
  if (t[0] !== p[0]) return null;
  let i = 0;
  for (const ch of p) {
    i = t.indexOf(ch, i);
    if (i < 0) return null;
    i++;
  }
  return p;
}

export interface KeyParts {
  /** Flat stem without the key suffix, singularized: "salesorder" for sales_order_id. */
  stem: string;
  suffix: string;
  /** True when the name has separators, so token boundaries are known. */
  separated: boolean;
}

/** Splits a key-like column name into stem + suffix. Returns null if not key-like. */
export function keyParts(column: string, suffixes: string[] = STRONG_KEY_SUFFIXES): KeyParts | null {
  const tokens = tokenize(column);
  if (tokens.length > 1) {
    const last = tokens[tokens.length - 1];
    if (!suffixes.includes(last)) return null;
    const stemTokens = tokens.slice(0, -1);
    stemTokens[stemTokens.length - 1] = singularize(stemTokens[stemTokens.length - 1]);
    return { stem: stemTokens.join(''), suffix: last, separated: true };
  }
  const s = tokens[0] ?? '';
  // rowguid / uuid are row identifiers, not "rowgu" + "id".
  if (/(guid|uuid)$/.test(s)) return null;
  for (const suf of suffixes) {
    if (s.endsWith(suf) && s.length - suf.length >= 3) {
      return { stem: singularize(s.slice(0, -suf.length)), suffix: suf, separated: false };
    }
  }
  return null;
}

export const isStrongKeyLike = (column: string) => keyParts(column) !== null;

/** Weak key-likeness additionally accepts *_number (degenerate keys like order numbers). */
export const isWeakKeyLike = (column: string) => keyParts(column, [...STRONG_KEY_SUFFIXES, 'number', 'num', 'no']) !== null;

const TYPE_FAMILIES: [RegExp, string][] = [
  [/^(TINYINT|SMALLINT|INT|INTEGER|BIGINT|LONG|SHORT|BYTE|INT64|NUMBER)$/, 'int'],
  [/^(DECIMAL|NUMERIC|DEC|BIGNUMERIC)/, 'decimal'],
  [/^(STRING|VARCHAR|CHAR|TEXT|NVARCHAR|NCHAR|CHARACTER)/, 'string'],
  [/^(DATE)$/, 'date'],
  [/^(TIMESTAMP|DATETIME|TIMESTAMP_NTZ|TIMESTAMP_LTZ)/, 'timestamp'],
  [/^(BOOLEAN|BOOL|BIT)$/, 'bool'],
  [/^(DOUBLE|FLOAT|REAL|FLOAT64)$/, 'float'],
  [/^(BINARY|VARBINARY|BYTES)$/, 'binary'],
];

export function typeFamily(dataType: string): string {
  const t = dataType.toUpperCase().replace(/\(.*$/, '').trim();
  for (const [re, fam] of TYPE_FAMILIES) if (re.test(t)) return fam;
  return t ? 'other' : 'unknown';
}

/** True unless both types are known and clearly incompatible as join keys. */
export function typesCompatible(a: string, b: string): boolean {
  const fa = typeFamily(a);
  const fb = typeFamily(b);
  if (fa === 'unknown' || fb === 'unknown' || fa === 'other' || fb === 'other') return true;
  if (fa === fb) return true;
  const numeric = new Set(['int', 'decimal']);
  return numeric.has(fa) && numeric.has(fb);
}

export const isDateLike = (dataType: string) => ['date', 'timestamp'].includes(typeFamily(dataType));
