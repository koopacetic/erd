# Architecture

How ERD Explorer works. The product overview and to-dos are in the [README](../README.md); decisions and their reasons are in [agent/decisions.md](../agent/decisions.md).

## Stack

| Concern | Choice |
|---|---|
| Build | Vite + TypeScript 7 (`erasableSyntaxOnly`), static `dist/`; deployed by GitHub Actions to Pages (samples are committed, not rebuilt in CI) |
| UI | React 19. Explore and Export are lazy-loaded chunks |
| Diagram | Cytoscape.js (canvas). elkjs (in its own Web Worker) for the layered layouts and line routing; Cytoscape `concentric` / `cose` for radial and force |
| Heavy work | Parsing, inference and the inference check run in `src/analyze.worker.ts`, posting staged progress |
| Persistence | IndexedDB via `idb-keyval` (opt-in), sessionStorage (current view, this tab), localStorage (consent flag, explicit theme) |
| Lint | Biome (TS/TSX/CSS/JSON, formatter, import order), ruff (Python scripts) |

## Data flow

```
paste/file ─► worker: parse ─► infer (PKs, then FKs) ─► check vs. declared keys ─► Analysis (App state)
                                   ▲
            PK choice / ignore-declared toggle re-runs the worker; decisions (by link id) and manual links are re-applied
Analysis + ViewState ─► Resolve (counts, review queues) · Explore (Cytoscape) · Export (preview, PNG, Mermaid, JSON)
```

## Data model (`src/lib/model.ts`)

```ts
Table   { id /* catalog.schema.table */, catalog, schema, name, type, columns: Column[], declaredPk: string[] }
Column  { name, ordinal /* 0-based */, dataType, nullable }
PkGuess { columns, source: 'declared'|'inferred'|'user', confidence 0..1, reasons[] }
Link    { id, from, fromColumns[], to, toColumns[], source: 'declared'|'inferred'|'user', confidence, reasons[], role?, alternatives?, status: 'accepted'|'pending'|'rejected' }
Edits   { pkOverrides, manualLinks, reviewed, ignoreDeclared }          // src/lib/storage.ts
ViewState { focus, depth, included[], detail, edgeLabel, showAll, showSelf, ghosts[], layout, spacing, edgeStyle, mergeParallel }  // src/lib/view.ts
```

## Ingest: Databricks

[queries/databricks.sql](../queries/databricks.sql) reads the Unity Catalog `information_schema` (`columns`, `tables`, `table_constraints`, `key_column_usage`, `referential_constraints`). It returns one flat result set with one row per column (plus one extra row per additional FK):

`table_catalog, table_schema, table_name, table_type, column_name, ordinal_position, data_type, is_nullable, pk_constraint, fk_constraint, ref_catalog, ref_schema, ref_table, ref_column`

The parser maps header aliases case-insensitively, merges multi-FK rows, normalizes ordinals to 0-based, and warns when a paste has exactly 1,000 / 10,000 rows (likely a truncated results grid).

**Expected Databricks issues**

| Issue | Handling |
|---|---|
| Unity Catalog lowercases identifiers (`factinternetsales.customerkey`) | Prefix/suffix matching on unseparated names; `lower` test variants score the same as `snake_case` |
| PK/FK constraints are informational and often never declared | Inference is the main path |
| Spark-written tables are often all nullable | Nullability is ignored when no column in a table is NOT NULL |
| Hive metastore tables aren't in Unity Catalog's `information_schema` | To-do F-17 |
| Only objects the user can read are returned | Missing FK targets are warned about; count is to-do F-42 |
| Results grid truncation | "Download full results" (CSV) + drop the file; row-count warning |
| Views / materialized / streaming / foreign tables | Distinct style; no PK inference |
| Same table name in several catalogs/schemas | Tables keyed by `catalog.schema.table`; same catalog+schema preferred; cross-catalog links only as a last resort, capped at 0.6 |

**Other platforms** (to-do): BigQuery (per-dataset/region `INFORMATION_SCHEMA`, date-sharded tables, maybe no `REFERENTIAL_CONSTRAINTS`), Snowflake (no `KEY_COLUMN_USAGE`; `SHOW IMPORTED KEYS`), Postgres/Redshift/SQL Server/MySQL (standard views).

## Inference (`src/lib/infer.ts`, `src/lib/names.ts`)

Every guess has a confidence and human-readable reasons. Declared constraints win unless "ignore declared" is on, and user PK choices win over everything.

1. **Column prefixes:** per-table prefixes (`ss_` in `store_sales`, `d_` in `date_dim`) are stripped before matching and mapped back afterwards.
2. **Table name → entity:**
   - Prefixes stripped: `dim_`, `fact_`, `stg_`, `lkp_`, …
   - Decorative suffixes stripped: `_tn`, `_vw`, `_snapshot`, … (`_history` is kept, because it's a signal).
   - Names are singularized, so `invoice_tn`, `invoices`, `fact_invoice` and `dim_invoice` all become `invoice`.
3. **PKs:**
   - **Own key:** a column named after the table, by exact, suffix or prefix match.
   - **Detail tables:** the parent key plus the table's own key.
   - **Bridge tables:** a leading run of key columns; `*_history` tables add the effective date.
   - **Facts:** the degenerate key `<x>_number + <x>_line_number`.
   - **Copy tables** (`*_archive`, `*_backup`) are skipped.
4. **FKs**, in order:
   1. Composite key containment.
   2. Same name as another table's PK.
   3. `<entity>_id` naming a table whose PK is named differently.
   4. Role-playing (`order_date_key → date_key`, `to_currency_code`), including self-references (`parent_*_key`).
   5. Word-aligned abbreviations (`cdemo_sk → customer_demographics`).

   Types must be compatible. Several candidates make the link *ambiguous* (shown as a choice, confidence ≤ 0.6) unless exactly one sits in the same catalog and schema. Business keys (`*_alternate_key`, `*_bk`) are never reported as missing links.
5. **Auto-accept:** declared links, and inferred links at ≥ 0.8 that aren't ambiguous. Everything else waits for review.
6. **Inference check:** when keys are declared, inference also runs with them ignored and is scored against them (`src/lib/evaluate.ts`, also used by `npm run eval`).

Results on the test data: [review/inference-results.md](../review/inference-results.md).

## Explore and export (`src/lib/render.ts`, `src/lib/view.ts`)

- **Initial view:** the best-connected non-hub table with its 2-hop neighborhood (1 hop if that exceeds 30 tables). Key columns, join-column labels, radial, normal spacing, curved lines, no self-joins.
- **Table colors:**
  - By name first: prefix or suffix (`dim_`, `_dim`, `fact_`).
  - Otherwise by link pattern: a table that points at 3+ tables, more than point at it, is fact-like; one referenced at least as often as it references is dimension-like.
- **Focus vs. selection:**
  - Refocusing never changes the selection. Only *Start here* and *Only this* replace it (there's no depth control; *Start here* uses the first-load 1–2 hop depth).
  - In layered layouts a focus change just pans; radial and force layouts re-layout around the focus.
- **Ghost tables:** a table's not-yet-added neighbors, drawn faded. Clicking one adds it.
- **More than 150 tables:** names only, a concentric layout, and a cheaper renderer (cached textures, edges hidden while panning). The Cytoscape instance is recreated when crossing this threshold.

| Layout | How | Notes |
|---|---|---|
| Radial (default) | Concentric rings by hop distance from the focus | Focus in the middle |
| Layered | ELK `layered`, left → right | Lines drawn by Cytoscape and can cross tables |
| Layered + ELK line routing | ELK also routes lines (orthogonal / splines / polyline from the Lines setting); bend points become Cytoscape segment or bezier points | 0 of 29 lines cross a table on AW DW (layered: 7, radial: 3) |
| Force | Cytoscape `cose`, seeded from radial, focus pinned | Some overlap remains |

**Other drawing details:**
- **Merged parallel links:** several links between the same two tables (role-playing date keys) draw as one "×N" line.
- **Self-joins:** drawn as an arc above the table, off by default.
- **Themes:** all colors come from CSS tokens, so the diagram, the export preview and exported images follow the light/dark theme.

**Mermaid export:** FK side `}o`, PK side `||` (or `o|` if the FK column is nullable); dashed = not declared.

**JSON export:** `{ format: 'erd-explorer', version: 1, input, view, edits, decisions }`. Pasting it on the Data page restores everything.

**Share links** (deferred): the selected tables only, deflate + base64url in the URL fragment (never sent to a server), about 8 KB max. Above that, offer PNG + JSON instead.

## Storage

| What | Where | When |
|---|---|---|
| Pasted metadata + decisions + edits | IndexedDB `erd-explorer` | Only after ticking "Save this ERD data in this browser"; "Clear saved data" removes it |
| Current view | sessionStorage `erd-explorer:view` | Always; this tab only, cleared when it closes |
| Consent flag, explicit Light/Dark choice | localStorage | Consent: when ticked. Theme: only if Light or Dark is picked |

Never cookies, never network. On `<user>.github.io`, every Pages site of the account shares one origin and therefore one storage area (see the decision log).

## Test data (`scripts/testdata/`, output gitignored)

- **AdventureWorks** (Microsoft, MIT): the T-SQL DDL (no data) is parsed into a SQLite mock of the Unity Catalog `information_schema`. `queries/databricks.sql` then runs against it unchanged.
  - Datasets: `aw_dw` (31 tables, 44 FKs) and `aw_oltp` (71 tables, 90 FKs).
  - Variants: `snake` / `lower` naming, `keys` / `nokeys`.
- **TPC-H / TPC-DS:** the same pipeline from the public TPC kit DDL, as catalog `samples`, schemas `tpch` / `tpcds_sf1`, as in Databricks.
  - TPC-H: 8 tables, 8 FKs. TPC-DS: 25 tables, 102 FKs.
  - Only derived metadata ships, in `public/samples/databricks-samples.tsv`. The kit files stay in `testdata/downloads/`.
- **Shipped samples (committed):** `npm run samples[:<id>]` writes `public/samples/<file>.tsv`, `manifest.json` and `NOTICE.txt` from the registry in `scripts/testdata/samples.json`. Re-run it and commit only when the query or scripts change. CI doesn't regenerate them.
