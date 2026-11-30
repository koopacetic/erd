// Edit one table's primary key and links: pick PK columns from a checklist,
// accept/reject its links, and add a missing FK by choosing column -> table -> column.
import { useMemo, useState } from 'react';
import type { Actions } from '../App.tsx';
import { type Link, linkId, type PkGuess, type Table } from '../lib/model.ts';
import { flat, keyParts } from '../lib/names.ts';
import { PRESELECT_SCORE, suggestTargets } from '../lib/suggest.ts';

interface Props {
  table: Table;
  tables: Table[];
  byId: Map<string, Table>;
  pks: Map<string, PkGuess | null>;
  links: Link[];
  actions: Actions;
  overridden: boolean;
  /** Pre-select this column in the "add a link" form. */
  focusColumn?: string;
}

export function TableEditor({ table, tables, byId, pks, links, actions, overridden, focusColumn }: Props) {
  const pk = pks.get(table.id);
  const pkSet = new Set((pk?.columns ?? []).map(flat));
  const [sel, setSel] = useState<string[]>(pk?.columns ?? []);
  const [filter, setFilter] = useState('');
  const out = links.filter((l) => l.from === table.id);
  const incoming = links.filter((l) => l.to === table.id && l.from !== table.id && l.status !== 'rejected');
  const fkCols = new Set(out.filter((l) => l.status !== 'rejected').flatMap((l) => l.fromColumns.map(flat)));
  const changed = sel.length !== (pk?.columns.length ?? 0) || sel.some((c) => !pkSet.has(flat(c)));
  const name = (id: string) => byId.get(id)?.name ?? id;

  const cols = table.columns.filter((c) => !filter || c.name.toLowerCase().includes(filter.toLowerCase()));
  // Keep the selection in column order, so composite keys read naturally.
  const toggle = (c: string) =>
    setSel((s) => {
      const next = s.includes(c) ? s.filter((x) => x !== c) : [...s, c];
      return table.columns.map((x) => x.name).filter((x) => next.includes(x));
    });

  return (
    <div className="editor">
      <div className="editor-col">
        <h4>
          Primary key{' '}
          {pk && (
            <span className="muted small">
              · {pk.source === 'user' ? 'set by you' : pk.source} · conf {pk.confidence.toFixed(2)}
            </span>
          )}
        </h4>
        {table.columns.length > 12 && (
          <input
            type="search"
            className="search"
            placeholder={`Filter ${table.columns.length} columns…`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <ul className="col-list">
          {cols.map((c) => (
            <li key={c.name}>
              <label>
                <input type="checkbox" checked={sel.includes(c.name)} onChange={() => toggle(c.name)} />
                <code>{c.name}</code>
                <span className="muted small">
                  {c.dataType.toLowerCase()}
                  {c.nullable ? '' : ' · not null'}
                </span>
                {fkCols.has(flat(c.name)) && <span className="tag">FK</span>}
              </label>
            </li>
          ))}
        </ul>
        <div className="row wrap">
          <button type="button" className="primary" disabled={!changed || !sel.length} onClick={() => actions.setPk(table.id, sel)}>
            Use {sel.length ? sel.join(' + ') : '…'} as PK
          </button>
          <button type="button" disabled={!pk} onClick={() => actions.setPk(table.id, null)}>
            No PK
          </button>
          {overridden && (
            <button type="button" onClick={() => actions.resetPk(table.id)}>
              Reset to {table.declaredPk.length ? 'declared' : 'inferred'}
            </button>
          )}
        </div>
        {pk && pk.reasons.length > 0 && <p className="muted small">Why: {pk.reasons.join('; ')}</p>}
      </div>

      <div className="editor-col">
        <h4>Links from this table ({out.length})</h4>
        {out.length ? (
          <ul className="link-list">
            {out.map((l) => (
              <li key={l.id} className={l.status === 'rejected' ? 'rejected' : ''}>
                <code>{l.fromColumns.join(', ')}</code> →{' '}
                <code>
                  {name(l.to)}.{l.toColumns.join(', ')}
                </code>
                <span className="muted small">
                  {' '}
                  {l.source}
                  {l.source !== 'declared' ? ` · ${l.status}` : ''}
                </span>
                {l.source !== 'declared' && (
                  <span className="nowrap">
                    <button
                      type="button"
                      className={l.status === 'accepted' ? 'seg on' : 'seg'}
                      onClick={() => actions.updateLinks([l.id], { status: 'accepted' })}
                      title="Accept"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      className={l.status === 'rejected' ? 'seg on' : 'seg'}
                      onClick={() => actions.updateLinks([l.id], { status: 'rejected' })}
                      title="Reject"
                    >
                      ✕
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">None.</p>
        )}
        <h4>Referenced by ({incoming.length})</h4>
        <p className="muted small">
          {incoming.length
            ? incoming
                .slice(0, 12)
                .map((l) => name(l.from))
                .join(', ') + (incoming.length > 12 ? ` … +${incoming.length - 12}` : '')
            : 'None.'}
        </p>
        <h4>Add a missing link</h4>
        <AddLink table={table} tables={tables} pks={pks} fkCols={fkCols} onAdd={(l) => actions.addLinks([l])} initialColumn={focusColumn} />
      </div>
    </div>
  );
}

export function AddLink({
  table,
  tables,
  pks,
  fkCols,
  onAdd,
  initialColumn,
  compact = false,
}: {
  table: Table;
  tables: Table[];
  pks: Map<string, PkGuess | null>;
  fkCols: Set<string>;
  onAdd: (l: Link) => void;
  initialColumn?: string;
  compact?: boolean;
}) {
  // Key-like columns without a link first, then the rest.
  const ordered = useMemo(() => {
    const score = (n: string) => (fkCols.has(flat(n)) ? 2 : keyParts(n) ? 0 : 1);
    return [...table.columns].sort((a, b) => score(a.name) - score(b.name) || a.ordinal - b.ordinal);
  }, [table, fkCols]);
  const [column, setColumn] = useState(initialColumn ?? ordered[0]?.name ?? '');
  const suggestions = useMemo(() => suggestTargets(column, table.id, tables, pks), [column, table.id, tables, pks]);
  const [target, setTarget] = useState('');
  const effectiveTarget = target || (suggestions[0]?.score >= PRESELECT_SCORE ? suggestions[0].table.id : '');
  const targetTable = tables.find((t) => t.id === effectiveTarget);
  const defaultTargetCol =
    suggestions.find((s) => s.table.id === effectiveTarget)?.column ??
    (pks.get(effectiveTarget)?.columns.length === 1 ? pks.get(effectiveTarget)!.columns[0] : (targetTable?.columns[0]?.name ?? ''));
  const [targetCol, setTargetCol] = useState('');
  const effectiveCol = targetCol && targetTable?.columns.some((c) => c.name === targetCol) ? targetCol : defaultTargetCol;
  const sorted = useMemo(() => [...tables].filter((t) => t.id !== table.id).sort((a, b) => a.name.localeCompare(b.name)), [tables, table.id]);

  const add = () => {
    if (!column || !effectiveTarget || !effectiveCol) return;
    onAdd({
      id: linkId(table.id, [column], effectiveTarget, [effectiveCol]),
      from: table.id,
      fromColumns: [column],
      to: effectiveTarget,
      toColumns: [effectiveCol],
      source: 'user',
      confidence: 1,
      reasons: ['added by you'],
      status: 'accepted',
    });
  };

  return (
    <div className={compact ? 'add-link compact' : 'add-link'}>
      {!compact && (
        <select
          value={column}
          onChange={(e) => {
            setColumn(e.target.value);
            setTarget('');
            setTargetCol('');
          }}
          aria-label="Column"
        >
          {ordered.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
              {fkCols.has(flat(c.name)) ? ' (has link)' : ''}
            </option>
          ))}
        </select>
      )}
      <span>→</span>
      <select
        value={effectiveTarget}
        onChange={(e) => {
          setTarget(e.target.value);
          setTargetCol('');
        }}
        aria-label="Target table"
      >
        {!effectiveTarget && <option value="">Choose a table…</option>}
        {suggestions.length > 0 && (
          <optgroup label="Suggested">
            {suggestions.map((s) => (
              <option key={s.table.id} value={s.table.id}>
                {s.table.name} ({s.why})
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="All tables">
          {sorted.map((t) => (
            <option key={t.id} value={t.id}>
              {t.schema}.{t.name}
            </option>
          ))}
        </optgroup>
      </select>
      <span>.</span>
      <select value={effectiveCol} onChange={(e) => setTargetCol(e.target.value)} aria-label="Target column" disabled={!targetTable}>
        {targetTable?.columns.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
      <button type="button" className="primary" disabled={!effectiveTarget || !effectiveCol} onClick={add}>
        Add link
      </button>
    </div>
  );
}
