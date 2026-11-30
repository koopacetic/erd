import cytoscape, { type Core } from 'cytoscape';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Analysis } from '../App.tsx';
import { Loading } from '../components/Loading.tsx';
import { THEME_EVENT } from '../components/ThemeToggle.tsx';
import { buildExportFile } from '../lib/exportFile.ts';
import { buildGraph } from '../lib/graph.ts';
import { toMermaid } from '../lib/mermaid.ts';
import { buildElements, buildStyle, type Detail, type EdgeLabel, runLayout, token, type ViewState } from '../lib/render.ts';
import type { Edits } from '../lib/storage.ts';

interface Props {
  analysis: Analysis;
  view: ViewState;
  edits: Edits;
}

export default function ExportPage({ analysis, view, edits }: Props) {
  const { dataset, pks, links } = analysis;
  const byId = useMemo(() => new Map(dataset.tables.map((t) => [t.id, t])), [dataset]);
  const graph = useMemo(
    () =>
      buildGraph(
        dataset.tables.map((t) => t.id),
        links.filter((l) => l.status !== 'rejected'),
      ),
    [dataset, links],
  );
  const tableIds = useMemo(
    () => (view.showAll ? dataset.tables.map((t) => t.id) : view.included.filter((id) => byId.has(id))),
    [view, dataset, byId],
  );

  const [detail, setDetail] = useState<Detail>(view.detail);
  const [edgeLabel, setEdgeLabel] = useState<EdgeLabel>(view.edgeLabel);
  const [showSelf, setShowSelf] = useState(view.showSelf);
  const [scale, setScale] = useState(2);
  const [transparent, setTransparent] = useState(false);
  const [busy, setBusy] = useState<string | null>('Rendering preview…');
  const [copied, setCopied] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);

  const mermaid = useMemo(
    () => toMermaid({ tableIds, byId, pks, links, detail, edgeLabel, showSelf }),
    [tableIds, byId, pks, links, detail, edgeLabel, showSelf],
  );

  // The view can't change while this page is open; a ref keeps the one-time init effect honest.
  const styleRef = useRef({ edgeStyle: view.edgeStyle, layout: view.layout });
  styleRef.current = { edgeStyle: view.edgeStyle, layout: view.layout };

  // Preview in the current theme's colours (the downloaded image matches it).
  useEffect(() => {
    const style = () => buildStyle(true, styleRef.current.edgeStyle, styleRef.current.layout);
    const cy = cytoscape({ container: containerRef.current, style: style(), minZoom: 0.05, maxZoom: 3 });
    cyRef.current = cy;
    const restyle = () => cy.style(style());
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', restyle);
    window.addEventListener(THEME_EVENT, restyle);
    return () => {
      mq.removeEventListener('change', restyle);
      window.removeEventListener(THEME_EVENT, restyle);
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    let cancelled = false;
    setBusy(`Laying out ${tableIds.length} tables…`);
    const elements = buildElements({
      visible: new Set(tableIds),
      byId,
      pks,
      links,
      graph,
      detail: tableIds.length > 150 ? 'names' : detail,
      edgeLabel,
      showSelf,
      mergeParallel: view.mergeParallel,
    });
    requestAnimationFrame(() =>
      requestAnimationFrame(async () => {
        if (cancelled) return;
        cy.batch(() => {
          cy.elements().remove();
          cy.add(elements);
        });
        await runLayout(cy, { layout: view.layout, spacing: view.spacing, focus: view.focus, edgeStyle: view.edgeStyle }, () => cancelled);
        if (!cancelled) setBusy(null);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [tableIds, byId, pks, links, graph, detail, edgeLabel, showSelf, view.mergeParallel, view.layout, view.spacing, view.focus, view.edgeStyle]);

  const baseName = `erd-${(byId.get(view.focus)?.name ?? 'view').replace(/[^\w-]/g, '_')}-${tableIds.length}-tables`;

  const saveImage = async (kind: 'png' | 'jpg') => {
    const cy = cyRef.current;
    if (!cy) return;
    setBusy(`Creating ${kind.toUpperCase()}…`);
    await new Promise((r) => requestAnimationFrame(r));
    // Background = the current theme's surface colour, so the image matches what's on screen.
    const bg = token('--surface', '#ffffff');
    const opts = { output: 'blob' as const, full: true, scale, bg: kind === 'jpg' || !transparent ? bg : undefined };
    const blob = kind === 'png' ? cy.png(opts) : cy.jpg({ ...opts, quality: 0.92 });
    download(blob as unknown as Blob, `${baseName}.${kind}`);
    setBusy(null);
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked: the text is selectable */
    }
  };

  const json = useMemo(
    () => JSON.stringify(buildExportFile(analysis, { ...view, included: tableIds, ghosts: [] }, edits), null, 1),
    [analysis, view, tableIds, edits],
  );

  return (
    <div className="page export">
      <section className="card">
        <div className="row spread wrap">
          <h2>
            Export the current view <span className="muted">({tableIds.length} tables)</span>
          </h2>
          <div className="row wrap">
            <label>
              Detail{' '}
              <select value={detail} onChange={(e) => setDetail(e.target.value as Detail)}>
                <option value="names">Table names</option>
                <option value="keys">+ key columns</option>
                <option value="columns">+ all columns</option>
                <option value="types">+ columns &amp; types</option>
              </select>
            </label>
            <label>
              Edge labels{' '}
              <select value={edgeLabel} onChange={(e) => setEdgeLabel(e.target.value as EdgeLabel)}>
                <option value="none">None</option>
                <option value="column">Join column</option>
                <option value="pkfk">pk - fk</option>
                <option value="role">Role</option>
              </select>
            </label>
            <label className="nowrap">
              <input type="checkbox" checked={showSelf} onChange={(e) => setShowSelf(e.target.checked)} /> Self-joins
            </label>
          </div>
        </div>
        <p className="muted small">
          Only the tables in the diagram are exported. Potential (faded) tables are left out. Layout, spacing and line style come from Explore; the
          options here don't change the Explore view. The image uses the current theme (switch Light/Dark at the top right).
        </p>
        <div className="export-preview">
          <div ref={containerRef} className="canvas" />
          {busy && <Loading message={busy} overlay />}
        </div>
      </section>

      <div className="export-grid">
        <section className="card">
          <h2>Image</h2>
          <div className="row wrap">
            <label>
              Scale{' '}
              <select value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                <option value={1}>1×</option>
                <option value={2}>2× (sharp)</option>
                <option value={3}>3× (print)</option>
              </select>
            </label>
            <label className="nowrap">
              <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} /> Transparent PNG
            </label>
          </div>
          <div className="row wrap" style={{ marginTop: 10 }}>
            <button type="button" className="primary" disabled={!!busy} onClick={() => void saveImage('png')}>
              Download PNG
            </button>
            <button type="button" disabled={!!busy} onClick={() => void saveImage('jpg')}>
              Download JPG
            </button>
          </div>
        </section>

        <section className="card">
          <h2>Mermaid</h2>
          <p className="muted small">
            Paste into GitHub, GitLab, Notion, Confluence or any Markdown that renders <code>mermaid</code> blocks. FK → PK; dashed lines mark links
            that were not declared.
          </p>
          <div className="row wrap">
            <button type="button" className="primary" onClick={() => void copy(mermaid, 'mermaid')}>
              {copied === 'mermaid' ? 'Copied ✓' : 'Copy Mermaid'}
            </button>
            <button type="button" onClick={() => void copy(`\`\`\`mermaid\n${mermaid}\`\`\`\n`, 'md')}>
              {copied === 'md' ? 'Copied ✓' : 'Copy as Markdown block'}
            </button>
            <button type="button" onClick={() => download(new Blob([mermaid], { type: 'text/plain' }), `${baseName}.mmd`)}>
              Download .mmd
            </button>
          </div>
          <textarea className="code export-text" readOnly value={mermaid} spellCheck={false} />
        </section>

        <section className="card">
          <h2>Dataset + view (JSON)</h2>
          <p className="muted small">
            The pasted metadata, your link decisions, PK choices, added links and this view, as one file you can keep or send. To restore it, paste it
            (or open the file) on <b>1. Data</b>.
          </p>
          <div className="row wrap">
            <button type="button" onClick={() => download(new Blob([json], { type: 'application/json' }), `${baseName}.erd.json`)}>
              Download JSON
            </button>
            <button type="button" onClick={() => void copy(json, 'json')}>
              {copied === 'json' ? 'Copied ✓' : 'Copy JSON'}
            </button>
            <span className="muted small">{(json.length / 1024).toFixed(0)} KB</span>
          </div>
        </section>

        <section className="card">
          <h2>
            Share link <span className="tag">planned</span>
          </h2>
          <p className="muted small">
            A link containing just the tables in this view, compressed into the URL fragment (never sent to a server). Views too large for a link will
            fall back to PNG and JSON export.
          </p>
        </section>
      </div>
    </div>
  );
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
