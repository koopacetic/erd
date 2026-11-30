# Browser smoke test (Firefox via puppeteer-core)

**Goal:** drive the built app end to end (Data → Analyze → Resolve links → Explore → Show all) and capture screenshots.

**How:** `puppeteer-core` talks WebDriver BiDi to the system Firefox (`/usr/bin/firefox`), so no browser download is needed.
It is deliberately not a project dependency.

```bash
# one-time, outside the repo (ESM resolves packages next to the script, so copy it there)
mkdir -p /tmp/erd-smoke && cd /tmp/erd-smoke && echo '{"type":"module"}' > package.json && npm i puppeteer-core@25.17.0
cp <repo>/agent/spikes/2026-11-29-browser-smoke-test/smoke.mjs /tmp/erd-smoke/
# in the repo
npm run build && npx vite preview --port 4173 &
node /tmp/erd-smoke/smoke.mjs http://localhost:4173/ "$PWD/review/screenshots/<folder>" [sample-file.tsv]
```

**Findings (2026-11-29):**
- Full flow works in headless Firefox and the console is clean.
- Analysis takes 32 ms for AW DW and 48 ms for AW OLTP.
- The default focus is `fact_internet_sales` for AW DW (19/31 tables at depth 2) and `person` for AW OLTP (14/71 tables).

**Recommendation:** promote this to a Playwright or Vitest-browser test in CI once the UI settles (tracker F-09).
