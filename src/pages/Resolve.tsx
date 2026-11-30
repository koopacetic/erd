import { useMemo, useState } from 'react';
import type { Actions, Analysis } from '../App.tsx';
import { InferenceCheck } from '../components/InferenceCheck.tsx';
import { Modal } from '../components/Modal.tsx';
import { AddLink, TableEditor } from '../components/TableEditor.tsx';
import { AUTO_ACCEPT, isAmbiguous, type Link, type Table } from '../lib/model.ts';
import { flat } from '../lib/names.ts';
import {
  ACTIONABLE,
  computeStats,
  isView,
  linkCategory,
  orphanTables,
  pkCategory,
  type StatFilter,
  tablesWithPkNoFks,
  unlinkedKeyColumns,
} from '../lib/stats.ts';
import type { Edits } from '../lib/storage.ts';

const PAGE = 50;

interface Props {
  analysis: Analysis;
  edits: Edits;
  actions: Actions;
  onExplore: () => void;
}

export function ResolvePage({ analysis, edits, actions, onExplore }: Props) {
  const { dataset, pks, links } = analysis;
  const reviewed = useMemo(() => new Set(edits.reviewed), [edits.reviewed]);
  const stats = useMemo(() => computeStats(dataset, pks, links, reviewed), [dataset, pks, links, reviewed]);
  const byId = useMemo(() => new Map(dataset.tables.map((t) => [t.id, t])), [dataset]);
  const [open, setOpen] = useState<StatFilter | null>(null);

  const pending = links.filter((l) => l.status === 'pending');
  const pendingHigh = pending.filter((l) => l.confidence >= AUTO_ACCEPT && !isAmbiguous(l));
  const toDo = [...ACTIONABLE].reduce((n, f) => n + countFor(f, stats), 0);

  return (
    <div className="page resolve">
      <section className="card summary">
        <div className="row spread wrap">
          <h2>
            {stats.tables.toLocaleString()} tables ingested
            <span className="muted">
              {' '}
              ({stats.columns.toLocaleString()} columns · {stats.catalogs} catalog{stats.catalogs === 1 ? '' : 's'} · {stats.schemas} schema
              {stats.schemas === 1 ? '' : 's'} · {stats.views} views)
            </span>
          </h2>
          <div className="row wrap">
            <button
              type="button"
              disabled={!pendingHigh.length}
              onClick={() =>
                actions.updateLinks(
                  pendingHigh.map((l) => l.id),
                  { status: 'accepted' },
                )
              }
            >
              Accept all pending ≥ {AUTO_ACCEPT} ({pendingHigh.length})
            </button>
            <button type="button" className="primary" onClick={onExplore}>
              Explore →
            </button>
          </div>
        </div>
        <p className="muted small">
          {analysis.label} · {analysis.rowCount.toLocaleString()} rows ({analysis.format.toUpperCase()}) · analyzed in {analysis.ms.toFixed(0)} ms
          {edits.ignoreDeclared ? ' · declared constraints ignored (inference only)' : ''}
          {toDo > 0 ? ` · ${toDo.toLocaleString()} items to review. Click a number to see them.` : ' · nothing left to review'}
        </p>
        <div className="stat-grid">
          <div>
            <h3>Primary keys</h3>
            <Stat n={stats.pk.declared} f="pk-declared" label="declared or set by you" onOpen={setOpen} />
            <Stat n={stats.pk.inferredHigh} f="pk-high" label="inferred, high confidence" onOpen={setOpen} />
            <Stat n={stats.pk.inferredReview} f="pk-review" label="inferred, needs review" onOpen={setOpen} />
            <Stat n={stats.pk.none} f="pk-none" label="no detectable PK" onOpen={setOpen} />
            <Stat n={stats.pk.noFks} f="pk-nofk" label="have a PK but no FKs (missing links?)" onOpen={setOpen} />
            <Stat n={stats.pk.viewsSkipped} label="views skipped" onOpen={setOpen} />
          </div>
          <div>
            <h3>Relationships</h3>
            <Stat n={stats.fk.declared} f="fk-declared" label="declared FKs" onOpen={setOpen} />
            <Stat n={stats.fk.inferredHigh} f="fk-high" label="inferred / accepted" onOpen={setOpen} />
            <Stat n={stats.fk.inferredReview} f="fk-review" label="inferred, needs review" onOpen={setOpen} />
            <Stat n={stats.fk.ambiguous} f="fk-ambiguous" label="ambiguous targets" onOpen={setOpen} />
            <Stat n={stats.fk.manual} f="fk-manual" label="added by you" onOpen={setOpen} />
            <Stat n={stats.fk.rejected} f="fk-rejected" label="rejected" onOpen={setOpen} />
            <Stat n={stats.unlinkedColumns} f="col-unlinked" label="key-like columns with no link" onOpen={setOpen} />
            <Stat n={stats.orphans} f="orphans" label="orphan tables (no links)" onOpen={setOpen} />
          </div>
        </div>
        {dataset.warnings.length > 0 && (
          <details className="warnings">
            <summary>
              {dataset.warnings.length} warning{dataset.warnings.length === 1 ? '' : 's'}
            </summary>
            <ul>
              {dataset.warnings.slice(0, 50).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {analysis.check && <InferenceCheck check={analysis.check} tables={byId} links={links} addLinks={actions.addLinks} />}

      {open && (
        <CategoryModal
          filter={open}
          onClose={() => setOpen(null)}
          analysis={analysis}
          edits={edits}
          reviewed={reviewed}
          byId={byId}
          actions={actions}
        />
      )}
    </div>
  );
}

function Stat({ n, f, label, onOpen }: { n: number; f?: StatFilter; label: string; onOpen: (f: StatFilter) => void }) {
  const action = f && ACTIONABLE.has(f) && n > 0;
  return (
    <button type="button" className={`stat ${action ? 'needs-action' : ''}`} disabled={!f || !n} onClick={() => f && onOpen(f)}>
      <span className="stat-n">{n.toLocaleString()}</span>
      <span className="stat-label">{label}</span>
      {action && <span className="badge">review</span>}
      {f && n > 0 && (
        <span className="chev" aria-hidden="true">
          ›
        </span>
      )}
    </button>
  );
}

function countFor(f: StatFilter, s: ReturnType<typeof computeStats>): number {
  return (
    (
      {
        'pk-review': s.pk.inferredReview,
        'pk-none': s.pk.none,
        'pk-nofk': s.pk.noFks,
        'fk-review': s.fk.inferredReview,
        'fk-ambiguous': s.fk.ambiguous,
        'col-unlinked': s.unlinkedColumns,
        orphans: s.orphans,
      } as Partial<Record<StatFilter, number>>
    )[f] ?? 0
  );
}

function CategoryModal({
  filter,
  onClose,
  analysis,
  edits,
  reviewed,
  byId,
  actions,
}: {
  filter: StatFilter;
  onClose: () => void;
  analysis: Analysis;
  edits: Edits;
  reviewed: Set<string>;
  byId: Map<string, Table>;
  actions: Actions;
}) {
  const { dataset, pks, links } = analysis;
  const [limit, setLimit] = useState(PAGE);
  const short = (id: string) => byId.get(id)?.name ?? id;
  const meta = TITLES[filter];

  let body: React.ReactNode = null;
  let total = 0;
  let headerActions: React.ReactNode = null;

  if (filter.startsWith('fk-')) {
    const rows = links.filter((l) => linkCategory(l) === filter);
    total = rows.length;
    if (rows.length && filter !== 'fk-declared') {
      headerActions = (
        <>
          {filter !== 'fk-rejected' && (
            <button
              type="button"
              onClick={() =>
                actions.updateLinks(
                  rows.map((l) => l.id),
                  { status: 'accepted' },
                )
              }
            >
              Accept all {rows.length}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              actions.updateLinks(
                rows.map((l) => l.id),
                { status: filter === 'fk-rejected' ? 'pending' : 'rejected' },
              )
            }
          >
            {filter === 'fk-rejected' ? 'Restore' : 'Reject'} all {rows.length}
          </button>
        </>
      );
    }
    body = (
      <table className="grid">
        <thead>
          <tr>
            <th>From</th>
            <th>To</th>
            <th>Conf.</th>
            <th>Why</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((l) => (
            <LinkRow key={l.id} l={l} short={short} actions={actions} />
          ))}
        </tbody>
      </table>
    );
  } else if (filter === 'col-unlinked') {
    const rows = unlinkedKeyColumns(dataset, pks, links, reviewed);
    total = rows.length;
    body = (
      <table className="grid">
        <thead>
          <tr>
            <th>Column</th>
            <th>Link it to</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map(({ table, column }) => (
            <tr key={`${table.id}|${column.name}`}>
              <td>
                <code>
                  {table.name}.{column.name}
                </code>
                <div className="muted small">{column.dataType.toLowerCase()}</div>
              </td>
              <td>
                <AddLink
                  compact
                  table={table}
                  tables={dataset.tables}
                  pks={pks}
                  fkCols={new Set()}
                  initialColumn={column.name}
                  onAdd={(l) => actions.addLinks([l])}
                />
              </td>
              <td className="nowrap">
                <button type="button" className="mini" onClick={() => actions.toggleReviewed(`col:${table.id}|${flat(column.name)}`)}>
                  Not a key
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else {
    const tables: Table[] =
      filter === 'pk-nofk'
        ? tablesWithPkNoFks(dataset, pks, links, reviewed)
        : filter === 'orphans'
          ? orphanTables(dataset, links, reviewed)
          : dataset.tables.filter((t) => !isView(t.type) && pkCategory(pks.get(t.id)) === filter);
    total = tables.length;
    body = (
      <div className="table-rows">
        {tables.slice(0, limit).map((t, i) => (
          <TableRow
            key={t.id}
            t={t}
            startOpen={ACTIONABLE.has(filter) && i === 0}
            filter={filter}
            analysis={analysis}
            edits={edits}
            byId={byId}
            actions={actions}
          />
        ))}
      </div>
    );
  }

  return (
    <Modal
      title={
        <>
          {meta.title} <span className="muted">({total.toLocaleString()})</span>
        </>
      }
      onClose={onClose}
      actions={headerActions}
    >
      <p className="muted">{meta.help}</p>
      {total ? body : <p className="muted">Nothing left here. ✓</p>}
      {total > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)}>
          Show more ({(total - limit).toLocaleString()} remaining)
        </button>
      )}
    </Modal>
  );
}

function TableRow({
  t,
  startOpen,
  filter,
  analysis,
  edits,
  byId,
  actions,
}: {
  t: Table;
  startOpen: boolean;
  filter: StatFilter;
  analysis: Analysis;
  edits: Edits;
  byId: Map<string, Table>;
  actions: Actions;
}) {
  const [expanded, setExpanded] = useState(startOpen);
  const pk = analysis.pks.get(t.id);
  const canMarkFine = filter === 'pk-nofk' || filter === 'orphans';
  const out = analysis.links.filter((l) => l.from === t.id && l.status !== 'rejected');
  const inCount = analysis.links.filter((l) => l.to === t.id && l.from !== t.id && l.status !== 'rejected').length;
  const name = (id: string) => byId.get(id)?.name ?? id;
  const confirmable = filter === 'pk-review' && pk;
  return (
    <div className={expanded ? 'table-row open' : 'table-row'}>
      <div className="row spread wrap">
        <button type="button" className="link table-row-head" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          <span className="chev" aria-hidden="true">
            {expanded ? '▾' : '▸'}
          </span>{' '}
          <code>
            {t.schema}.{t.name}
          </code>
          <span className="muted small">
            {' '}
            · PK {pk ? <code>{pk.columns.join(', ')}</code> : 'none'}
            {pk ? ` (${pk.source}, ${pk.confidence.toFixed(2)})` : ''} · {t.columns.length} columns
          </span>
        </button>
        <div className="row wrap">
          {confirmable && (
            <button type="button" className="mini" onClick={() => actions.setPk(t.id, pk.columns)}>
              Confirm PK
            </button>
          )}
          {canMarkFine && (
            <button type="button" className="mini" onClick={() => actions.toggleReviewed(`table:${t.id}`)}>
              Looks right
            </button>
          )}
          <button type="button" className="mini" onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Close' : filter === 'pk-none' ? 'Choose PK' : canMarkFine ? 'Add link' : 'Edit'}
          </button>
        </div>
      </div>
      <div className="muted small table-row-links">
        {out.length ? (
          <>
            FKs ({out.length}):{' '}
            {out.slice(0, 6).map((l, i) => (
              <span key={l.id}>
                {i > 0 && ', '}
                <code>{l.fromColumns.join('+')}</code> → {name(l.to)}
                {l.source === 'declared' ? '' : l.status === 'pending' ? ' (review)' : ' (inferred)'}
              </span>
            ))}
            {out.length > 6 && ` … +${out.length - 6} more`}
          </>
        ) : (
          'No FKs'
        )}
        {' · '}referenced by {inCount} table{inCount === 1 ? '' : 's'}
      </div>
      {expanded && (
        <TableEditor
          table={t}
          tables={analysis.dataset.tables}
          byId={byId}
          pks={analysis.pks}
          links={analysis.links}
          actions={actions}
          overridden={t.id in edits.pkOverrides}
        />
      )}
    </div>
  );
}

function LinkRow({ l, short, actions }: { l: Link; short: (id: string) => string; actions: Actions }) {
  return (
    <tr>
      <td>
        <code>
          {short(l.from)}.{l.fromColumns.join(', ')}
        </code>
      </td>
      <td>
        {l.alternatives?.length ? (
          <select value={l.to} onChange={(e) => actions.updateLinks([l.id], { to: e.target.value, status: 'accepted' })} aria-label="Target table">
            {[l.to, ...l.alternatives].map((t) => (
              <option key={t} value={t}>
                {short(t)}
              </option>
            ))}
          </select>
        ) : (
          <code>{short(l.to)}</code>
        )}
        <code>.{l.toColumns.join(', ')}</code>
        {l.role && <span className="tag">role: {l.role}</span>}
      </td>
      <td>{l.confidence.toFixed(2)}</td>
      <td className="muted small">{l.reasons.join('; ')}</td>
      <td className="nowrap">
        {l.source === 'declared' ? (
          <span className="muted small">declared</span>
        ) : (
          <>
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
          </>
        )}
      </td>
    </tr>
  );
}

const TITLES: Record<StatFilter, { title: string; help: string }> = {
  'pk-declared': {
    title: 'Primary keys: declared or set by you',
    help: 'These keys come from constraints or from your choices. Open a table to change its key.',
  },
  'pk-high': {
    title: 'Inferred primary keys (high confidence)',
    help: 'Inferred from naming conventions. Open a table to change its key if one is wrong.',
  },
  'pk-review': {
    title: 'Inferred primary keys to review',
    help: 'Low-confidence guesses. Confirm the key, or tick the right columns in the editor.',
  },
  'pk-none': {
    title: 'Tables with no detectable primary key',
    help: 'Choose the key columns from the list. Composite keys are fine. Choose "No PK" for heaps and logs.',
  },
  'pk-nofk': {
    title: 'Tables with a PK but no foreign keys',
    help: 'Normal for dimensions and lookup tables. Otherwise a link may be missing: add it, or mark the table as looking right.',
  },
  'fk-declared': { title: 'Declared foreign keys', help: 'From constraints in the input.' },
  'fk-high': { title: 'Inferred or accepted links', help: 'Included in the diagram. Reject any that are wrong.' },
  'fk-review': { title: 'Inferred links to review', help: 'Low-confidence links. They are drawn dotted in the diagram until accepted.' },
  'fk-ambiguous': {
    title: 'Ambiguous links: pick the right target',
    help: 'Several tables could own this key. Pick the right one from the dropdown, which also accepts the link.',
  },
  'fk-manual': { title: 'Links added by you', help: 'Added manually or from the inference check.' },
  'fk-rejected': { title: 'Rejected links', help: 'Hidden from the diagram. Restore any rejected by mistake.' },
  'col-unlinked': {
    title: 'Key-like columns with no link',
    help: 'These columns look like keys (…_id, …_key, …_code) but nothing links them. Pick the target table (suggestions first), or mark the column as "Not a key".',
  },
  orphans: {
    title: 'Orphan tables (no links in or out)',
    help: 'Add a link, or mark the table as looking right (e.g. logs and build-version tables).',
  },
};
