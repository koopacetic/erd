import { describe, expect, it } from 'vitest';
import { infer } from './infer.ts';
import { entityOf, keyParts, singularize, typesCompatible } from './names.ts';
import { parseMetadata } from './parse.ts';

describe('names', () => {
  it('maps table-name variants to one entity', () => {
    for (const n of ['invoice_tn', 'invoices', 'fact_invoice', 'dim_invoice', 'DimInvoice', 'diminvoice']) {
      expect(entityOf(n).entity).toBe('invoice');
    }
  });
  it('keeps short or ambiguous names intact', () => {
    expect(entityOf('factory').entity).toBe('factory');
    expect(entityOf('status').entity).toBe('status');
  });
  it('singularizes common plurals', () => {
    expect(singularize('categories')).toBe('category');
    expect(singularize('addresses')).toBe('address');
    expect(singularize('statuses')).toBe('status');
    expect(singularize('orders')).toBe('order');
  });
  it('splits key columns', () => {
    expect(keyParts('sales_order_id')).toMatchObject({ stem: 'salesorder', suffix: 'id', separated: true });
    expect(keyParts('customerkey')).toMatchObject({ stem: 'customer', suffix: 'key', separated: false });
    expect(keyParts('order_qty')).toBeNull();
  });
  it('checks join type compatibility', () => {
    expect(typesCompatible('INT', 'BIGINT')).toBe(true);
    expect(typesCompatible('STRING', 'INT')).toBe(false);
  });
});

const TSV = [
  'table_catalog\ttable_schema\ttable_name\ttable_type\tcolumn_name\tordinal_position\tdata_type\tis_nullable',
  'c\ts\tdim_job\tMANAGED\tjob_key\t0\tINT\tNO',
  'c\ts\tdim_job\tMANAGED\tjob_name\t1\tSTRING\tYES',
  'c\ts\tdim_date\tMANAGED\tdate_key\t0\tINT\tNO',
  'c\ts\tfact_job_completion\tMANAGED\tjob_key\t0\tINT\tNO',
  'c\ts\tfact_job_completion\tMANAGED\tcompleted_date_key\t1\tINT\tNO',
  'c\ts\tfact_job_completion\tMANAGED\tduration_sec\t2\tDOUBLE\tYES',
].join('\n');

describe('parse + infer', () => {
  it('parses TSV and normalizes 0-based ordinals', () => {
    const { dataset, format } = parseMetadata(TSV);
    expect(format).toBe('tsv');
    expect(dataset.tables).toHaveLength(3);
    expect(dataset.tables[0].columns[0].ordinal).toBe(0);
  });
  it('infers Kimball PKs, plain FKs and role-playing FKs', () => {
    const { pks, links } = infer(parseMetadata(TSV).dataset);
    expect(pks.get('c.s.dim_job')?.columns).toEqual(['job_key']);
    expect(pks.get('c.s.dim_date')?.columns).toEqual(['date_key']);
    const l = links.map((x) => `${x.from}.${x.fromColumns[0]}->${x.to}${x.role ? `[${x.role}]` : ''}`);
    expect(l).toContain('c.s.fact_job_completion.job_key->c.s.dim_job');
    expect(l).toContain('c.s.fact_job_completion.completed_date_key->c.s.dim_date[completed]');
  });
  it('reads CSV with quoted fields', () => {
    const csv = 'table_name,column_name,data_type\n"a,b",id,INT\nc,"x ""y""",STRING\n';
    const { dataset } = parseMetadata(csv);
    expect(dataset.tables.map((t) => t.name)).toEqual(['a,b', 'c']);
    expect(dataset.tables[1].columns[0].name).toBe('x "y"');
  });
});

import { tablesWithPkNoFks, unlinkedKeyColumns } from './stats.ts';
import { suggestTargets } from './suggest.ts';

describe('review queues + suggestions', () => {
  const tsv = [
    'table_name\tcolumn_name\tordinal_position\tdata_type\tis_nullable',
    'product\tproduct_id\t1\tINT\tNO',
    'product\trowguid\t2\tSTRING\tNO',
    'product_model\tproduct_model_id\t1\tINT\tNO',
    'bill_of_materials\tbill_of_materials_id\t1\tINT\tNO',
    'bill_of_materials\tproduct_assembly_id\t2\tINT\tYES',
  ].join('\n');
  const ds = parseMetadata(tsv).dataset;
  const { pks, links } = infer(ds);

  it('does not treat rowguid as a key', () => {
    expect(keyParts('rowguid')).toBeNull();
  });
  it('lists key-like columns nobody links', () => {
    expect(unlinkedKeyColumns(ds, pks, links, new Set()).map((x) => x.column.name)).toEqual(['product_assembly_id']);
    expect(unlinkedKeyColumns(ds, pks, links, new Set(['col:bill_of_materials|productassemblyid']))).toHaveLength(0);
  });
  it('lists tables with a PK but no FKs', () => {
    expect(
      tablesWithPkNoFks(ds, pks, links, new Set())
        .map((t) => t.name)
        .sort(),
    ).toEqual(['bill_of_materials', 'product', 'product_model']);
  });
  it('suggests the table a column mentions', () => {
    const s = suggestTargets('product_assembly_id', 'bill_of_materials', ds.tables, pks);
    expect(s[0].table.name).toBe('product');
    expect(s[0].column).toBe('product_id');
  });
  it('honours a user-chosen PK', () => {
    const r = infer(ds, { pkOverrides: { product_model: ['product_model_id'], product: [] } });
    expect(r.pks.get('product')).toBeNull();
    expect(r.pks.get('product_model')?.source).toBe('user');
  });
});

import { toMermaid } from './mermaid.ts';

describe('mermaid export', () => {
  it('writes entities, keys and FK -> PK relationships', () => {
    const ds = parseMetadata(TSV).dataset;
    const { pks, links } = infer(ds);
    const byId = new Map(ds.tables.map((t) => [t.id, t]));
    const m = toMermaid({ tableIds: ds.tables.map((t) => t.id), byId, pks, links, detail: 'keys', edgeLabel: 'none', showSelf: true });
    expect(m).toContain('erDiagram');
    expect(m).toContain('  dim_job {\n    int job_key PK\n  }');
    expect(m).toContain('fact_job_completion }o..|| dim_job : "job_key"');
    expect(m).toContain('fact_job_completion }o..|| dim_date : "completed_date_key"');
  });
});

import { buildExportFile, readExportFile } from './exportFile.ts';
import { defaultView } from './view.ts';

describe('export file round trip', () => {
  it('restores input, edits, decisions and view', () => {
    const ds = parseMetadata(TSV).dataset;
    const { links } = infer(ds);
    const view = { ...defaultView(ds.tables, links), layout: 'layered' as const };
    const edits = { pkOverrides: { 'c.s.dim_job': ['job_key'] }, manualLinks: [], reviewed: ['table:c.s.dim_date'] };
    const f = buildExportFile({ label: 'x', text: TSV, links }, view, edits);
    const back = readExportFile(JSON.stringify(f));
    expect(back?.input).toBe(TSV);
    expect(back?.view.layout).toBe('layered');
    expect(back?.edits.pkOverrides['c.s.dim_job']).toEqual(['job_key']);
    expect(readExportFile(TSV)).toBeNull();
    expect(readExportFile('{"a":1}')).toBeNull();
  });
});

import { isAbbreviation } from './infer.ts';
import { columnPrefix } from './names.ts';

describe('per-table column prefixes (TPC style)', () => {
  it('detects short prefixes that abbreviate the table name', () => {
    expect(columnPrefix('store_sales', ['ss_sold_date_sk', 'ss_item_sk'])).toBe('ss');
    expect(columnPrefix('partsupp', ['ps_partkey', 'ps_suppkey'])).toBe('ps');
    expect(columnPrefix('inventory', ['inv_date_sk', 'inv_item_sk'])).toBe('inv');
    expect(columnPrefix('dim_date', ['date_key', 'date_name'])).toBeNull(); // a real word of the table name
    expect(columnPrefix('store_sales', ['ss_item_sk', 'quantity'])).toBeNull(); // not every column
    expect(columnPrefix('orders', ['xy_a', 'xy_b'])).toBeNull(); // not an abbreviation of the table
  });
  it('matches word-aligned abbreviations only', () => {
    expect(isAbbreviation('cdemo', ['customer', 'demographics'])).toBe(true);
    expect(isAbbreviation('addr', ['address'])).toBe(true);
    expect(isAbbreviation('alternate', ['additional', 'international', 'product', 'description'])).toBe(false);
    expect(isAbbreviation('demo', ['customer', 'demographics'])).toBe(false); // must start with the first word
  });
  it('infers PKs and FKs through the prefixes and reports real column names', () => {
    const rows = [
      ['date_dim', 'd_date_sk'],
      ['date_dim', 'd_date'],
      ['customer_demographics', 'cd_demo_sk'],
      ['customer_demographics', 'cd_gender'],
      ['household_demographics', 'hd_demo_sk'],
      ['household_demographics', 'hd_buy_potential'],
      ['store_sales', 'ss_sold_date_sk'],
      ['store_sales', 'ss_cdemo_sk'],
      ['store_sales', 'ss_hdemo_sk'],
      ['store_sales', 'ss_ticket_number'],
    ];
    const tsv = [
      'table_schema\ttable_name\tcolumn_name\tordinal_position\tdata_type\tis_nullable',
      ...rows.map(([t, c], i) => `s\t${t}\t${c}\t${i}\tINT\tYES`),
    ].join('\n');
    const { pks, links } = infer(parseMetadata(tsv).dataset);
    const id = (t: string) => [...pks.keys()].find((k) => k.endsWith(`.${t}`))!;
    expect(pks.get(id('date_dim'))?.columns).toEqual(['d_date_sk']);
    const l = links.map((x) => `${x.from.split('.').pop()}.${x.fromColumns[0]}->${x.to.split('.').pop()}.${x.toColumns[0]}`);
    expect(l).toContain('store_sales.ss_sold_date_sk->date_dim.d_date_sk');
    expect(l).toContain('store_sales.ss_cdemo_sk->customer_demographics.cd_demo_sk');
    expect(l).toContain('store_sales.ss_hdemo_sk->household_demographics.hd_demo_sk');
    // cd_demo_sk and hd_demo_sk are peers, not parent and child
    expect(l.filter((x) => x.includes('demographics.') && !x.startsWith('store_sales'))).toEqual([]);
  });
});

import { tableKind } from './render.ts';

describe('table kind (colour)', () => {
  const t = (name: string) => ({ id: name, catalog: '', schema: '', name, type: 'MANAGED', columns: [], declaredPk: [] });
  it('uses prefixes and suffixes', () => {
    expect(tableKind(t('dim_customer'))).toBe('dim');
    expect(tableKind(t('date_dim'))).toBe('dim');
    expect(tableKind(t('fact_internet_sales'))).toBe('fact');
    expect(tableKind(t('sales_fact'))).toBe('fact');
  });
  it('falls back to the link pattern', () => {
    expect(tableKind(t('store_sales'), 1, 9)).toBe('fact');
    expect(tableKind(t('customer'), 6, 4)).toBe('dim');
    expect(tableKind(t('dbgen_version'), 0, 0)).toBe('other');
  });
});
