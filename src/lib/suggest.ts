// Ranked target-table suggestions for linking a column manually.
import type { PkGuess, Table } from './model.ts';
import { entityOf, flat, keyParts, tokenize } from './names.ts';

/** Suggestions at or above this score are preselected; weaker ones are only listed. */
export const PRESELECT_SCORE = 40;

export interface TargetSuggestion {
  table: Table;
  column: string;
  score: number;
  why: string;
}

export function suggestTargets(column: string, fromId: string, tables: Table[], pks: Map<string, PkGuess | null>, limit = 8): TargetSuggestion[] {
  const f = flat(column);
  const stem = keyParts(column)?.stem ?? f;
  const colTokens = new Set(tokenize(column).filter((t) => t.length > 2 && !['id', 'key', 'code'].includes(t)));
  const out: TargetSuggestion[] = [];
  for (const t of tables) {
    if (t.id === fromId) continue;
    const pk = pks.get(t.id);
    const pkCol = pk && pk.columns.length === 1 ? pk.columns[0] : undefined;
    const same = t.columns.find((c) => flat(c.name) === f);
    const ent = entityOf(t.name).entity;
    let score = 0;
    let why = '';
    if (pkCol && flat(pkCol) === f) {
      score = 100;
      why = 'same name as its PK';
    } else if (ent === stem) {
      score = 90;
      why = 'column names this table';
    } else if (ent.length >= 3 && stem.endsWith(ent)) {
      score = 70 + ent.length;
      why = `role of ${t.name}`;
    } else if (stem.length >= 3 && ent.endsWith(stem)) {
      score = 60;
      why = 'table name ends with the column stem';
    } else if (same && pk?.columns.some((c) => flat(c) === f)) {
      score = 50;
      why = 'column is part of its PK';
    } else {
      const overlap = tokenize(t.name).filter((x) => colTokens.has(x)).length;
      if (colTokens.has(ent)) {
        score = 40;
        why = 'column mentions this table';
      } // product_assembly_id -> product
      else if (overlap) {
        score = 10 * overlap;
        why = 'shares words with the column';
      }
    }
    if (score) out.push({ table: t, column: same && !pkCol ? same.name : (pkCol ?? same?.name ?? t.columns[0]?.name ?? ''), score, why });
  }
  return out.sort((a, b) => b.score - a.score || a.table.name.localeCompare(b.table.name)).slice(0, limit);
}
