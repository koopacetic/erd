import cytoscape, { type Core } from 'cytoscape';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Analysis } from '../App.tsx';
import { Loading } from '../components/Loading.tsx';
import { THEME_EVENT } from '../components/ThemeToggle.tsx';
import { buildGraph, neighborhood, rankByCentrality } from '../lib/graph.ts';
import type { LinkStatus } from '../lib/model.ts';
import {
  buildElements,
  buildStyle,
  type Detail,
  type EdgeLabel,
  type EdgeStyle,
  ELK_MAX,
  type LayoutKind,
  MERGED_PREFIX,
  runLayout,
  type ViewState,
} from '../lib/render.ts';
import { isLayered } from '../lib/view.ts';

type Selection = { kind: 'node' | 'edge'; id: string } | null;
/** Anchor of the selected element in canvas pixels: centre x, top and bottom y. */
type Anchor = { x: number; top: number; bottom: number };

interface Props {
  analysis: Analysis;
  view: ViewState;
  setView: (update: (v: ViewState) => ViewState) => void;
  updateLinks: (ids: string[], patch: { status?: LinkStatus; to?: string }) => void;
  onExport: () => void;
}

export default function ExplorePage({ analysis, view, setView, updateLinks, onExport }: Props) {
  const { dataset, pks, links } = analysis;
  const { focus, detail, edgeLabel, showAll, showSelf, layout, spacing, edgeStyle, mergeParallel } = view;
  const byId = useMemo(() => new Map(dataset.tables.map((t) => [t.id, t])), [dataset]);
  const active = useMemo(() => links.filter((l) => l.status !== 'rejected'), [links]);
  const graph = useMemo(
    () =>
      buildGraph(
        dataset.tables.map((t) => t.id),
        active,
      ),
    [dataset, active],
  );
  const ranked = useMemo(() => rankByCentrality(graph), [graph]);

  const [layoutBusy, setLayoutBusy] = useState<string | null>('Preparing graph…');
  const [sel, setSel] = useState<Selection>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [query, setQuery] = useState('');

  const containerRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const selRef = useRef<Selection>(null);
  const layoutVersion = useRef(0);
  const focusLatest = useRef(view.focus);
  focusLatest.current = view.focus;
  selRef.current = sel;

  const included = useMemo(() => new Set(view.included.filter((id) => byId.has(id))), [view.included, byId]);
  const visible = useMemo(() => (showAll ? new Set(dataset.tables.map((t) => t.id)) : included), [showAll, included, dataset]);
  const hiddenNeighbors = useCallback((id: string) => [...(graph.adj.get(id) ?? [])].filter((n) => !visible.has(n)), [graph, visible]);
  /** Ghost nodes: not-yet-added relations of the tables whose "potential relations" are switched on. */
  const ghosts = useMemo(() => {
    const g = new Set<string>();
    if (showAll) return g;
    for (const src of view.ghosts) if (visible.has(src)) for (const n of hiddenNeighbors(src)) g.add(n);
    return g;
  }, [view.ghosts, visible, hiddenNeighbors, showAll]);
  /** Large views get a cheaper renderer (cached textures and hidden edges while panning/zooming). */
  const bigMode = visible.size + ghosts.size > ELK_MAX;
  const effectiveDetail: Detail = bigMode ? 'names' : detail;

  // ---------- view operations ----------
  const patch = useCallback((p: Partial<ViewState>) => setView((v) => ({ ...v, ...p })), [setView]);
  /** Make `id` the focus. Keeps the current selection; adds `id` if it isn't shown yet. */
  const focusOn = useCallback(
    (id: string) => {
      setView((v) => ({ ...v, focus: id, included: v.included.includes(id) || v.showAll ? v.included : [...v.included, id] }));
    },
    [setView],
  );
  /** Replace the selection with `id` and its neighbors (the view's depth: 1–2 hops, set on first load). */
  const startHere = useCallback(
    (id: string) => {
      setView((v) => ({ ...v, focus: id, included: [...neighborhood(graph, id, v.depth)], showAll: false, ghosts: [] }));
      setSel(null);
    },
    [graph, setView],
  );
  const addNodes = useCallback((ids: Iterable<string>) => setView((v) => ({ ...v, included: [...new Set([...v.included, ...ids])] })), [setView]);
  const removeNode = (id: string) => {
    setView((v) => ({ ...v, included: v.included.filter((x) => x !== id), ghosts: v.ghosts.filter((x) => x !== id) }));
    setSel(null);
  };
  const removeAll = () => {
    setView((v) => ({ ...v, included: [v.focus], ghosts: [], showAll: false }));
    setSel(null);
  };
  const toggleGhosts = (id: string, on: boolean) =>
    setView((v) => ({ ...v, ghosts: on ? [...new Set([...v.ghosts, id])] : v.ghosts.filter((x) => x !== id) }));

  // ---------- elements (focus is applied separately so refocusing doesn't re-layout a layered view) ----------
  const elements = useMemo(
    () => buildElements({ visible, ghosts, byId, pks, links, graph, detail: effectiveDetail, edgeLabel, showSelf, mergeParallel }),
    [visible, ghosts, byId, pks, links, graph, effectiveDetail, edgeLabel, showSelf, mergeParallel],
  );
  /** Radial and force layouts are built around the focus, so they re-run when it changes. */
  const layoutFocus = isLayered(layout) && !bigMode ? '' : focus;
  /** The routed layout asks ELK for a routing style, so the line choice changes the layout. */
  const routing = layout === 'routed' ? edgeStyle : '';

  // ---------- cytoscape lifecycle ----------
  const updateAnchor = useCallback(() => {
    const cy = cyRef.current;
    const s = selRef.current;
    if (!cy || !s) return setAnchor(null);
    const el = cy.getElementById(s.id);
    if (el.empty()) return setAnchor(null);
    if (s.kind === 'node') {
      const p = el.renderedPosition();
      const h = el.renderedOuterHeight() / 2;
      setAnchor({ x: p.x, top: p.y - h, bottom: p.y + h });
    } else {
      const p = (el as cytoscape.EdgeSingular).renderedMidpoint();
      setAnchor({ x: p.x, top: p.y, bottom: p.y });
    }
  }, []);

  const focusRef = useRef(focusOn);
  focusRef.current = focusOn;
  const addRef = useRef(addNodes);
  addRef.current = addNodes;
  const styleArgs = useRef({ edgeStyle, layout });
  styleArgs.current = { edgeStyle, layout };

  useEffect(() => {
    const cy = cytoscape({
      container: containerRef.current,
      style: buildStyle(false, styleArgs.current.edgeStyle, styleArgs.current.layout),
      textureOnViewport: bigMode,
      hideEdgesOnViewport: bigMode,
      minZoom: 0.05,
      maxZoom: 3,
    });
    cyRef.current = cy;
    // Test hook: ?debug in the URL exposes the instance for browser smoke tests.
    if (new URLSearchParams(location.search).has('debug')) (window as unknown as { __erdCy?: Core }).__erdCy = cy;
    cy.on('tap', 'node', (e) => {
      // Clicking a ghost adds it to the diagram for real.
      if (e.target.data('ghost')) addRef.current([e.target.id()]);
      else setSel({ kind: 'node', id: e.target.id() });
    });
    cy.on('tap', 'edge', (e) => {
      if (!e.target.data('ghost')) setSel({ kind: 'edge', id: e.target.id() });
    });
    cy.on('tap', (e) => {
      if (e.target === cy) setSel(null);
    });
    cy.on('dbltap', 'node', (e) => {
      if (!e.target.data('ghost')) focusRef.current(e.target.id());
    });
    cy.on('mouseover', 'node[ghost = 1]', () => {
      if (containerRef.current) containerRef.current.style.cursor = 'copy';
    });
    cy.on('mouseout', 'node', () => {
      if (containerRef.current) containerRef.current.style.cursor = '';
    });
    cy.on('pan zoom position', () => updateAnchor());
    const restyle = () => cy.style(buildStyle(false, styleArgs.current.edgeStyle, styleArgs.current.layout));
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', restyle);
    window.addEventListener(THEME_EVENT, restyle);
    return () => {
      mq.removeEventListener('change', restyle);
      window.removeEventListener(THEME_EVENT, restyle);
      cy.destroy();
      cyRef.current = null;
    };
  }, [updateAnchor, bigMode]);

  useEffect(() => {
    cyRef.current?.style(buildStyle(false, edgeStyle, layout));
  }, [edgeStyle, layout]);

  const markFocus = useCallback((cy: Core, id: string) => {
    cy.batch(() => {
      cy.nodes('[focus = 1]').data('focus', 0);
      cy.getElementById(id).data('focus', 1);
    });
  }, []);

  // Re-render + layout whenever the elements or layout settings change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: bigMode recreates the Cytoscape instance, so the elements must be re-added and laid out again.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const version = ++layoutVersion.current;
    const n = elements.filter((e) => e.group === 'nodes').length;
    setLayoutBusy(n > ELK_MAX ? `Drawing ${n.toLocaleString()} tables…` : `Laying out ${n} tables…`);
    let cancelled = false;
    const stale = () => cancelled || version !== layoutVersion.current;
    // Let the spinner paint before the (synchronous) cytoscape work.
    requestAnimationFrame(() =>
      requestAnimationFrame(async () => {
        if (stale()) return;
        cy.batch(() => {
          cy.elements().remove();
          cy.add(elements);
        });
        markFocus(cy, focusLatest.current);
        try {
          // The line style only affects the layout when ELK routes the lines (routing); otherwise it's just a restyle.
          await runLayout(
            cy,
            { layout, spacing, focus: layoutFocus || focusLatest.current, edgeStyle: (routing || styleArgs.current.edgeStyle) as EdgeStyle },
            stale,
          );
        } finally {
          if (!stale()) {
            setLayoutBusy(null);
            updateAnchor();
          }
        }
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [elements, updateAnchor, bigMode, layout, spacing, layoutFocus, markFocus, routing]);

  // Focus changes without a re-layout (layered view): restyle and pan to the table.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    markFocus(cy, focus);
    const node = cy.getElementById(focus);
    if (node.nonempty() && isLayered(layout) && !bigMode) cy.animate({ center: { eles: node } }, { duration: 250 });
  }, [focus, layout, bigMode, markFocus]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements().unselect();
    if (sel) cy.getElementById(sel.id).select();
    updateAnchor();
  }, [sel, updateAnchor]);

  // ---------- popover placement: above the element, flipped below when there's no room, clamped sideways ----------
  const [popStyle, setPopStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the popover's content (sel, links, view) changes its size.
  useLayoutEffect(() => {
    const pop = popRef.current;
    const box = containerRef.current;
    if (!pop || !box || !anchor) return;
    const { width: pw, height: ph } = pop.getBoundingClientRect();
    const W = box.clientWidth;
    const H = box.clientHeight;
    const gap = 10;
    const above = anchor.top - gap - ph >= 4;
    let top = above ? anchor.top - gap - ph : anchor.bottom + gap;
    top = Math.max(4, Math.min(top, H - ph - 4));
    const left = Math.max(4, Math.min(anchor.x - pw / 2, W - pw - 4));
    setPopStyle({ left, top, visibility: 'visible' });
  }, [anchor, sel, links, view]);

  // ---------- search ----------
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const rank = new Map(ranked.map((id, i) => [id, i]));
    return dataset.tables
      .map((t) => ({ t, s: matchScore(t.name.toLowerCase(), q) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || rank.get(a.t.id)! - rank.get(b.t.id)!)
      .slice(0, 10)
      .map((x) => x.t);
  }, [query, dataset, ranked]);

  // ---------- selection details ----------
  const selNode = sel?.kind === 'node' ? byId.get(sel.id) : undefined;
  const selLinks =
    sel?.kind === 'edge'
      ? sel.id.startsWith(MERGED_PREFIX)
        ? ((cyRef.current?.getElementById(sel.id).data('linkIds') as string[] | undefined) ?? [])
            .map((id) => links.find((l) => l.id === id))
            .filter((l) => !!l)
        : links.filter((l) => l.id === sel.id)
      : [];
  const name = (id: string) => byId.get(id)?.name ?? id;
  const selHidden = selNode ? hiddenNeighbors(selNode.id) : [];

  return (
    <div className="explore">
      <aside className="sidebar">
        <input
          type="search"
          className="search"
          placeholder={`Search ${dataset.tables.length.toLocaleString()} tables…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search tables"
        />
        {results.length > 0 && (
          <ul className="list">
            {results.map((t) => (
              <li key={t.id}>
                <span className="list-name" title={t.id}>
                  {t.name}
                </span>
                <button
                  type="button"
                  className="mini"
                  onClick={() => {
                    focusOn(t.id);
                    setQuery('');
                  }}
                  title="Make this the focus (adds it if needed)"
                >
                  Focus
                </button>
                {visible.has(t.id) ? (
                  <span className="tag in">in diagram</span>
                ) : (
                  <button type="button" className="mini add" onClick={() => addNodes([t.id])}>
                    + Add
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="row spread">
          <h3>In the diagram ({visible.size})</h3>
          {!showAll && visible.size > 1 && (
            <button type="button" className="mini" onClick={removeAll} title="Remove every table except the focus">
              Remove all
            </button>
          )}
        </div>
        <ul className="list in-view">
          {ranked
            .filter((id) => visible.has(id))
            .slice(0, showAll ? 30 : undefined)
            .map((id) => (
              <li key={id} className={id === focus ? 'is-focus' : ''}>
                <span className="check" aria-hidden="true">
                  ✓
                </span>
                <button type="button" className="link" onClick={() => focusOn(id)} title="Make this the focus (selection stays the same)">
                  {name(id)}
                </button>
                {id === focus ? (
                  <span className="tag">focus</span>
                ) : (
                  !showAll && (
                    <button type="button" className="mini" onClick={() => removeNode(id)} title="Remove from the diagram">
                      Remove
                    </button>
                  )
                )}
              </li>
            ))}
        </ul>
        <h3>Most referenced, not shown</h3>
        <ul className="list ranked">
          {ranked
            .filter((id) => !visible.has(id))
            .slice(0, 60)
            .map((id) => (
              <li key={id} className={ghosts.has(id) ? 'is-ghost' : ''}>
                <button type="button" className="link" onClick={() => focusOn(id)} title="Add and make it the focus">
                  {name(id)}
                </button>
                <span className="muted small" title="referenced by / total links">
                  {graph.inDegree.get(id)}/{graph.degree.get(id)}
                </span>
                <button type="button" className="mini add" onClick={() => addNodes([id])} title="Add to the diagram">
                  + Add
                </button>
              </li>
            ))}
          {ranked.every((id) => visible.has(id)) && <li className="muted small">All tables are in the diagram.</li>}
        </ul>
      </aside>

      <section className="canvas-area">
        <div className="canvas-toolbar">
          <span>
            Focus: <strong>{name(focus)}</strong>
          </span>
          <label>
            Detail{' '}
            <select value={detail} onChange={(e) => patch({ detail: e.target.value as Detail })} disabled={effectiveDetail !== detail}>
              <option value="names">Table names</option>
              <option value="keys">+ key columns</option>
              <option value="columns">+ all columns</option>
              <option value="types">+ columns &amp; types</option>
            </select>
          </label>
          <label>
            Edge labels{' '}
            <select value={edgeLabel} onChange={(e) => patch({ edgeLabel: e.target.value as EdgeLabel })}>
              <option value="none">None</option>
              <option value="column">Join column</option>
              <option value="pkfk">pk - fk</option>
              <option value="role">Role</option>
            </select>
          </label>
          <label className="nowrap">
            <input
              type="checkbox"
              checked={showAll}
              onChange={(e) => {
                patch({ showAll: e.target.checked });
                setSel(null);
              }}
            />{' '}
            Show all {dataset.tables.length.toLocaleString()} tables
          </label>
          <button type="button" onClick={() => cyRef.current?.fit(undefined, 30)}>
            Fit
          </button>
          {view.ghosts.length > 0 && (
            <button type="button" onClick={() => patch({ ghosts: [] })}>
              Hide all potential relations
            </button>
          )}
          <button type="button" className="primary" onClick={onExport}>
            Export →
          </button>
        </div>
        <div className="canvas-toolbar secondary">
          <label>
            Layout{' '}
            <select value={layout} onChange={(e) => patch({ layout: e.target.value as LayoutKind })} disabled={bigMode}>
              <option value="radial">Radial (focus in the middle)</option>
              <option value="layered">Layered (left → right)</option>
              <option value="routed">Layered + ELK line routing (lines avoid tables)</option>
              <option value="force">Force-directed</option>
            </select>
          </label>
          <label>
            Spacing{' '}
            <select value={spacing} onChange={(e) => patch({ spacing: Number(e.target.value) })}>
              <option value={0.75}>Compact</option>
              <option value={1}>Normal</option>
              <option value={1.5}>Roomy</option>
              <option value={2.2}>Very roomy</option>
            </select>
          </label>
          <label
            title={
              layout === 'routed'
                ? 'ELK routes every line around the tables in this style'
                : 'Line shape only; lines can still cross tables. Use the ELK routing layout to avoid that.'
            }
          >
            Lines{' '}
            <select value={edgeStyle} onChange={(e) => patch({ edgeStyle: e.target.value as EdgeStyle })}>
              <option value="curved">{layout === 'routed' ? 'Curved (splines)' : 'Curved'}</option>
              <option value="orthogonal">{layout === 'routed' ? 'Right-angled (orthogonal)' : 'Right-angled'}</option>
              <option value="straight">{layout === 'routed' ? 'Straight (polyline)' : 'Straight'}</option>
            </select>
          </label>
          <label className="nowrap" title="Draw several links between the same two tables (e.g. order/ship/due date keys) as one line">
            <input type="checkbox" checked={mergeParallel} onChange={(e) => patch({ mergeParallel: e.target.checked })} /> Merge parallel links
          </label>
          <label className="nowrap" title="Links from a table to itself, e.g. parent_account_key → account_key">
            <input type="checkbox" checked={showSelf} onChange={(e) => patch({ showSelf: e.target.checked })} /> Self-joins
          </label>
          <span className="muted small">
            Showing {visible.size} of {dataset.tables.length}
            {ghosts.size ? ` + ${ghosts.size} potential (click a faded table to add it)` : ''} · click a table for options, double-click to focus
          </span>
        </div>

        <div className="canvas-wrap">
          <div ref={containerRef} className="canvas" />
          {layoutBusy && <Loading message={layoutBusy} overlay />}
          {sel && anchor && (selNode || selLinks.length > 0) && (
            <div className="popover" ref={popRef} style={popStyle}>
              {selNode && (
                <>
                  <div className="popover-title">
                    {selNode.schema}.{selNode.name}
                  </div>
                  <div className="row wrap">
                    <button
                      type="button"
                      className="mini"
                      disabled={selNode.id === focus}
                      onClick={() => focusOn(selNode.id)}
                      title="Make this the focus; the selection stays the same"
                    >
                      Focus
                    </button>
                    <button
                      type="button"
                      className="mini"
                      onClick={() => startHere(selNode.id)}
                      title="Replace the diagram with this table and its neighboring tables"
                    >
                      Start here
                    </button>
                    <button type="button" className="mini" disabled={!selHidden.length} onClick={() => addNodes(selHidden)}>
                      Expand +{selHidden.length}
                    </button>
                    <button type="button" className="mini" disabled={selNode.id === focus || showAll} onClick={() => removeNode(selNode.id)}>
                      Remove
                    </button>
                    <button
                      type="button"
                      className="mini"
                      disabled={showAll}
                      onClick={() => patch({ included: [selNode.id], focus: selNode.id, ghosts: [] })}
                    >
                      Only this
                    </button>
                  </div>
                  {selHidden.length > 0 && !showAll && (
                    <label className="ghost-toggle">
                      <input
                        type="checkbox"
                        checked={view.ghosts.includes(selNode.id)}
                        onChange={(e) => toggleGhosts(selNode.id, e.target.checked)}
                      />
                      Show potential relations ({selHidden.length}) as faded tables. Click one to add it.
                    </label>
                  )}
                  {selHidden.length > 0 && (
                    <div className="hidden-neighbors">
                      <div className="muted small">
                        {selHidden.length} linked table{selHidden.length === 1 ? '' : 's'} not shown:
                      </div>
                      <ul className="list">
                        {selHidden.slice(0, 12).map((id) => (
                          <li key={id}>
                            <span className="list-name">{name(id)}</span>
                            <button type="button" className="mini add" onClick={() => addNodes([id])}>
                              + Add
                            </button>
                          </li>
                        ))}
                      </ul>
                      {selHidden.length > 12 && <div className="muted small">… and {selHidden.length - 12} more (use Expand)</div>}
                    </div>
                  )}
                </>
              )}
              {selLinks.length > 0 && (
                <>
                  <div className="popover-title">
                    {name(selLinks[0].from)} → {name(selLinks[0].to)}
                    {selLinks.length > 1 ? ` (${selLinks.length} links)` : ''}
                  </div>
                  {selLinks.map((l) => (
                    <div key={l.id} className="popover-link">
                      <div>
                        <code>{l.fromColumns.join(', ')}</code> → <code>{l.toColumns.join(', ')}</code>
                      </div>
                      <div className="muted small">
                        {l.source} · conf {l.confidence.toFixed(2)} · {l.status} · {l.reasons.join('; ')}
                      </div>
                      {l.source !== 'declared' && (
                        <div className="row wrap">
                          <button
                            type="button"
                            className="mini"
                            disabled={l.status === 'accepted'}
                            onClick={() => updateLinks([l.id], { status: 'accepted' })}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="mini"
                            onClick={() => {
                              updateLinks([l.id], { status: 'rejected' });
                              if (selLinks.length === 1) setSel(null);
                            }}
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {!showAll && (
                    <div className="row wrap">
                      {[selLinks[0].from, selLinks[0].to]
                        .filter((id, i, a) => id !== focus && a.indexOf(id) === i)
                        .map((id) => (
                          <button type="button" key={id} className="mini" onClick={() => removeNode(id)}>
                            Remove {name(id)}
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <div className="legend small">
          <span>
            <i className="sw dim" /> dimension
          </span>
          <span>
            <i className="sw fact" /> fact
          </span>
          <span>
            <i className="sw other" /> other
          </span>
          <span>
            <i className="sw view" /> view
          </span>
          <span>
            <i className="sw ghost" /> potential (click to add)
          </span>
          <span>
            <i className="ln solid" /> declared
          </span>
          <span>
            <i className="ln dashed" /> inferred
          </span>
          <span>
            <i className="ln dotted" /> needs review
          </span>
          <span>
            <i className="ln loop" /> self-join
          </span>
          <span className="muted">×N = merged parallel links</span>
        </div>
      </section>
    </div>
  );
}

function matchScore(name: string, q: string): number {
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  const i = name.indexOf(q);
  if (i >= 0) return 60 - Math.min(i, 30);
  // subsequence match ("fis" -> fact_internet_sales)
  let j = 0;
  for (const ch of name) if (ch === q[j]) j++;
  return j === q.length ? 10 : 0;
}
