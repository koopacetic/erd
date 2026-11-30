import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { ProgressInfo, WorkerOut } from './analyze.worker.ts';
import { Loading } from './components/Loading.tsx';
import { PrivacyNote } from './components/PrivacyNote.tsx';
import { ThemeToggle } from './components/ThemeToggle.tsx';
import type { Evaluation } from './lib/evaluate.ts';
import type { ErdExportFile } from './lib/exportFile.ts';
import type { Dataset, Link, LinkStatus, PkGuess } from './lib/model.ts';
import { type Edits, emptyEdits, hasConsent, type SavedSession, saveSession } from './lib/storage.ts';
import { defaultView, loadView, saveView, type ViewState, viewSignature } from './lib/view.ts';
import { ResolvePage } from './pages/Resolve.tsx';
import { StartPage } from './pages/Start.tsx';

// Cytoscape + ELK are only needed on the Explore page; load them on demand.
const ExplorePage = lazy(() => import('./pages/Explore.tsx'));
const ExportPage = lazy(() => import('./pages/Export.tsx'));

export interface Analysis {
  dataset: Dataset;
  pks: Map<string, PkGuess | null>;
  links: Link[];
  rowCount: number;
  format: string;
  ms: number;
  label: string;
  text: string;
  /** Inference with constraints ignored, scored against them (only when constraints exist). */
  check?: Evaluation;
}

/** Everything the pages can change. */
export interface Actions {
  updateLinks: (ids: string[], patch: { status?: LinkStatus; to?: string }) => void;
  addLinks: (links: Link[]) => void;
  /** Set a table's PK (null = "no PK"); re-runs link inference. */
  setPk: (tableId: string, columns: string[] | null) => void;
  /** Drop the user's PK choice and go back to declared/inferred. */
  resetPk: (tableId: string) => void;
  toggleReviewed: (key: string) => void;
}

type Page = 'start' | 'resolve' | 'explore' | 'export';
type Busy = { message: string; progress?: ProgressInfo };

export function App() {
  const [page, setPage] = useState<Page>('start');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [edits, setEdits] = useState<Edits>(emptyEdits);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [view, setViewState] = useState<ViewState | null>(null);
  const viewSig = useRef('');
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const run = useCallback(
    (text: string, label: string, opts: { decisions?: SavedSession['decisions']; edits: Edits; goto?: Page; message?: string; view?: ViewState }) => {
      setError(null);
      setBusy({ message: opts.message ?? 'Starting analysis…' });
      workerRef.current?.terminate();
      const worker = new Worker(new URL('./analyze.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      worker.onmessage = (e: MessageEvent<WorkerOut>) => {
        const m = e.data;
        if (m.type === 'progress') {
          setBusy({ message: opts.message ?? m.stage, progress: m });
        } else if (m.type === 'error') {
          setBusy(null);
          setError(m.message);
          worker.terminate();
        } else {
          const links = m.links;
          if (opts.decisions) applyDecisions(links, m.pks, opts.decisions);
          const have = new Set(links.map((l) => l.id));
          for (const l of opts.edits.manualLinks) {
            if (have.has(l.id)) continue;
            const d = opts.decisions?.[l.id];
            links.push({ ...l, status: d?.status ?? l.status ?? 'accepted' });
          }
          setEdits(opts.edits);
          // Keep the diagram selection across re-analysis and page switches (sessionStorage, this tab only).
          const sig = viewSignature(label, text, m.dataset.tables.length);
          if (opts.view) {
            viewSig.current = sig;
            setViewState(opts.view);
            saveView(sig, opts.view);
          } else if (sig !== viewSig.current) {
            viewSig.current = sig;
            setViewState(loadView(sig) ?? defaultView(m.dataset.tables, links));
          }
          setAnalysis({ dataset: m.dataset, pks: m.pks, links, rowCount: m.rowCount, format: m.format, ms: m.ms, label, text, check: m.check });
          setBusy(null);
          if (opts.goto) setPage(opts.goto);
          worker.terminate();
        }
      };
      worker.postMessage({ text, pkOverrides: opts.edits.pkOverrides, ignoreDeclared: opts.edits.ignoreDeclared });
    },
    [],
  );

  const analyze = useCallback(
    (text: string, label: string, saved?: SavedSession, ignoreDeclared = false) => {
      const e = saved?.edits ?? { ...emptyEdits(), ignoreDeclared };
      run(text, label, { decisions: saved?.decisions, edits: e, goto: 'resolve' });
    },
    [run],
  );
  /** Restore a step-4 JSON export: same metadata, decisions, PK choices, added links and diagram. */
  const restore = useCallback(
    (f: ErdExportFile) => {
      run(f.input, f.label, { decisions: f.decisions, edits: f.edits, view: f.view, goto: 'explore', message: 'Restoring export…' });
    },
    [run],
  );

  // Refs so callbacks always see the latest analysis/edits without re-creating.
  const analysisRef = useRef(analysis);
  const editsRef = useRef(edits);
  analysisRef.current = analysis;
  editsRef.current = edits;

  const rerunWith = useCallback(
    (next: Edits, message: string) => {
      const a = analysisRef.current;
      if (!a) return;
      run(a.text, a.label, { decisions: collectDecisions(a.links), edits: next, message });
    },
    [run],
  );

  const actions: Actions = {
    updateLinks: useCallback((ids, patch) => {
      setAnalysis((a) => {
        if (!a) return a;
        const set = new Set(ids);
        return { ...a, links: a.links.map((l) => (set.has(l.id) ? retarget({ ...l, status: patch.status ?? l.status }, patch.to, a.pks) : l)) };
      });
    }, []),
    addLinks: useCallback((toAdd) => {
      const a = analysisRef.current;
      if (!a) return;
      const have = new Set(a.links.map((l) => l.id));
      const fresh = toAdd.filter((l) => !have.has(l.id)).map((l) => ({ ...l, status: 'accepted' as const }));
      setEdits((e) => ({ ...e, manualLinks: [...e.manualLinks, ...fresh] }));
      setAnalysis({ ...a, links: [...a.links, ...fresh] });
    }, []),
    setPk: useCallback(
      (tableId, columns) => {
        const e = editsRef.current;
        rerunWith({ ...e, pkOverrides: { ...e.pkOverrides, [tableId]: columns ?? [] } }, 'Updating primary key and re-inferring links…');
      },
      [rerunWith],
    ),
    resetPk: useCallback(
      (tableId) => {
        const e = editsRef.current;
        const pkOverrides = { ...e.pkOverrides };
        delete pkOverrides[tableId];
        rerunWith({ ...e, pkOverrides }, 'Re-inferring links…');
      },
      [rerunWith],
    ),
    toggleReviewed: useCallback((key) => {
      setEdits((e) => ({ ...e, reviewed: e.reviewed.includes(key) ? e.reviewed.filter((k) => k !== key) : [...e.reviewed, key] }));
    }, []),
  };

  const setView = useCallback((update: (v: ViewState) => ViewState) => {
    setViewState((v) => {
      if (!v) return v;
      const next = update(v);
      saveView(viewSig.current, next);
      return next;
    });
  }, []);

  // Autosave when the user has opted in.
  useEffect(() => {
    if (!analysis || !hasConsent()) return;
    const t = setTimeout(() => {
      void saveSession({
        version: 1,
        savedAt: new Date().toISOString(),
        label: analysis.label,
        text: analysis.text,
        decisions: collectDecisions(analysis.links),
        edits,
      });
    }, 500);
    return () => clearTimeout(t);
  }, [analysis, edits]);

  return (
    <div className="app">
      <header className="topbar">
        <strong className="brand">ERD Explorer</strong>
        <nav>
          {(['start', 'resolve', 'explore', 'export'] as Page[]).map((p, i) => (
            <button
              type="button"
              key={p}
              className={page === p ? 'tab active' : 'tab'}
              disabled={p !== 'start' && !analysis}
              onClick={() => setPage(p)}
            >
              {i + 1}. {{ start: 'Data', resolve: 'Resolve links', explore: 'Explore', export: 'Export' }[p]}
            </button>
          ))}
        </nav>
        <div className="header-right">
          <ThemeToggle />
          <PrivacyNote />
        </div>
      </header>
      <main className={page === 'explore' ? 'main main-full' : 'main'}>
        {busy && <Loading message={busy.message} progress={busy.progress} overlay />}
        {error && (
          <div className="error" role="alert">
            Could not read the input: {error}
          </div>
        )}
        {page === 'start' && <StartPage onAnalyze={analyze} onRestore={restore} busy={!!busy} />}
        {page === 'resolve' && analysis && <ResolvePage analysis={analysis} edits={edits} actions={actions} onExplore={() => setPage('explore')} />}
        {page === 'explore' && analysis && view && (
          <Suspense fallback={<Loading message="Loading graph engine…" overlay />}>
            <ExplorePage analysis={analysis} view={view} setView={setView} updateLinks={actions.updateLinks} onExport={() => setPage('export')} />
          </Suspense>
        )}
        {page === 'export' && analysis && view && (
          <Suspense fallback={<Loading message="Loading export tools…" overlay />}>
            <ExportPage analysis={analysis} view={view} edits={edits} />
          </Suspense>
        )}
      </main>
    </div>
  );
}

/** Points a link at one of its alternative targets (that target's single-column PK). */
function retarget(l: Link, to: string | undefined, pks: Map<string, PkGuess | null>): Link {
  if (!to || to === l.to) return l;
  const pk = pks.get(to);
  const alternatives = [l.to, ...(l.alternatives ?? [])].filter((x) => x !== to);
  return {
    ...l,
    to,
    toColumns: pk?.columns.length === 1 ? pk.columns : l.toColumns,
    alternatives,
    source: l.source === 'declared' ? 'declared' : 'user',
  };
}

function collectDecisions(links: Link[]): SavedSession['decisions'] {
  const out: SavedSession['decisions'] = {};
  for (const l of links) if (l.source !== 'declared') out[l.id] = { status: l.status ?? 'pending', to: l.to };
  return out;
}

function applyDecisions(links: Link[], pks: Map<string, PkGuess | null>, decisions: SavedSession['decisions']) {
  for (let i = 0; i < links.length; i++) {
    const d = decisions[links[i].id];
    if (d) links[i] = retarget({ ...links[i], status: d.status }, d.to, pks);
  }
}
