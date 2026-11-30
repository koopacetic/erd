import { useEffect, useMemo, useRef, useState } from 'react';
import databricksSql from '../../queries/databricks.sql?raw';
import { Loading } from '../components/Loading.tsx';
import { type ErdExportFile, readExportFile } from '../lib/exportFile.ts';
import { clearSaved, hasConsent, loadSession, type SavedSession, setConsent } from '../lib/storage.ts';

interface SampleEntry {
  id: string;
  file: string;
  label: string;
  description: string;
}

const PLATFORMS = [
  { id: 'databricks', name: 'Databricks', ready: true },
  { id: 'bigquery', name: 'BigQuery', ready: false },
  { id: 'snowflake', name: 'Snowflake', ready: false },
  { id: 'postgres', name: 'Postgres / Redshift', ready: false },
  { id: 'sqlserver', name: 'SQL Server / MySQL', ready: false },
];

const DEFAULT_SAMPLE = 'adventureworks.tsv';

export function StartPage({
  onAnalyze,
  onRestore,
  busy,
}: {
  onAnalyze: (text: string, label: string, saved?: SavedSession, ignoreDeclared?: boolean) => void;
  onRestore: (f: ErdExportFile) => void;
  busy: boolean;
}) {
  const [samples, setSamples] = useState<SampleEntry[]>([]);
  /** '' until the manifest has loaded; 'custom' for pasted/opened data. */
  const [sample, setSample] = useState('');
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [loadingSample, setLoadingSample] = useState(false);
  const [manifestLoaded, setManifestLoaded] = useState(false);
  const [saved, setSaved] = useState<SavedSession | undefined>();
  const [consent, setConsentState] = useState(hasConsent());
  const [ignoreKeys, setIgnoreKeys] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const exported = useMemo(() => readExportFile(text), [text]);

  useEffect(() => {
    void loadSession().then(setSaved);
    fetch('samples/manifest.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((m: SampleEntry[]) => {
        setSamples(m);
        // Prefill with the default sample if it's built, else the first one, else an empty paste box.
        setSample((cur) => cur || (m.find((s) => s.file === DEFAULT_SAMPLE)?.file ?? m[0]?.file ?? 'custom'));
      })
      .catch(() => {
        setSamples([]);
        setSample((cur) => cur || 'custom');
      })
      .finally(() => setManifestLoaded(true));
  }, []);

  useEffect(() => {
    if (!sample || sample === 'custom') return;
    setLoadingSample(true);
    fetch(`samples/${sample}`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.statusText))))
      .then((t) => {
        setText(t);
        setLabel(samples.find((s) => s.file === sample)?.label ?? 'AdventureWorks');
      })
      .catch(() => setText(''))
      .finally(() => setLoadingSample(false));
  }, [sample, samples]);

  const readFile = (f: File) => {
    setSample('custom');
    setLabel(f.name);
    void f.text().then(setText);
  };

  const copyQuery = async () => {
    try {
      await navigator.clipboard.writeText(databricksSql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the query is selectable in the box */
    }
  };

  const toggleConsent = (on: boolean) => {
    setConsent(on);
    setConsentState(on);
  };

  return (
    <div className="page start">
      {saved && (
        <div className="banner">
          <div>
            <strong>Load saved data from this browser?</strong>
            <div className="muted">
              {saved.label} · saved {new Date(saved.savedAt).toLocaleString()} · {Object.keys(saved.decisions).length} link decisions
            </div>
          </div>
          <div className="row">
            <button type="button" className="primary" disabled={busy} onClick={() => onAnalyze(saved.text, saved.label, saved)}>
              Load
            </button>
            <button
              type="button"
              onClick={() =>
                void clearSaved().then(() => {
                  setSaved(undefined);
                  setConsentState(false);
                })
              }
            >
              Clear saved data
            </button>
          </div>
        </div>
      )}

      <section className="card">
        <h2>1. Platform</h2>
        <div className="row wrap">
          {PLATFORMS.map((p) => (
            <label key={p.id} className={p.ready ? 'chip' : 'chip disabled'} title={p.ready ? '' : 'Coming soon'}>
              <input type="radio" name="platform" disabled={!p.ready} defaultChecked={p.id === 'databricks'} /> {p.name}
              {!p.ready && <span className="muted"> · soon</span>}
            </label>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="row spread">
          <h2>2. Run this query in Databricks</h2>
          <button type="button" onClick={copyQuery}>
            {copied ? 'Copied ✓' : 'Copy query'}
          </button>
        </div>
        <p className="muted">
          Run it in the catalog you want to map. For large schemas use <em>Download full results</em> (CSV) and drop the file below: copying the
          results grid can silently truncate rows.
        </p>
        <details>
          <summary>Show query</summary>
          <pre className="code">{databricksSql}</pre>
        </details>
      </section>

      <section className="card">
        <div className="row spread wrap">
          <h2>
            3. Paste the results <span className="muted small">(or a step-4 export to restore it)</span>
          </h2>
          {manifestLoaded && samples.length === 0 && (
            <span className="muted small">
              No sample datasets are built. Run <code>npm run samples</code> (or <code>npm run samples:adventureworks</code>) to add them.
            </span>
          )}
          <div className="row wrap" hidden={samples.length === 0}>
            <label className="muted" htmlFor="sample">
              Or try a sample:
            </label>
            <select id="sample" value={sample} onChange={(e) => setSample(e.target.value)}>
              {samples.map((s) => (
                <option key={s.file} value={s.file} title={s.description}>
                  {s.label}
                </option>
              ))}
              {sample === 'custom' && <option value="custom">Your data</option>}
            </select>
            <button type="button" onClick={() => fileRef.current?.click()}>
              Open file…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tsv,.txt,.json"
              hidden
              onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])}
            />
          </div>
        </div>
        {exported && (
          <div className="banner">
            <div>
              <strong>ERD Explorer export detected</strong>
              <div className="muted small">
                {exported.label} · exported {new Date(exported.exportedAt).toLocaleString()} · {exported.view.included.length} tables in the diagram ·{' '}
                {Object.keys(exported.edits.pkOverrides).length} PK choices · {exported.edits.manualLinks.length} added links ·{' '}
                {Object.keys(exported.decisions).length} link decisions
              </div>
            </div>
          </div>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop is a mouse shortcut; "Open file…" and pasting are the accessible paths. */}
        <div
          className={dragOver ? 'paste-wrap drag' : 'paste-wrap'}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
          }}
        >
          {loadingSample && <Loading message="Loading sample…" overlay />}
          <textarea
            className="paste"
            spellCheck={false}
            value={text}
            placeholder="Paste the query output here (TSV or CSV with headers), or drop a file. A JSON file from step 4 (Export) also works and restores your PK choices, links and diagram."
            onChange={(e) => {
              setText(e.target.value);
              if (sample !== 'custom') {
                setSample('custom');
                setLabel('Pasted data');
              }
            }}
          />
        </div>
        {samples.find((s) => s.file === sample) && <p className="muted small">{samples.find((s) => s.file === sample)!.description}</p>}
        <div className="row spread wrap">
          <div className="options-col">
            <label
              className="consent"
              title="Useful for testing: see what name-based inference finds on its own, and compare it with the declared keys on Resolve links."
            >
              <input type="checkbox" checked={ignoreKeys} onChange={(e) => setIgnoreKeys(e.target.checked)} />
              Ignore declared PK/FK constraints (infer everything from names)
            </label>
            <label className="consent">
              <input type="checkbox" checked={consent} onChange={(e) => toggleConsent(e.target.checked)} />
              Save this ERD data in this browser (IndexedDB) so it can be reloaded later.
              <span className="muted"> Off by default. Note: other pages hosted on the same github.io domain share this storage.</span>
            </label>
          </div>
          {exported ? (
            <button type="button" className="primary" disabled={busy} onClick={() => onRestore(exported)}>
              Restore export →
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy || !text.trim()}
              onClick={() => onAnalyze(text, label || 'Pasted data', undefined, ignoreKeys)}
            >
              Analyze {text ? `(${(text.match(/\n/g)?.length ?? 0).toLocaleString()} rows)` : ''} →
            </button>
          )}
        </div>
      </section>
      <p className="muted small">
        Samples contain metadata only (no row data). AdventureWorks: © Microsoft, MIT license. TPC-H / TPC-DS: schema names of the TPC benchmarks (a
        trademark of the Transaction Processing Performance Council), as shipped in Databricks' samples catalog.
      </p>
    </div>
  );
}
