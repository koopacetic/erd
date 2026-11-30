# Feature archive

Finished items moved out of the README tracker (status as of 2026-11-30). IDs keep their meaning, so references elsewhere still resolve.

| ID | Area | Feature | Priority | Status |
|---|---|---|---|---|
| F-01 | Setup | Vite + TS + React scaffold, test runner | P1 | Done |
| F-03 | Setup | UI framework decision: React | P1 | Done |
| F-04 | Setup | Test data: AdventureWorks DDL → mock Unity Catalog `information_schema` → TSVs | P1 | Done |
| F-05 | Setup | Inference scoring harness (`npm run eval`) | P1 | Done |
| F-08 | Setup | Loading indicators: boot, sample, lazy chunks, layout, and step-by-step analysis progress (stage, "Table 412 of 930", progress bar, finished stages with timings) | P1 | Done |
| F-10 | Start | Platform picker with copyable metadata query | P1 | Done |
| F-15 | Start | "Load saved data from this browser?" prompt | P1 | Done |
| F-16 | Start | AdventureWorks prefill + sample picker (DW/OLTP × naming × keys) | P1 | Done |
| F-20 | Parse | Auto-detect TSV / CSV paste | P1 | Done |
| F-21 | Parse | Header auto-mapping (case- and alias-insensitive) | P1 | Done |
| F-23 | Parse | Drag-and-drop / open file (Databricks "Download full results" CSV) | P1 | Done |
| F-24 | Parse | Web Worker parsing and inference | P2 | Done |
| F-25 | Parse | Warn on truncated pastes (row count exactly 1,000 / 10,000) | P1 | Done |
| F-26 | Parse | Ordinal normalization (0- vs 1-based) | P1 | Done |
| F-30 | Inference | Table name → entity (prefix/suffix/plural stemming) | P1 | Done |
| F-31 | Inference | Unseparated lowercase names (`factinternetsales`) | P1 | Done (prefix/suffix string matching; no dictionary segmentation needed so far) |
| F-32 | Inference | PK detection with confidence and reasons | P1 | Done |
| F-33 | Inference | FK detection: exact name, entity name, type compatibility | P1 | Done |
| F-34 | Inference | Role-playing FKs (`order_date_key`, `to_currency_code`) | P1 | Done |
| F-35 | Inference | Self-referential FKs (`parent_*_key`) | P2 | Done |
| F-39 | Inference | Hub-table detection | P2 | Done |
| F-3A | Inference | Fact/bridge/detail/history awareness | P2 | Done |
| F-3E | Inference | Copy/archive table detection (`*_archive`, `*_backup`) | P2 | Done |
| F-3G | Inference | Multi-schema awareness: prefer the only same-schema target; composite targets grouped by key shape | P1 | Done |
| F-3H | Inference | Ignore business/natural keys (`*_alternate_key`, `*_bk`) in "unlinked key columns" | P2 | Done |
| F-40 | Resolve | Summary panel (tables, PK stats, link stats, orphans) | P1 | Done |
| F-41 | Resolve | Clickable stats open a modal; review items show their action inline (first item expanded) | P1 | Done |
| F-43 | Resolve | Choose / change a table's PK from a column checklist (composite OK, "No PK", reset); re-infers links | P1 | Done |
| F-46 | Resolve | Add a missing FK manually: column → table (ranked suggestions) → column | P1 | Done |
| F-47 | Resolve | "Has a PK but no FKs" review item, with "Looks right" dismissal | P1 | Done |
| F-48 | Resolve | "Key-like columns with no link" review item (finds e.g. `component_id`, `product_assembly_id`), with "Not a key" dismissal | P1 | Done |
| F-49 | Resolve | Persist PK choices, manual links and dismissals with the saved session | P1 | Done |
| F-4A | Resolve | Category modal: header fixed and only the body scrolls; table rows list their FKs and incoming references | P1 | Done |
| F-44 | Resolve | Inference check: when constraints exist, show what inference alone finds / misses / gets wrong, with one-click "Add" for undeclared links | P1 | Done |
| F-50 | Explore | Cytoscape canvas, Mermaid-like node styling | P1 | Done |
| F-51 | Explore | Initial state: moderately central focus at depth 1–2 (no hairball) | P1 | Done |
| F-52 | Explore | "Show all N tables" toggle with fast layout + viewport optimizations | P1 | Done |
| F-53 | Explore | Click / double-click node to set focus (ELK layered, in a Worker) | P1 | Done |
| F-54 | Explore | Depth 1–3 from focus | P1 | Done (direction filter + preview count todo) |
| F-55 | Explore | On-node controls (center, expand, remove, only this) | P1 | Done |
| F-56 | Explore | On-edge controls (accept/reject, remove far table) | P1 | Done |
| F-59 | Explore | Sidebar: "In the diagram" list (✓, Remove) separate from "Most referenced, not shown" (+ Add) | P1 | Done |
| F-5M | Explore | Self-join toggle; self-joins drawn as an arc above the table | P1 | Done |
| F-5N | Explore | Hidden-neighbor list in the table popover (not in node labels, so exports stay clean) | P1 | Done |
| F-5A | Explore | Search box with *center* and *add* actions | P1 | Done |
| F-5C | Explore | Detail levels: name → keys → all columns → types | P1 | Done |
| F-5D | Explore | Edge labels: none / column / `pk - fk` / role | P1 | Done |
| F-5E | Explore | Color by table type; line style by link source/status | P2 | Done (color by schema todo) |
| F-5L | Explore | Keep the current view across page switches and reloads (sessionStorage, this tab) | P1 | Done |
| F-5P | Explore | Layout options: radial (focus centred), layered, force; spacing; curved / right-angled / straight lines | P1 | Done |
| F-5Q | Explore | Merge parallel links (×N) | P1 | Done |
| F-5R | Explore | Focus vs. selection: refocusing keeps the selection; "Start here" replaces it; "Remove all" keeps only the focus | P1 | Done |
| F-5S | Explore | Popover placement: flips below and stays inside the canvas | P1 | Done |
| F-5T | Explore | Layout "Layered + ELK line routing": ELK's routes drawn in Cytoscape, so lines avoid tables | P1 | Done |
| F-5V | Explore | First-load defaults: key columns, join-column labels, radial, normal spacing, curved, no self-joins | P1 | Done |
| F-68 | Export | Image and preview follow the current light/dark theme | P1 | Done |
| F-5O | Explore | "Show potential relations" per table: hidden neighbors drawn as faded ghost tables; click one to add it; untick to hide the rest | P1 | Done |
| F-60 | Export | PNG / JPG export of the current view (scale, transparency) | P1 | Done |
| F-61 | Export | Export dataset + decisions + PK choices + added links + view as JSON; paste or open it on 1. Data to restore | P1 | Done |
| F-62 | Export | Mermaid `erDiagram` export (keys, cardinality from nullability, dashed = not declared) | P1 | Done |
| F-70 | Privacy | Consent toggle gating all storage writes | P1 | Done |
| F-71 | Privacy | "Clear saved data" button | P1 | Done |
| F-72 | Privacy | IndexedDB dataset storage + localStorage consent flag | P1 | Done |
| F-73 | Privacy | No third-party requests at runtime (self-hosted libs, system fonts) | P1 | Done |
| F-74 | Privacy | Namespaced storage + shared-origin note in the consent text | P1 | Done |
| F-76 | UI | Auto / Light / Dark theme toggle (explicit choice remembered in localStorage) | P1 | Done |
| F-77 | Inference | Per-table column prefixes (`ss_sold_date_sk` → `d_date_sk`, TPC-H `o_custkey` → `c_custkey`) and word-aligned abbreviations (`cdemo_sk`); scored by TPC-H / TPC-DS in `npm run eval` | P2 | Done (TPC-H FK 8/8, TPC-DS FK 102/102; AdventureWorks unchanged) |
| F-75 | Privacy | "🔒 Runs locally" popover: no network activity, IndexedDB only on request, tab-only view state, local exports | P1 | Done |
| F-02 | Setup | Deploy to GitHub Pages via GitHub Actions on push to `main` (`.github/workflows/deploy.yml`) | P1 | Done (2026-11-30) |
| F-0A | Setup | Lint: Biome (TS/TSX/CSS/JSON, formatter + import order) and ruff (Python scripts); `npm run lint` | P3 | Done (2026-11-30) |
| F-11 | Start | Databricks metadata query (`queries/databricks.sql`), verified on the SQLite mock; real-workspace check is F-06 | P1 | Done (2026-11-30) |
| F-27 | Parse | Identifier case: all matching is case-insensitive (flat names); original spelling is kept for display | P2 | Done (2026-11-30) |
| F-3B | Inference | Composite-key FKs (grouped by key shape, same catalog, name tie-break; bridge targets go to review) | P3 | Done (2026-11-30) |
| F-45 | Setup | Local 403 on `/src/main.tsx`: VS Code file preview, not a bug; use `npm run dev` | P1 | Done (2026-11-30) |
| F-79 | Setup | Sample datasets built per sample (`npm run samples:<id>`), registry in `scripts/testdata/samples.json`; `npm run dev` works with none | P1 | Done (2026-11-30) |
| F-80 | Explore | Table colours by name (prefix or suffix: `dim_`, `_dim`, `fact_`) or by link pattern (fact-like / dimension-like) | P1 | Done (2026-11-30) |
| F-81 | Inference | Cross-catalog links only when no same-catalog candidate exists, and then capped at 0.6 (review) | P1 | Done (2026-11-30) |
