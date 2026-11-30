# CLAUDE.md: working notes for agents

Read this first. It exists to avoid re-deriving context.

**Where things are:**
- [README.md](README.md): overview, features, getting started, open to-dos. Update a row's status when it changes; move finished rows to [docs/feature-archive.md](docs/feature-archive.md).
- [docs/architecture.md](docs/architecture.md): how it works.
- [agent/decisions.md](agent/decisions.md): settled decisions; don't re-open them.
- [agent/ui-principles.md](agent/ui-principles.md): rules for any UI change.
- [review/](review/): FYI results (`inference-results.md`), screenshots, and `needs-input.md` (open owner questions).
- README rule from the owner: keep it brief. Architecture goes in `docs/`, FYI in `review/`, decisions in `agent/decisions.md`.

## What this is
A static, browser-only ERD explorer (GitHub Pages at `<user>.github.io/erd`, no backend). The user pastes Databricks `information_schema` output. The app infers PKs/FKs, the user resolves them, explores a focused subgraph, and exports it.

## Commands
- `npm run dev` (http://localhost:5173; works with no samples; VS Code's file preview isn't supported and gives a 403 on `main.tsx`), `npm run build`, `npm run preview` (port 4173).
- **Samples** (python3 + network once): `npm run samples:adventureworks`, `npm run samples:databricks`, or `npm run samples` for all.
  - Output goes to `public/samples/` (**committed**, ~130 KB): the shipped TSV, `manifest.json` and `NOTICE.txt`, listing only built samples. Regenerate and commit only when `queries/databricks.sql` or the build scripts change; CI doesn't rebuild them.
  - The registry is `scripts/testdata/samples.json`. A new sample = a registry entry + a `build_<id>` function in `build_samples.sh` + a `samples:<id>` npm script.
  - Per-variant TSVs stay in `testdata/out/` for eval only.
- `npm test`: Vitest (`src/lib/lib.test.ts`).
- `npm run lint`: Biome check + ruff (`pipx install ruff==0.17.5`). `npm run lint:fix` applies Biome fixes and formatting. Keep lint clean; any suppression needs a reason comment.
- `npm run eval` (needs the samples built): scores inference vs. declared constraints for every dataset in `testdata/out/` and writes `review/demos/<date>-inference.md`.
  - **Baseline, don't regress:** AW DW PK 27/28, FK 44/44 · AW OLTP PK 67/71, FK 80/90 (6 wrong-target, all ambiguous) · TPC-H PK 8/8, FK 8/8 · TPC-DS PK 18/24, FK 102/102 · combined AdventureWorks sample FK 124/134.
- **Deploy:** GitHub Actions on push to `master` (`.github/workflows/deploy.yml`): lint, test, build, Pages.
- **TPC licensing:** never ship the kit files (`testdata/downloads/tpc/`). Only derived metadata ships, in `databricks-samples.tsv`, with a trademark notice (owner approved, Q-14).
- Node 26 runs `.ts` directly, so imports use `.ts` extensions.
- **Browser smoke test:** `agent/spikes/2026-11-29-browser-smoke-test/` (puppeteer-core + system Firefox, outside repo deps). `?debug` in the URL exposes `window.__erdCy`.

## Code map (src/)
| File | Role |
|---|---|
| `lib/parse.ts` | TSV/CSV → `Dataset`. Header aliases; ordinals normalized to 0-based. |
| `lib/names.ts` | Tokenize, singularize, `entityOf` (strips `dim_`/`fact_`…), `keyParts` (`_id`/`_key`/`_code`…), type families. |
| `lib/infer.ts` | **Core heuristics.** `infer` strips per-table column prefixes (`ss_`, `d_`: `columnPrefix` in names.ts), runs `inferCore` on the stripped names and maps results back to real names. PK pass (own-key claims exact/suffix/prefix, detail, bridge, history, degenerate), then FK pass (composite → exact name → entity → role-playing → word-aligned abbreviation `cdemo_sk` → `customer_demographics`). Copy tables, same catalog+schema preference, cross-catalog links capped at 0.6 (review), `pkOverrides`, `useDeclared`, `onProgress`. |
| `lib/evaluate.ts` | Scores inference vs. declared constraints (used by `npm run eval` and the Resolve "Inference check"). |
| `lib/stats.ts` | Resolve-page categories and counts; review queues (`tablesWithPkNoFks`, `unlinkedKeyColumns`, `orphanTables`). |
| `lib/suggest.ts` | Ranked target tables for manual links. |
| `lib/graph.ts` | Adjacency, hubs, centrality ranking, default focus, k-hop neighborhoods. |
| `lib/view.ts` | `ViewState` (focus, included, layout…), `normalizeView`, sessionStorage persistence. **No Cytoscape/ELK imports**, to keep the main bundle small. |
| `lib/render.ts` | Cytoscape elements and styles, merged parallel links, layouts (radial / ELK layered / cose). Shared by Explore and Export. |
| `lib/mermaid.ts`, `lib/exportFile.ts` | Mermaid `erDiagram`; JSON export/import format (`format: 'erd-explorer'`). |
| `lib/storage.ts` | IndexedDB session (opt-in) + `Edits` (pkOverrides, manualLinks, reviewed, ignoreDeclared). |
| `analyze.worker.ts` | Parse + infer + check off the main thread; posts staged progress. |
| `App.tsx` | Page state, `Actions` (updateLinks/addLinks/setPk/resetPk/toggleReviewed), re-run on PK change, view state + sessionStorage, autosave. |
| `pages/` | `Start` (Data), `Resolve`, `Explore` (lazy), `Export` (lazy). |
| `components/` | `Modal`, `TableEditor` (+`AddLink`), `InferenceCheck`, `Loading` (with progress), `PrivacyNote`, `ThemeToggle`. |

**Data flow:** text → worker(parse → infer → check) → `Analysis` in App.
- Changing a PK re-runs the worker with `pkOverrides`, then re-applies `decisions` (by link id) and `manualLinks`.
- The view is keyed by `viewSignature(label, text.length, tableCount)`.

## Conventions and gotchas
- TS 7 with `erasableSyntaxOnly`: no enums or parameter properties. `verbatimModuleSyntax` requires `import type`.
- **Dependency pinning:** use versions published at least 2 weeks before install. Check with `npm view <pkg> time --json`.
- ELK runs in its own worker (`elkjs/lib/elk-worker.min.js?url`). Cytoscape's viewport-performance options are set only at init, so the instance is recreated when `bigMode` flips (more than 150 nodes).
- **Self-loops:** `control-point-step-size` must exceed half the node height, or the loop is drawn inside the box.
- **Routed layout** (`render.ts` `applyRoutes`): ELK bend points are converted to Cytoscape `segments`/`unbundled-bezier` weights and distances relative to the source→target centers (perpendicular = (−dy, dx)/len, `edge-distances: node-position`), with explicit endpoints. Bend points inside the edge's own boxes are dropped (otherwise the line is invalid). Never use `node-position` for the generic curved arc; it uses `intersection`.
- **First-load view defaults** are in `view.ts` `VIEW_DEFAULTS` and `normalizeView`.
- **Focus changes:** in the layered layout, a focus change only restyles and pans (no re-layout). Radial and force layouts re-layout around the focus.
- **Storage rules:** dataset data only in IndexedDB, after consent. sessionStorage holds the view (this tab only). localStorage holds the consent flag and an explicit theme. Never cookies or network.
- `testdata/` is generated and gitignored; never commit it. `public/samples/` is the one exception: committed by owner decision.
- `render.ts` creates the ELK worker lazily (`elk()`), so it can be imported in Node tests.
- **Table colors:** `render.ts` `tableKind` uses the name (prefix or suffix) first, then the link pattern.
- **Folders:** `agent/` holds agent notes and spikes (unapproved). `review/` holds screenshots, demo reports, bug logs and `needs-input.md` (questions for the owner).
- **Writing style for the owner:** never use "I"/"me"; use impersonal phrasing (global user instruction).

## Open items (check `review/needs-input.md`)
- Tracker: open items are in the README; finished ones are in `docs/feature-archive.md`. Move rows there when they're done.
- Real Databricks output hasn't arrived yet, so `queries/databricks.sql` has only been tested against the SQLite mock.
- The repo is not yet a git repository.
