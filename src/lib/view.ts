// View state (what the diagram shows) + its tab-local persistence.
// Kept free of Cytoscape/ELK so the main bundle stays small.

import { buildGraph, defaultFocus, defaultNeighborhood } from './graph.ts';
import type { Link, Table } from './model.ts';

export type Detail = 'names' | 'keys' | 'columns' | 'types';
export type EdgeLabel = 'none' | 'column' | 'pkfk' | 'role';
/** radial: focus in the middle, rings by hop distance · layered: left-to-right hierarchy (ELK) ·
 *  routed: layered + ELK's own edge routing (lines go around tables) · force: organic (cose) */
export type LayoutKind = 'radial' | 'layered' | 'routed' | 'force';
/** Layouts computed by ELK's layered algorithm (left-to-right hierarchy). */
export const isLayered = (l: LayoutKind) => l === 'layered' || l === 'routed';
export type EdgeStyle = 'curved' | 'orthogonal' | 'straight';

/** Everything that defines what the diagram shows. Kept across page switches. */
export interface ViewState {
  focus: string;
  depth: number;
  included: string[];
  detail: Detail;
  edgeLabel: EdgeLabel;
  showAll: boolean;
  showSelf: boolean;
  /** Tables whose not-yet-added relations are shown as ghost nodes. */
  ghosts: string[];
  layout: LayoutKind;
  /** Spacing multiplier: 0.75 compact · 1 normal · 1.5 roomy */
  spacing: number;
  edgeStyle: EdgeStyle;
  /** Draw several links between the same two tables as one line ("×3"). */
  mergeParallel: boolean;
}

// First-load defaults: key columns, join-column labels, radial, normal spacing, curved lines, no self-joins.
const VIEW_DEFAULTS = {
  layout: 'radial',
  spacing: 1,
  edgeStyle: 'curved',
  mergeParallel: true,
  ghosts: [],
  showSelf: false,
  showAll: false,
} as const;

/** Fills in fields added after a view was saved/exported. */
export function normalizeView(v: Partial<ViewState> & Pick<ViewState, 'focus' | 'included'>): ViewState {
  return { depth: 1, detail: 'keys', edgeLabel: 'column', ...VIEW_DEFAULTS, ...v } as ViewState;
}

export function defaultView(tables: Table[], links: Link[]): ViewState {
  const active = links.filter((l) => l.status !== 'rejected');
  const g = buildGraph(
    tables.map((t) => t.id),
    active,
  );
  const focus = defaultFocus(g, active) ?? tables[0]?.id ?? '';
  const { nodes, depth } = focus ? defaultNeighborhood(g, focus) : { nodes: new Set<string>(), depth: 1 };
  return normalizeView({ focus, depth, included: [...nodes] });
}

// ---------- view persistence (sessionStorage: this tab only, cleared when it closes) ----------
const VIEW_KEY = 'erd-explorer:view';

export const viewSignature = (label: string, text: string, tableCount: number) => `${label}|${text.length}|${tableCount}`;

export function loadView(sig: string): ViewState | null {
  try {
    const raw = sessionStorage.getItem(VIEW_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { sig: string; view: ViewState };
    return v.sig === sig ? normalizeView(v.view) : null;
  } catch {
    return null;
  }
}

export function saveView(sig: string, view: ViewState) {
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ sig, view }));
  } catch {
    /* storage blocked: the view just won't survive a reload */
  }
}
