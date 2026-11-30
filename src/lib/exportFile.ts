// The JSON file written by step 4 (Export) and read back by step 1 (Data).
import type { Link, LinkStatus } from './model.ts';
import type { Edits } from './storage.ts';
import { normalizeView, type ViewState } from './view.ts';

export interface ErdExportFile {
  format: 'erd-explorer';
  version: 1;
  exportedAt: string;
  label: string;
  /** The original pasted metadata (TSV/CSV), re-analyzed on import. */
  input: string;
  view: ViewState;
  edits: Edits;
  decisions: Record<string, { status: LinkStatus; to?: string }>;
}

export function buildExportFile(a: { label: string; text: string; links: Link[] }, view: ViewState, edits: Edits): ErdExportFile {
  return {
    format: 'erd-explorer',
    version: 1,
    exportedAt: new Date().toISOString(),
    label: a.label,
    input: a.text,
    view,
    edits,
    decisions: Object.fromEntries(a.links.filter((l) => l.source !== 'declared').map((l) => [l.id, { status: l.status ?? 'pending', to: l.to }])),
  };
}

/** Returns the parsed export when `text` is one, otherwise null (so it's treated as metadata). */
export function readExportFile(text: string): ErdExportFile | null {
  const t = text.trimStart();
  if (!t.startsWith('{')) return null;
  try {
    const f = JSON.parse(t) as Partial<ErdExportFile>;
    if (f.format !== 'erd-explorer' || typeof f.input !== 'string' || !f.view) return null;
    return {
      ...(f as ErdExportFile),
      view: normalizeView(f.view),
      edits: { pkOverrides: {}, manualLinks: [], reviewed: [], ...(f.edits ?? {}) },
      decisions: f.decisions ?? {},
    };
  } catch {
    return null;
  }
}
