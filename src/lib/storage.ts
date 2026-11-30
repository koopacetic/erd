// Opt-in persistence. Nothing is written unless the user has consented.
//  - IndexedDB (database "erd-explorer"): the pasted metadata + link decisions
//  - localStorage: only the consent flag
import { createStore, del, get, set } from 'idb-keyval';
import type { Link, LinkStatus } from './model.ts';

/** User edits that survive re-analysis and reloads. */
export interface Edits {
  /** table id -> chosen PK columns ([] = no PK) */
  pkOverrides: Record<string, string[]>;
  /** links added by hand or from the inference check */
  manualLinks: Link[];
  /** "table:<id>" or "col:<id>|<flatcol>" items the user marked as fine */
  reviewed: string[];
  /** Infer everything as if the input declared no PK/FK constraints. */
  ignoreDeclared?: boolean;
}

export const emptyEdits = (): Edits => ({ pkOverrides: {}, manualLinks: [], reviewed: [] });

const CONSENT_KEY = 'erd-explorer:consent';
const store = createStore('erd-explorer', 'saved');

export interface SavedSession {
  version: 1;
  savedAt: string;
  label: string;
  text: string;
  /** link id -> status / chosen target, for decisions that differ from the defaults */
  decisions: Record<string, { status: LinkStatus; to?: string }>;
  edits?: Edits;
}

export function hasConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'yes';
  } catch {
    return false;
  }
}

export function setConsent(on: boolean) {
  try {
    if (on) localStorage.setItem(CONSENT_KEY, 'yes');
    else localStorage.removeItem(CONSENT_KEY);
  } catch {
    /* storage blocked: consent simply isn't remembered */
  }
}

export async function loadSession(): Promise<SavedSession | undefined> {
  try {
    return await get<SavedSession>('session', store);
  } catch {
    return undefined;
  }
}

export async function saveSession(s: SavedSession): Promise<boolean> {
  if (!hasConsent()) return false;
  try {
    await set('session', s, store);
    return true;
  } catch {
    return false;
  }
}

export async function clearSaved(): Promise<void> {
  setConsent(false);
  try {
    await del('session', store);
  } catch {
    /* nothing to clear */
  }
}
