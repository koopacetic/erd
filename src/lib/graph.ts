// Graph helpers: adjacency, centrality, default focus and k-hop neighborhoods.
import type { Link } from './model.ts';

export interface Graph {
  nodes: string[];
  /** Undirected neighbors. */
  adj: Map<string, Set<string>>;
  /** Number of links pointing at a table (how often it is referenced). */
  inDegree: Map<string, number>;
  degree: Map<string, number>;
  hubs: Set<string>;
}

export function buildGraph(nodes: string[], links: Link[]): Graph {
  const adj = new Map(nodes.map((n) => [n, new Set<string>()]));
  const inDegree = new Map(nodes.map((n) => [n, 0]));
  for (const l of links) {
    if (l.status === 'rejected' || l.from === l.to || !adj.has(l.from) || !adj.has(l.to)) continue;
    adj.get(l.from)!.add(l.to);
    adj.get(l.to)!.add(l.from);
    inDegree.set(l.to, inDegree.get(l.to)! + 1);
  }
  const degree = new Map(nodes.map((n) => [n, adj.get(n)!.size]));
  // Hubs: referenced far more than typical (dim_date, dim_user). Expansion doesn't pass through them.
  const d = [...degree.values()].filter((x) => x > 0);
  const mean = d.reduce((a, b) => a + b, 0) / (d.length || 1);
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (d.length || 1));
  const threshold = Math.max(8, mean + 2 * sd);
  const hubs = new Set(nodes.filter((n) => degree.get(n)! >= threshold));
  return { nodes, adj, inDegree, degree, hubs };
}

/** Tables ranked by how central they are: references in, then total degree. */
export function rankByCentrality(g: Graph): string[] {
  return [...g.nodes].sort((a, b) => g.inDegree.get(b)! - g.inDegree.get(a)! || g.degree.get(b)! - g.degree.get(a)! || a.localeCompare(b));
}

/**
 * A "moderately central" starting table: well connected, but not a hub whose
 * neighborhood is the whole schema. Prefers tables with both incoming and outgoing links.
 */
export function defaultFocus(g: Graph, links: Link[]): string | undefined {
  const outDeg = new Map<string, number>();
  for (const l of links) if (l.status !== 'rejected') outDeg.set(l.from, (outDeg.get(l.from) ?? 0) + 1);
  const candidates = g.nodes.filter((n) => !g.hubs.has(n) && g.degree.get(n)! > 0);
  const score = (n: string) => g.degree.get(n)! + (g.inDegree.get(n)! > 0 && (outDeg.get(n) ?? 0) > 0 ? 3 : 0);
  return candidates.sort((a, b) => score(b) - score(a) || a.localeCompare(b))[0] ?? g.nodes[0];
}

/** Tables within `depth` hops of `focus`. Hubs are included but not expanded through. */
export function neighborhood(g: Graph, focus: string, depth: number, cap = Infinity): Set<string> {
  const seen = new Set([focus]);
  let frontier = [focus];
  for (let d = 0; d < depth && frontier.length; d++) {
    const next: string[] = [];
    for (const n of frontier) {
      if (n !== focus && g.hubs.has(n)) continue;
      for (const m of g.adj.get(n) ?? []) {
        if (seen.has(m)) continue;
        if (seen.size >= cap) return seen;
        seen.add(m);
        next.push(m);
      }
    }
    frontier = next;
  }
  return seen;
}

/** Default view: depth 2 if it stays readable, otherwise depth 1. */
export function defaultNeighborhood(g: Graph, focus: string, maxNodes = 30): { nodes: Set<string>; depth: number } {
  const two = neighborhood(g, focus, 2);
  if (two.size <= maxNodes) return { nodes: two, depth: 2 };
  return { nodes: neighborhood(g, focus, 1), depth: 1 };
}
