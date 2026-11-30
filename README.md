# ERD Explorer

A static, browser-only tool that turns database metadata into an interactive ERD. Paste the output of one `information_schema` query; the app infers primary and foreign keys, lets you confirm them with a few clicks, and helps you carve a large schema (hundreds or thousands of tables) down to the handful of tables behind one concept. Export the result as an image, as Mermaid, or as a file you can reload later.

**Example:** load a 1,000-table Databricks warehouse, focus on `dim_job`, add only the tables that matter for job-completion metrics (some 2–3 joins away), and save that 12-table view as a PNG.

- **No backend.** Hosted on GitHub Pages. Parsing, inference, layout and export all run in the browser.
- **Nothing leaves the browser.** No analytics or cookies. Data is saved (in IndexedDB) only if you tick "Save".
- **Databricks first.** Other platforms are on the to-do list.

---

## Features

| Step | What you can do |
|---|---|
| **1. Data** | Copy the Databricks metadata query. Paste its output (TSV/CSV), drop a CSV, or pick a sample (AdventureWorks, Databricks samples). Optionally ignore declared keys to test pure inference. Reload saved data, or restore a step-4 JSON export. |
| **2. Resolve links** | See what was found (tables, PKs, FKs, ambiguities, gaps). Each count opens the affected items with the fix inline; see [main actions](#resolve-links-main-actions) below. An inference check compares inferred keys with declared ones. |
| **3. Explore** | Starts on one well-connected table and its 1–2 hops, not the whole schema. Focus, start from a table, expand, remove, or show a table's not-yet-added relations as faded tables to add with a click. Search and a most-referenced list. Detail levels (names → keys → columns → types), edge labels, and layouts (radial, layered, layered with lines routed around tables, force) with spacing and line styles. |
| **4. Export** | PNG/JPG in the current light/dark theme, Mermaid `erDiagram` (copy or `.mmd`), and a JSON file with data, decisions and view. |

Also: light/dark/auto theme, step-by-step progress during analysis, and a "🔒 Runs locally" note explaining exactly what is stored where.

### Resolve links: main actions

- **Most links are already right:** click **Accept all pending ≥ 0.8**.
- **Ambiguous targets** (several tables could own a key): pick the right table from the dropdown.
- **Inferred, needs review:** ✓ or ✕ each link.
- **No detectable PK:** tick the key column(s) and click **Use … as PK**; links are re-inferred.
- **Key-like columns with no link** (e.g. `component_id`): choose the target table (suggestions first) and **Add link**, or mark it **Not a key**.
- **Has a PK but no FKs / orphan tables:** add a missing link, or mark it **Looks right**.
- **Inference check** (when the input declares keys): review what inference missed, and **Add** real links that weren't declared.

---

## Getting started

Requires Node 26+. Building the samples also needs python3 and network access (once).

```bash
npm install
npm run dev            # http://localhost:5173 (works with no samples; paste your own data)
```

**Sample datasets** are committed in `public/samples/` (AdventureWorks and Databricks samples, ~130 KB) and appear in the Data page's sample picker. Regenerate one only when the metadata query or the build scripts change, then commit the result:

```bash
npm run samples:adventureworks   # AdventureWorks DW + OLTP (SQL Server sample, 102 tables)
npm run samples:databricks       # Databricks samples: TPC-H + TPC-DS (33 tables)
npm run samples                  # all samples
```

These also create the per-variant test data in `testdata/` (gitignored) that `npm run eval` needs. To add a sample: add an entry to [scripts/testdata/samples.json](scripts/testdata/samples.json), a `build_<id>` function in [scripts/testdata/build_samples.sh](scripts/testdata/build_samples.sh), and a `samples:<id>` script in `package.json`.

**Other commands**

```bash
npm test               # unit tests
npm run lint           # Biome (TS/CSS/JSON) + ruff (Python; needs `pipx install ruff`)
npm run eval           # inference scores vs. declared keys (run `npm run samples` once first) -> review/demos/
npm run build          # type-check + static site in dist/
npm run preview        # serve dist/ at http://localhost:4173
```

**Deploy:** pushing to `master` runs [.github/workflows/deploy.yml](.github/workflows/deploy.yml), which lints, tests, builds the site (including the committed samples) and publishes `dist/` to GitHub Pages. One-time setup: repository Settings → Pages → Source: **GitHub Actions**.

---

## To-do

Status: `Todo` · `In progress` · `Deferred` · `Idea` · `Needs input` (see [review/needs-input.md](review/needs-input.md)) · `Skipped for now`. Priority: P1 = MVP, P2 = next, P3 = later. Finished items: [docs/feature-archive.md](docs/feature-archive.md).

| ID | Area | Feature | Priority | Status |
|---|---|---|---|---|
| F-06 | Setup | Validate `queries/databricks.sql` on a real Databricks workspace | P1 | Needs input |
| F-07 | Setup | Synthetic 1,000-table warehouse for scale testing | P2 | In progress (30× copy of AW DW: 930 tables analyzed in ~0.8 s) |
| F-09 | Setup | Browser smoke test in CI (prototype in `agent/spikes/`) | P2 | Todo |
| F-12 | Data | BigQuery query (regional scope, date-sharded tables) | P2 | Todo |
| F-13 | Data | Snowflake query + optional `SHOW IMPORTED KEYS` paste | P2 | Todo |
| F-14 | Data | Postgres, Redshift, SQL Server, MySQL queries (would make AdventureWorks a native SQL Server example) | P3 | Todo |
| F-17 | Data | Databricks Hive metastore fallback (`SHOW TABLES` / `DESCRIBE`) | P3 | Idea |
| F-22 | Data | JSON query results as input (e.g. Databricks "Download as JSON", SQL Statement API). Restoring a step-4 export already works. | P2 | Todo |
| F-36 | Resolve | Disambiguation: "apply this choice to all similar links" (target dropdown is done) | P1 | In progress |
| F-37 | Resolve | Bulk accept/reject by column pattern or schema (by confidence/category is done) | P1 | In progress |
| F-38 | Resolve | Remember decisions as reusable rules, applied locally on re-analysis or a new paste (e.g. "prefer `dim_*` targets", "`*_alternate_key` is never an FK"). No backend or learning: rules are plain data in the saved session/export | P2 | Todo |
| F-42 | Resolve | "Referenced but not present" count for privilege gaps (currently only listed as warnings) | P2 | In progress |
| F-3C | Inference | Fuzzy column-name similarity beyond naming conventions | P3 | Idea |
| F-3D | Inference | View links via Databricks `system.access.column_lineage` | P3 | Idea |
| F-3F | Inference | Subtype chains (`person` → `employee` → `sales_person` sharing one key) | P3 | Skipped for now |
| F-57 | Explore | Prune: remove leaves, remove hubs | P1 | Todo |
| F-58 | Explore | Undo / redo | P2 | Todo |
| F-5B | Explore | Path finder between two tables (k shortest join paths) | P2 | Todo |
| F-5F | Explore | Filter by catalog / schema / prefix | P2 | Todo |
| F-5U | Explore | Less line overlap: bundling, hub-link toggle, column-row anchors | P2 | Idea |
| F-5G | Explore | Generate join SQL for the current view or a path | P3 | Idea |
| F-5H | Explore | Named "concepts" (several saved views per dataset) | P3 | Idea |
| F-5I | Explore | Keyboard shortcuts | P3 | Idea |
| F-5J | Explore | Diff two metadata pastes (schema change view) | P3 | Idea |
| F-5K | Explore | Collapse date-sharded tables into one node | P3 | Idea |
| F-63 | Export | Share link: selected tables only, compressed into the URL fragment | P2 | Deferred |
| F-64 | Export | Share modal: "too large for a link" falls back to PNG + JSON export | P2 | Deferred |
| F-65 | Export | Measure compressed link size vs. table count | P2 | Deferred |
| F-67 | Export | SVG export | P3 | Todo |
| F-66 | Export | DBML / PlantUML export | P3 | Idea |

---

## More

- [docs/architecture.md](docs/architecture.md): how it works (stack, data model, Databricks ingest, inference rules, layouts, storage, test data).
- [review/](review/): inference results, screenshots, demo reports and open questions for the owner.
- [agent/](agent/): notes for AI agents (UI principles, decision log, spikes). [CLAUDE.md](CLAUDE.md) is the entry point.
