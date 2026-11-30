// "What would inference find without the constraints?" — shown on Resolve links
// when the input declares PK/FK constraints.
import { useMemo, useState } from 'react';
import type { Evaluation, FkRow, PkRow } from '../lib/evaluate.ts';
import { AUTO_ACCEPT, isAmbiguous, type Link, type Table } from '../lib/model.ts';
import { entityOf, flat, keyParts } from '../lib/names.ts';

type Cat = 'fk-matched' | 'fk-missed' | 'fk-wrong' | 'fk-extra' | 'pk-matched' | 'pk-wrong' | 'pk-missed' | 'pk-extra';

interface Props {
  check: Evaluation;
  tables: Map<string, Table>;
  links: Link[];
  addLinks: (links: Link[]) => void;
}

export function InferenceCheck({ check, tables, links, addLinks }: Props) {
  const { pk, fk } = check;
  const [cat, setCat] = useState<Cat>(fk.missed.length ? 'fk-missed' : fk.wrongTarget.length ? 'fk-wrong' : 'fk-extra');
  const present = useMemo(() => new Set(links.map((l) => l.id)), [links]);
  const short = (id: string) => tables.get(id)?.name ?? id;
  const pct = (n: number, d: number) => (d ? ` (${Math.round((100 * n) / d)}%)` : '');

  const extraToAdd = fk.extra.map((r) => r.link).filter((l) => !present.has(l.id));
  const extraHigh = extraToAdd.filter((l) => l.confidence >= AUTO_ACCEPT && !isAmbiguous(l));

  return (
    <section className="card">
      <h2>
        Inference check <span className="muted">· what would be found if the constraints were ignored</span>
      </h2>
      <p className="muted small">
        Keys were inferred from names, positions and types alone, then compared with the declared constraints. Useful for judging how far inference
        can be trusted on schemas that declare nothing.
      </p>
      <div className="stat-grid">
        <div>
          <h3>Foreign keys ({fk.declared} declared)</h3>
          <CheckStat
            c="fk-matched"
            n={fk.matched.length}
            label={`found by inference${pct(fk.matched.length, fk.declared)}`}
            active={cat}
            onPick={setCat}
          />
          <CheckStat c="fk-missed" n={fk.missed.length} label="missed by inference" active={cat} onPick={setCat} />
          <CheckStat c="fk-wrong" n={fk.wrongTarget.length} label="right column, wrong target table" active={cat} onPick={setCat} />
          <CheckStat c="fk-extra" n={fk.extra.length} label="inferred but not declared" active={cat} onPick={setCat} />
        </div>
        <div>
          <h3>Primary keys ({pk.declared} declared)</h3>
          <CheckStat
            c="pk-matched"
            n={pk.exact.length}
            label={`found by inference${pct(pk.exact.length, pk.declared)}`}
            active={cat}
            onPick={setCat}
          />
          <CheckStat c="pk-wrong" n={pk.wrong.length} label="different columns" active={cat} onPick={setCat} />
          <CheckStat c="pk-missed" n={pk.missed.length} label="missed by inference" active={cat} onPick={setCat} />
          <CheckStat c="pk-extra" n={pk.extra.length} label="inferred where none is declared" active={cat} onPick={setCat} />
        </div>
      </div>

      {cat === 'fk-extra' && extraToAdd.length > 0 && (
        <div className="row wrap check-actions">
          <span className="muted small">These links are not declared, but many are real. Add them to the diagram:</span>
          <button type="button" disabled={!extraHigh.length} onClick={() => addLinks(extraHigh)}>
            Add all ≥ {AUTO_ACCEPT} ({extraHigh.length})
          </button>
          <button type="button" onClick={() => addLinks(extraToAdd)}>
            Add all ({extraToAdd.length})
          </button>
        </div>
      )}

      {cat.startsWith('fk') && (
        <FkTable
          rows={{ 'fk-matched': fk.matched, 'fk-missed': fk.missed, 'fk-wrong': fk.wrongTarget, 'fk-extra': fk.extra }[cat as 'fk-matched'] ?? []}
          cat={cat}
          short={short}
          tables={tables}
          present={present}
          addLinks={addLinks}
        />
      )}
      {cat.startsWith('pk') && (
        <PkTable
          rows={{ 'pk-matched': pk.exact, 'pk-wrong': pk.wrong, 'pk-missed': pk.missed, 'pk-extra': pk.extra }[cat as 'pk-matched'] ?? []}
          short={short}
        />
      )}
    </section>
  );
}

function CheckStat({ c, n, label, active, onPick }: { c: Cat; n: number; label: string; active: Cat; onPick: (c: Cat) => void }) {
  return (
    <button type="button" className={`stat ${active === c ? 'active' : ''}`} disabled={!n} onClick={() => onPick(c)}>
      <span className="stat-n">{n}</span> <span>{label}</span>
    </button>
  );
}

function FkTable({
  rows,
  cat,
  short,
  tables,
  present,
  addLinks,
}: {
  rows: FkRow[];
  cat: Cat;
  short: (id: string) => string;
  tables: Map<string, Table>;
  present: Set<string>;
  addLinks: (l: Link[]) => void;
}) {
  if (!rows.length) return <p className="muted">Nothing in this category.</p>;
  const ref = (id: string, cols: string[]) => (
    <code>
      {short(id)}.{cols.join(', ')}
    </code>
  );
  return (
    <table className="grid">
      <thead>
        <tr>
          <th>From</th>
          <th>{cat === 'fk-wrong' ? 'Declared target' : 'To'}</th>
          {cat === 'fk-wrong' && <th>Inferred target</th>}
          <th>{cat === 'fk-missed' ? 'Why it was missed' : 'Why'}</th>
          {cat === 'fk-extra' && <th />}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ link: l, inferred }) => (
          <tr key={l.id}>
            <td>{ref(l.from, l.fromColumns)}</td>
            <td>{ref(l.to, l.toColumns)}</td>
            {cat === 'fk-wrong' && (
              <td>
                {inferred && ref(inferred.to, inferred.toColumns)}
                {inferred?.alternatives?.includes(l.to) && <div className="ok small">✓ declared target is offered as an alternative</div>}
              </td>
            )}
            <td className="muted small">
              {cat === 'fk-missed'
                ? missReason(l, tables)
                : cat === 'fk-wrong'
                  ? inferred?.reasons.join('; ')
                  : `${l.reasons.join('; ')}${l.source === 'inferred' ? ` (conf ${l.confidence.toFixed(2)})` : ''}`}
            </td>
            {cat === 'fk-extra' && (
              <td className="nowrap">
                {present.has(l.id) ? (
                  <span className="ok small">✓ added</span>
                ) : (
                  <button type="button" className="mini" onClick={() => addLinks([l])}>
                    Add
                  </button>
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PkTable({ rows, short }: { rows: PkRow[]; short: (id: string) => string }) {
  if (!rows.length) return <p className="muted">Nothing in this category.</p>;
  return (
    <table className="grid">
      <thead>
        <tr>
          <th>Table</th>
          <th>Declared</th>
          <th>Inferred</th>
          <th>Why</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.table}>
            <td>
              <code>{short(r.table)}</code>
            </td>
            <td>{r.declared.length ? <code>{r.declared.join(', ')}</code> : <span className="muted">—</span>}</td>
            <td>{r.inferred.length ? <code>{r.inferred.join(', ')}</code> : <span className="muted">—</span>}</td>
            <td className="muted small">{r.reasons?.join('; ') ?? 'no key-like leading column'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Best-effort explanation of why name-based inference could not find a declared link. */
function missReason(l: Link, tables: Map<string, Table>): string {
  const col = l.fromColumns[0];
  const target = tables.get(l.to);
  if (l.fromColumns.length > 1) return 'composite FK whose target key was not inferred';
  const kp = keyParts(col);
  if (!kp) return `"${col}" doesn't look like a key (no _id / _key / _code suffix)`;
  if (target) {
    const ent = entityOf(target.name).entity;
    const sameName = l.toColumns.length === 1 && flat(l.toColumns[0]) === flat(col);
    if (sameName) return `target key "${l.toColumns[0]}" was not inferred as ${target.name}'s primary key`;
    if (!kp.stem.endsWith(ent) && !ent.endsWith(kp.stem)) {
      return `"${col}" doesn't mention "${target.name}" (semantic name; needs a manual link or a rule)`;
    }
  }
  return 'name matches, but another rule or table took precedence';
}
