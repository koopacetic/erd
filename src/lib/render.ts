// Shared diagram rendering for Explore and Export: view state, Cytoscape
// elements and styles, and layout (ELK layered or a fast concentric layout).
import type cytoscape from 'cytoscape';
import type { ElementDefinition, StylesheetJson } from 'cytoscape';
import ELK from 'elkjs/lib/elk-api.js';
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { Graph } from './graph.ts';
import type { Link, PkGuess, Table } from './model.ts';
import { entityOf, flat, tokenize } from './names.ts';
import { isView } from './stats.ts';

export type { Detail, EdgeLabel, EdgeStyle, LayoutKind, ViewState } from './view.ts';

import { type Detail, type EdgeLabel, type EdgeStyle, isLayered, type LayoutKind } from './view.ts';

export const ELK_MAX = 150; // above this, use a fast concentric layout instead of ELK
const MAX_COLUMN_LINES = 40;
const CHAR_W = 7.3;
const LINE_H = 15;

/** Created on first use: the worker isn't needed until a layered layout runs (and doesn't exist in tests). */
let elkInstance: InstanceType<typeof ELK> | undefined;
const elk = () => {
  elkInstance ??= new ELK({ workerUrl: elkWorkerUrl });
  return elkInstance;
};

// ---------- elements ----------
const DIM_WORDS = new Set(['dim', 'd', 'lkp', 'ref', 'dimension', 'lookup']);
const FACT_WORDS = new Set(['fact', 'fct', 'f', 'facts']);

/**
 * dim / fact / view / other. By name first (prefix or suffix: dim_customer, date_dim, fact_sales,
 * sales_fact); otherwise by link pattern: a table pointing at 3+ tables, more than point at it, is
 * fact-like (store_sales); one referenced at least as often as it references is dimension-like (customer).
 */
export function tableKind(t: Table, inDeg = 0, outDeg = 0): string {
  if (isView(t.type)) return 'view';
  const p = entityOf(t.name).prefix;
  const toks = tokenize(t.name);
  const last = toks.length > 1 ? toks[toks.length - 1] : '';
  const flatName = t.name.toLowerCase();
  if ((p && DIM_WORDS.has(p)) || DIM_WORDS.has(last) || (toks.length === 1 && /.{4,}dim$/.test(flatName))) return 'dim';
  if ((p && FACT_WORDS.has(p)) || FACT_WORDS.has(last) || (toks.length === 1 && /.{4,}fact$/.test(flatName))) return 'fact';
  if (outDeg >= 3 && outDeg > inDeg) return 'fact';
  if (inDeg >= 1 && inDeg >= outDeg) return 'dim';
  return 'other';
}

export function fkColumnsByTable(links: Link[]): Map<string, Set<string>> {
  const fkCols = new Map<string, Set<string>>();
  for (const l of links) {
    if (l.status === 'rejected') continue;
    const s = fkCols.get(l.from) ?? new Set<string>();
    for (const c of l.fromColumns) s.add(flat(c));
    fkCols.set(l.from, s);
  }
  return fkCols;
}

export function nodeLabel(t: Table, pk: PkGuess | null | undefined, fk: Set<string>, detail: Detail): string[] {
  const title = t.name;
  if (detail === 'names') return [title];
  const pkSet = new Set((pk?.columns ?? []).map(flat));
  const cols = detail === 'keys' ? t.columns.filter((c) => pkSet.has(flat(c.name)) || fk.has(flat(c.name))) : t.columns;
  const lines = cols.slice(0, MAX_COLUMN_LINES).map((c) => {
    const tag = pkSet.has(flat(c.name)) ? (fk.has(flat(c.name)) ? 'PF' : 'PK') : fk.has(flat(c.name)) ? 'FK' : '  ';
    return `${tag} ${c.name}${detail === 'types' ? `  ${c.dataType.toLowerCase()}` : ''}`;
  });
  if (cols.length > MAX_COLUMN_LINES) lines.push(`   … ${cols.length - MAX_COLUMN_LINES} more`);
  if (!lines.length) return [title];
  const width = Math.max(title.length, ...lines.map((l) => l.length));
  return [title, '─'.repeat(width), ...lines];
}

export function edgeText(l: Link, mode: EdgeLabel): string {
  if (mode === 'none') return '';
  if (mode === 'role') return l.role ?? '';
  const from = l.fromColumns.join(', ');
  if (mode === 'column') return from;
  const to = l.toColumns.join(', ');
  return flat(from) === flat(to) ? from : `${to} - ${from}`;
}

export interface ElementInput {
  visible: Set<string>;
  ghosts?: Set<string>;
  byId: Map<string, Table>;
  pks: Map<string, PkGuess | null>;
  links: Link[];
  graph: Graph;
  detail: Detail;
  edgeLabel: EdgeLabel;
  showSelf: boolean;
  focus?: string;
  /** One line per table pair, labelled "×N" when several links share it. */
  mergeParallel?: boolean;
}

/** Edge ids for merged parallel links. */
export const MERGED_PREFIX = 'merge:';

export function buildElements(i: ElementInput): ElementDefinition[] {
  const active = i.links.filter((l) => l.status !== 'rejected');
  const fkCols = fkColumnsByTable(active);
  // Link counts over the whole dataset (not just the visible part), so colours don't change as tables are added.
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const l of active) {
    if (l.from === l.to) continue;
    outDeg.set(l.from, (outDeg.get(l.from) ?? 0) + 1);
    inDeg.set(l.to, (inDeg.get(l.to) ?? 0) + 1);
  }
  const ghosts = i.ghosts ?? new Set<string>();
  const node = (id: string, ghost: boolean): ElementDefinition => {
    const t = i.byId.get(id)!;
    const lines = nodeLabel(t, i.pks.get(id), fkCols.get(id) ?? new Set(), ghost ? 'names' : i.detail);
    return {
      group: 'nodes',
      data: {
        id,
        label: lines.join('\n'),
        w: Math.max(...lines.map((l) => l.length)) * CHAR_W + 24,
        h: lines.length * LINE_H + 14,
        kind: tableKind(t, inDeg.get(id) ?? 0, outDeg.get(id) ?? 0),
        focus: 0,
        ghost: ghost ? 1 : 0,
        hub: i.graph.hubs.has(id) ? 1 : 0,
      },
    };
  };
  const shown = (id: string) => i.visible.has(id) || ghosts.has(id);
  const drawn = active
    .filter((l) => shown(l.from) && shown(l.to) && (i.showSelf || l.from !== l.to))
    // ghost-to-ghost links would just add noise
    .filter((l) => i.visible.has(l.from) || i.visible.has(l.to));
  const groups = new Map<string, Link[]>();
  for (const l of drawn) {
    const k = i.mergeParallel ? `${l.from}|${l.to}` : l.id;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const edges: ElementDefinition[] = [...groups.entries()].map(([k, ls]) => {
    const l = ls[0];
    const labels = [...new Set(ls.map((x) => edgeText(x, i.edgeLabel)).filter(Boolean))];
    const label = ls.length > 1 ? `×${ls.length}${labels.length ? ` ${labels.join(', ')}` : ''}` : (labels[0] ?? '');
    return {
      group: 'edges',
      data: {
        id: ls.length > 1 ? MERGED_PREFIX + k : l.id,
        source: l.from,
        target: l.to,
        label,
        status: ls.some((x) => x.status === 'pending') ? 'pending' : l.status,
        src: ls.every((x) => x.source === 'declared') ? 'declared' : 'inferred',
        ghost: ghosts.has(l.from) || ghosts.has(l.to) ? 1 : 0,
        linkIds: ls.map((x) => x.id),
        count: ls.length,
      },
    };
  });
  return [...[...i.visible].map((id) => node(id, false)), ...[...ghosts].map((id) => node(id, true)), ...edges];
}

// ---------- layout ----------
export interface LayoutOptions {
  layout: LayoutKind;
  spacing: number;
  focus?: string;
  /** For the routed layout: right-angled = ORTHOGONAL, curved = SPLINES, straight = POLYLINE. */
  edgeStyle?: EdgeStyle;
}

const ELK_ROUTING: Record<EdgeStyle, string> = { orthogonal: 'ORTHOGONAL', curved: 'SPLINES', straight: 'POLYLINE' };

interface ElkPoint {
  x: number;
  y: number;
}
interface ElkSection {
  startPoint: ElkPoint;
  endPoint: ElkPoint;
  bendPoints?: ElkPoint[];
}

/**
 * Draws ELK's routes in Cytoscape. Bend points become segment (or bezier control) points,
 * expressed as weight along / distance across the source→target line, which is what Cytoscape
 * expects; endpoints are pinned to where ELK attached the line to each box.
 */
function applyRoutes(cy: cytoscape.Core, edges: { id: string; sections?: ElkSection[] }[], curved: boolean) {
  cy.batch(() => {
    for (const e of edges) {
      const sec = e.sections?.[0];
      const edge = cy.getElementById(e.id);
      if (!sec || edge.empty() || !edge.isEdge()) continue;
      const s = edge.source().position();
      const t = edge.target().position();
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const len = Math.sqrt(len2);
      const ws: number[] = [];
      const ds: number[] = [];
      // Bend points on/inside the line's own two boxes add nothing and make Cytoscape drop the line.
      const inside = (n: cytoscape.NodeSingular, p: ElkPoint) => {
        const c = n.position();
        return Math.abs(p.x - c.x) <= n.data('w') / 2 + 1 && Math.abs(p.y - c.y) <= n.data('h') / 2 + 1;
      };
      const bends = (sec.bendPoints ?? []).filter((p) => !inside(edge.source(), p) && !inside(edge.target(), p));
      for (const p of bends) {
        const px = p.x - s.x;
        const py = p.y - s.y;
        ws.push((px * dx + py * dy) / len2);
        ds.push((-px * dy + py * dx) / len);
      }
      const ends = {
        'source-endpoint': `${(sec.startPoint.x - s.x).toFixed(1)}px ${(sec.startPoint.y - s.y).toFixed(1)}px`,
        'target-endpoint': `${(sec.endPoint.x - t.x).toFixed(1)}px ${(sec.endPoint.y - t.y).toFixed(1)}px`,
      };
      if (!ws.length) edge.style({ 'curve-style': 'straight', ...ends });
      else if (curved)
        edge.style({
          'curve-style': 'unbundled-bezier',
          'edge-distances': 'node-position',
          'control-point-weights': ws.join(' '),
          'control-point-distances': ds.join(' '),
          ...ends,
        });
      else
        edge.style({
          'curve-style': 'segments',
          'edge-distances': 'node-position',
          'segment-weights': ws.join(' '),
          'segment-distances': ds.join(' '),
          ...ends,
        });
    }
  });
}

/** Hop distance from `focus` over the drawn edges (undirected). */
function hopDistances(cy: cytoscape.Core, focus: string): Map<string, number> {
  const dist = new Map<string, number>([[focus, 0]]);
  let frontier = [focus];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      cy.getElementById(id)
        .neighborhood('node')
        .forEach((n) => {
          if (!dist.has(n.id())) {
            dist.set(n.id(), dist.get(id)! + 1);
            next.push(n.id());
          }
        });
    }
    frontier = next;
  }
  return dist;
}

export async function runLayout(cy: cytoscape.Core, opts: LayoutOptions, isCancelled: () => boolean = () => false): Promise<void> {
  const n = cy.nodes().length;
  const sp = opts.spacing || 1;
  const focus = opts.focus && cy.getElementById(opts.focus).nonempty() ? opts.focus : undefined;
  if (n > ELK_MAX) {
    cy.layout({
      name: 'concentric',
      concentric: (node) => node.degree(false),
      levelWidth: () => 4,
      minNodeSpacing: 8 * sp,
      animate: false,
    } as cytoscape.LayoutOptions).run();
  } else if (n > 0 && (opts.layout === 'radial' || opts.layout === 'force')) {
    // Radial: the focus in the middle, one ring per hop. Also the starting point for force.
    const dist = focus ? hopDistances(cy, focus) : new Map<string, number>();
    const maxD = Math.max(0, ...dist.values());
    cy.layout({
      name: 'concentric',
      concentric: (node: cytoscape.NodeSingular) => maxD + 1 - (dist.get(node.id()) ?? maxD + 1),
      levelWidth: () => 1,
      minNodeSpacing: 24 * sp,
      spacingFactor: sp,
      avoidOverlap: true,
      startAngle: (3 / 2) * Math.PI,
      animate: false,
    } as unknown as cytoscape.LayoutOptions).run();
    if (opts.layout === 'force') {
      const f = focus ? cy.getElementById(focus) : undefined;
      f?.lock();
      cy.layout({
        name: 'cose',
        animate: false,
        randomize: false,
        fit: false,
        idealEdgeLength: () => 110 * sp,
        nodeRepulsion: () => 900000 * sp,
        nodeOverlap: 40,
        gravity: 0.2,
        numIter: 1500,
        componentSpacing: 80 * sp,
        nodeDimensionsIncludeLabels: true,
      } as unknown as cytoscape.LayoutOptions).run();
      f?.unlock();
    }
  } else if (n > 0) {
    const routed = opts.layout === 'routed';
    const res = await elk().layout({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.edgeRouting': routed ? ELK_ROUTING[opts.edgeStyle ?? 'orthogonal'] : 'ORTHOGONAL',
        'elk.spacing.edgeNode': String(14 * sp),
        'elk.spacing.edgeEdge': String(8 * sp),
        'elk.layered.spacing.edgeEdgeBetweenLayers': String(8 * sp),
        'elk.direction': 'RIGHT',
        'elk.spacing.nodeNode': String(28 * sp),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(80 * sp),
        'elk.layered.spacing.edgeNodeBetweenLayers': String(20 * sp),
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
        'elk.separateConnectedComponents': 'true',
        'elk.spacing.componentComponent': String(60 * sp),
      },
      children: cy.nodes().map((nd) => ({ id: nd.id(), width: nd.data('w'), height: nd.data('h') })),
      edges: cy
        .edges()
        .toArray()
        .map((e) => e as cytoscape.EdgeSingular)
        .filter((e) => e.source().id() !== e.target().id())
        .map((e) => ({ id: e.id(), sources: [e.source().id()], targets: [e.target().id()] })),
    });
    if (isCancelled()) return;
    const pos = new Map((res.children ?? []).map((c) => [c.id, { x: (c.x ?? 0) + (c.width ?? 0) / 2, y: (c.y ?? 0) + (c.height ?? 0) / 2 }]));
    cy.batch(() =>
      cy.nodes().forEach((nd) => {
        const p = pos.get(nd.id());
        if (p) nd.position(p);
      }),
    );
    if (routed) applyRoutes(cy, (res.edges ?? []) as { id: string; sections?: ElkSection[] }[], opts.edgeStyle === 'curved');
  }
  cy.fit(undefined, 30);
}

// ---------- style ----------
export function token(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Cytoscape stylesheet from the page's CSS tokens (so it follows the light/dark theme). `forExport` drops focus highlighting. */
export function buildStyle(forExport = false, edgeStyle: EdgeStyle = 'curved', layout: LayoutKind = 'radial'): StylesheetJson {
  const t = token;
  const fg = t('--text', '#1d1d1f');
  const muted = t('--text-muted', '#6b6b6b');
  const bg = t('--surface', '#ffffff');
  const edge = t('--edge', '#8a8f98');
  const warn = t('--warn', '#c77700');
  const accent = t('--accent', '#2563eb');
  return [
    {
      selector: 'node',
      style: {
        shape: 'round-rectangle',
        width: 'data(w)',
        height: 'data(h)',
        'background-color': bg,
        'border-width': 1.5,
        'border-color': t('--node-other', '#9aa0a6'),
        label: 'data(label)',
        color: fg,
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        'font-size': 12,
        'text-wrap': 'wrap',
        'text-max-width': '2000px',
        'text-valign': 'center',
        'text-halign': 'center',
        'text-justification': 'left',
        'line-height': 1.25,
        'min-zoomed-font-size': 6,
      },
    },
    { selector: 'node[kind = "dim"]', style: { 'border-color': t('--node-dim', '#2f7fd8'), 'background-color': t('--node-dim-bg', '#eef5fd') } },
    { selector: 'node[kind = "fact"]', style: { 'border-color': t('--node-fact', '#c98a12'), 'background-color': t('--node-fact-bg', '#fdf6e8') } },
    { selector: 'node[kind = "view"]', style: { 'border-color': t('--node-view', '#8b5cf6'), 'border-style': 'dashed' } },
    {
      selector: 'node[focus = 1]',
      style: { 'border-width': forExport ? 1.5 : 3.5, 'border-color': forExport ? t('--node-other', '#9aa0a6') : accent },
    },
    { selector: 'node[focus = 1][kind = "dim"]', style: forExport ? { 'border-color': t('--node-dim', '#2f7fd8') } : {} },
    { selector: 'node[focus = 1][kind = "fact"]', style: forExport ? { 'border-color': t('--node-fact', '#c98a12') } : {} },
    // Ghost nodes: potential relations, not yet in the diagram. Click to add.
    {
      selector: 'node[ghost = 1]',
      style: { opacity: 0.45, 'border-style': 'dashed', 'background-color': t('--surface-2', '#f1f1ee'), 'border-color': muted },
    },
    { selector: 'node:selected', style: { 'overlay-color': accent, 'overlay-opacity': 0.12, 'overlay-padding': 4 } },
    {
      selector: 'edge',
      style: {
        width: 1.4,
        'line-color': edge,
        'target-arrow-color': edge,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.9,
        'curve-style': 'bezier',
        label: 'data(label)',
        'font-size': 10,
        color: muted,
        'text-background-color': bg,
        'text-background-opacity': 0.85,
        'text-background-padding': '2px',
        'text-rotation': 'autorotate',
        'min-zoomed-font-size': 8,
      },
    },
    // Line shapes. In the routed layout ELK's routes are applied per edge (see applyRoutes) and win over these.
    edgeStyle === 'orthogonal'
      ? {
          selector: 'edge',
          style: {
            'curve-style': 'taxi',
            'taxi-direction': isLayered(layout) ? 'horizontal' : 'auto',
            'taxi-turn': '50%',
            'taxi-turn-min-distance': 12,
          } as cytoscape.Css.Edge,
        }
      : edgeStyle === 'straight'
        ? { selector: 'edge', style: { 'curve-style': 'straight' } }
        : // "Curved": a gentle arc on every line (Cytoscape's plain bezier is straight unless lines share a pair).
          // Measured between the box borders ('intersection'), so the bend never lands inside a nearby box.
          {
            selector: 'edge',
            style: {
              'curve-style': 'unbundled-bezier',
              'control-point-distances': 24,
              'control-point-weights': 0.5,
              'edge-distances': 'intersection',
            } as cytoscape.Css.Edge,
          },
    { selector: 'edge[count > 1]', style: { width: 2.2 } },
    { selector: 'edge[src != "declared"]', style: { 'line-style': 'dashed' } },
    { selector: 'edge[status = "pending"]', style: { 'line-style': 'dotted', 'line-color': warn, 'target-arrow-color': warn, width: 1.8 } },
    { selector: 'edge[ghost = 1]', style: { opacity: 0.35, 'line-style': 'dashed' } },
    { selector: 'edge:selected', style: { 'line-color': accent, 'target-arrow-color': accent, width: 3 } },
    // Self-references (parent_account_key -> account_key): a small arc above the table.
    // Loop control points are measured from the node centre, so the distance has to clear
    // half the node's height or the loop ends up inside the box.
    {
      selector: 'edge:loop',
      style: {
        'curve-style': 'bezier',
        'loop-direction': '0deg',
        'loop-sweep': '50deg',
        'control-point-step-size': ((e: cytoscape.EdgeSingular) => (e.source().data('h') as number) / 2 + 40) as unknown as number,
        'text-rotation': 'none',
        'text-margin-y': -6,
      },
    },
  ];
}
