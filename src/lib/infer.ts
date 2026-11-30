// PK / FK inference from names, positions, nullability and types.
//
// Declared constraints win whenever they exist. Everything else is guessed
// with a confidence and human-readable reasons, so the UI can show
// "why" and let the user accept or reject in bulk.
import { type Column, type Dataset, type Link, linkId, type OnProgress, type PkGuess, type Table } from './model.ts';
import {
  columnPrefix,
  type EntityName,
  entityOf,
  flat,
  isDateLike,
  isStrongKeyLike,
  isWeakKeyLike,
  keyParts,
  TABLE_PREFIXES,
  tokenize,
  typesCompatible,
} from './names.ts';

export interface InferOptions {
  /** Use declared PK/FK constraints when present (default true). False = pure inference. */
  useDeclared?: boolean;
  /** PKs chosen by the user (table id -> columns; [] = "this table has no PK"). Win over everything. */
  pkOverrides?: Record<string, string[]>;
  onProgress?: OnProgress;
}

interface CoreOptions extends InferOptions {
  /** Tables whose columns had a per-table prefix stripped (see infer). */
  prefixed?: Set<string>;
}

export interface InferenceResult {
  pks: Map<string, PkGuess | null>;
  links: Link[];
}

type Claim = 'exact' | 'suffix' | 'prefix';
const CLAIM_RANK: Record<Claim, number> = { exact: 0, suffix: 1, prefix: 2 };
const GENERIC_PK = new Set(['id', 'key', 'pk', 'sk']);
const SHORT_ROLES = new Set(['to', 'by']);
/** Same catalog *and* schema (two catalogs can both have a `dbo`). */
const sameSchema = (a: Table, b: Table) => a.catalog === b.catalog && a.schema === b.schema;

interface TInfo {
  t: Table;
  ent: EntityName;
  col: Map<string, Column>; // by flat name
  /** When no column is NOT NULL (common in Spark/Databricks), nullability carries no signal. */
  nullabilityKnown: boolean;
}

export function infer(ds: Dataset, opts: InferOptions = {}): InferenceResult {
  // Per-table column prefixes (store_sales.ss_sold_date_sk -> date_dim.d_date_sk):
  // infer on the stripped names, then map every column back to its real name.
  const prefixes = new Map<string, string>();
  for (const t of ds.tables) {
    const p = columnPrefix(
      t.name,
      t.columns.map((c) => c.name),
    );
    if (p) prefixes.set(t.id, p);
  }
  if (!prefixes.size) return inferCore(ds, opts);

  const original = new Map<string, Map<string, string>>(); // table id -> flat core name -> real name
  const toCore = (id: string, cols: string[]) => {
    const p = prefixes.get(id);
    return p ? cols.map((c) => c.slice(p.length + 1)) : cols;
  };
  const toReal = (id: string, cols: string[]) => {
    const m = original.get(id);
    return m ? cols.map((c) => m.get(flat(c)) ?? c) : cols;
  };
  const tables = ds.tables.map((t) => {
    if (!prefixes.has(t.id)) return t;
    original.set(t.id, new Map(t.columns.map((c) => [flat(toCore(t.id, [c.name])[0]), c.name])));
    return { ...t, columns: t.columns.map((c) => ({ ...c, name: toCore(t.id, [c.name])[0] })), declaredPk: toCore(t.id, t.declaredPk) };
  });
  const declaredLinks = ds.declaredLinks.map((l) => ({ ...l, fromColumns: toCore(l.from, l.fromColumns), toColumns: toCore(l.to, l.toColumns) }));
  const pkOverrides = opts.pkOverrides && Object.fromEntries(Object.entries(opts.pkOverrides).map(([id, cols]) => [id, toCore(id, cols)]));
  opts.onProgress?.(
    'Normalizing column names',
    `${prefixes.size.toLocaleString()} tables use a per-table column prefix (e.g. ${[...prefixes.values()]
      .slice(0, 3)
      .map((p) => `${p}_`)
      .join(', ')})`,
  );

  const r = inferCore({ ...ds, tables, declaredLinks }, { ...opts, pkOverrides, prefixed: new Set(prefixes.keys()) });
  const pks = new Map<string, PkGuess | null>();
  for (const [id, g] of r.pks) {
    const p = prefixes.get(id);
    pks.set(
      id,
      g && p
        ? { ...g, columns: toReal(id, g.columns), reasons: g.source === 'inferred' ? [...g.reasons, `column prefix ${p}_ ignored`] : g.reasons }
        : g,
    );
  }
  const links = r.links.map((l) => {
    if (!prefixes.has(l.from) && !prefixes.has(l.to)) return l;
    const fromColumns = toReal(l.from, l.fromColumns);
    const toColumns = toReal(l.to, l.toColumns);
    return { ...l, id: linkId(l.from, fromColumns, l.to, toColumns), fromColumns, toColumns };
  });
  return { pks, links };
}

function inferCore(ds: Dataset, opts: CoreOptions): InferenceResult {
  const useDeclared = opts.useDeclared ?? true;
  const prefixed = opts.prefixed ?? new Set<string>();
  opts.onProgress?.('Normalizing table names', `${ds.tables.length.toLocaleString()} tables: stripping dim_/fact_ prefixes, singularizing`);
  const infos = new Map<string, TInfo>();
  for (const t of ds.tables) {
    infos.set(t.id, {
      t,
      ent: entityOf(t.name),
      col: new Map(t.columns.map((c) => [flat(c.name), c])),
      nullabilityKnown: t.columns.some((c) => !c.nullable),
    });
  }

  // entity / full flat name -> tables
  const entityIndex = new Map<string, string[]>();
  for (const info of infos.values()) {
    for (const k of new Set([info.ent.entity, info.ent.full])) {
      entityIndex.set(k, [...(entityIndex.get(k) ?? []), info.t.id]);
    }
  }
  // Copies of another table (x_archive, x_backup, ...) get no inferred FKs and are never targets.
  const COPY_SUFFIX = /_?(archive|backup|bak|old|copy|tmp|temp)$/;
  const byFlatName = new Map([...infos.values()].map((i) => [flat(i.t.name), i.t.id]));
  const copies = new Set<string>();
  for (const info of infos.values()) {
    const base = info.t.name.toLowerCase().replace(COPY_SUFFIX, '');
    if (base !== info.t.name.toLowerCase() && byFlatName.has(flat(base))) copies.add(info.t.id);
  }
  const othersWithEntity = (stem: string, self: string) => (entityIndex.get(stem) ?? []).filter((id) => id !== self);
  const notNull = (info: TInfo, c: Column) => !info.nullabilityKnown || !c.nullable;
  /** A key-like column that probably points elsewhere: its stem names another table's entity,
   *  or another table owns a column of this name (sales_territory owns territory_id by suffix). */
  const referenceable = (info: TInfo, c: Column) => {
    const kp = keyParts(c.name);
    if (!kp) return false;
    if (othersWithEntity(kp.stem, info.t.id).length > 0) return true;
    return (suffixOwners.get(flat(c.name)) ?? []).some((id) => id !== info.t.id);
  };

  const claimOf = (info: TInfo, c: Column): Claim | null => {
    if (GENERIC_PK.has(flat(c.name))) return 'exact';
    const kp = keyParts(c.name);
    if (!kp) return null;
    const { entity, full } = info.ent;
    if (kp.stem === entity || kp.stem === full) return 'exact';
    if (kp.stem.length >= 3 && entity.endsWith(kp.stem)) return 'suffix';
    if (kp.stem.length >= 3 && entity.startsWith(kp.stem)) return 'prefix';
    return null;
  };

  // Column names owned by a table via a suffix claim (territory_id -> sales_territory).
  const suffixOwners = new Map<string, string[]>();
  for (const info of infos.values()) {
    for (const c of info.t.columns) {
      if (claimOf(info, c) === 'suffix') suffixOwners.set(flat(c.name), [...(suffixOwners.get(flat(c.name)) ?? []), info.t.id]);
    }
  }

  // ---------- Primary keys ----------
  const pks = new Map<string, PkGuess | null>();
  const progress = opts.onProgress;
  const nTables = infos.size;
  let done = 0;
  for (const info of infos.values()) {
    const { t } = info;
    progress?.('Detecting primary keys', `Table ${++done} of ${nTables}: ${t.name}`, done / nTables);
    const override = opts.pkOverrides?.[t.id];
    if (override) {
      pks.set(t.id, override.length ? { columns: override, source: 'user', confidence: 1, reasons: ['set by you'] } : null);
      continue;
    }
    if (useDeclared && t.declaredPk.length) {
      pks.set(t.id, { columns: t.declaredPk, source: 'declared', confidence: 1, reasons: ['declared constraint'] });
      continue;
    }
    pks.set(t.id, inferPk(info));
  }

  function inferPk(info: TInfo): PkGuess | null {
    const cols = info.t.columns;
    const own = cols
      .map((c) => ({ c, claim: claimOf(info, c) }))
      .filter((x): x is { c: Column; claim: Claim } => {
        if (!x.claim) return false;
        // A prefix/suffix claim loses to a table that is named exactly after the stem
        // (product_cost_history.product_id belongs to product).
        if (x.claim !== 'exact' && othersWithEntity(keyParts(x.c.name)!.stem, info.t.id).length) return false;
        return true;
      })
      .sort((a, b) => CLAIM_RANK[a.claim] - CLAIM_RANK[b.claim] || a.c.ordinal - b.c.ordinal);

    const best = own[0];
    const isBridge = () => {
      // sales_order_header_sales_reason: owns sales_order_id only by prefix, and its
      // name ends with the entity of the next key column -> it is a bridge table.
      const next = cols[1];
      if (best?.claim !== 'prefix' || best.c.ordinal !== 0 || !next) return false;
      const kp = keyParts(next.name);
      return !!kp && notNull(info, next) && referenceable(info, next) && info.ent.entity.endsWith(kp.stem);
    };

    if (best && !isBridge()) {
      const leading = cols.filter((c) => c.ordinal < best.c.ordinal);
      if (leading.length && leading.every((c) => notNull(info, c) && (referenceable(info, c) || isStrongKeyLike(c.name)))) {
        return {
          columns: [...leading.map((c) => c.name), best.c.name],
          source: 'inferred',
          confidence: 0.75,
          reasons: [`detail table: parent key ${leading.map((c) => c.name).join(', ')} + own key ${best.c.name}`],
        };
      }
      const conf = { exact: 0.95, suffix: 0.85, prefix: 0.8 }[best.claim];
      const reasons = [`${best.c.name} is named after the table (${best.claim} match)`];
      if (best.c.ordinal === 0) reasons.push('first column');
      if (info.nullabilityKnown && !best.c.nullable) reasons.push('NOT NULL');
      return { columns: [best.c.name], source: 'inferred', confidence: conf, reasons };
    }

    // Kimball degenerate key: <x>_number + <x>_line_number
    for (const c of cols) {
      const f = flat(c.name);
      if (!f.endsWith('linenumber') || !notNull(info, c)) continue;
      // sales_order_number + sales_order_line_number; or (TPC-H) orderkey + linenumber
      let header = info.col.get(f.replace(/linenumber$/, 'number'));
      if (!header && f === 'linenumber' && cols[0] !== c && notNull(info, cols[0]) && referenceable(info, cols[0])) header = cols[0];
      if (!header) continue;
      const keyCols = [header.name, c.name];
      for (const n of cols.filter((x) => x.ordinal > c.ordinal)) {
        if (notNull(info, n) && referenceable(info, n)) keyCols.push(n.name);
        else break;
      }
      return {
        columns: keyCols,
        source: 'inferred',
        confidence: 0.7,
        reasons: [`degenerate dimension key ${header.name} + ${c.name}`],
      };
    }

    // Leading run of NOT NULL key columns (bridges, 1:1 extensions, histories)
    const run: Column[] = [];
    for (const c of cols) {
      const ok = notNull(info, c) && (referenceable(info, c) || (run.length === 0 && isStrongKeyLike(c.name)));
      if (!ok) break;
      run.push(c);
    }
    if (!run.length) return null;
    const reasons = [
      run.length > 1 ? `leading key columns ${run.map((c) => c.name).join(', ')} (bridge / composite grain)` : `leading key column ${run[0].name}`,
    ];
    const next = cols[run.length];
    if (flat(info.t.name).endsWith('history') && next && notNull(info, next) && isDateLike(next.dataType)) {
      run.push(next);
      reasons.push(`history table: effective date ${next.name}`);
    }
    return { columns: run.map((c) => c.name), source: 'inferred', confidence: 0.6, reasons };
  }

  // ---------- Foreign keys ----------
  const links: Link[] = [];
  const declaredCovered = new Set<string>(); // tableId|flatcol
  if (useDeclared) {
    for (const l of ds.declaredLinks) {
      links.push(l);
      for (const c of l.fromColumns) declaredCovered.add(`${l.from}|${flat(c)}`);
    }
  }
  // Tables that have declared FKs are treated as fully declared (don't second-guess them).
  const tablesWithDeclaredFks = new Set(useDeclared ? ds.declaredLinks.map((l) => l.from) : []);

  const singlePk = new Map<string, string[]>(); // flat pk col -> tables
  const singlePkCol = (id: string) => {
    const pk = pks.get(id);
    return pk && pk.columns.length === 1 ? pk.columns[0] : null;
  };
  for (const [id, pk] of pks) {
    if (pk && pk.columns.length === 1) {
      const k = flat(pk.columns[0]);
      singlePk.set(k, [...(singlePk.get(k) ?? []), id]);
    }
  }

  // Composite-PK targets (bridges, degenerate keys) whose columns are all key-like
  const compositeTargets = [...pks].filter(([, pk]) => pk && pk.columns.length >= 2 && pk.columns.every(isWeakKeyLike)) as [string, PkGuess][];

  done = 0;
  for (const info of infos.values()) {
    const A = info.t;
    progress?.('Matching foreign keys', `Table ${++done} of ${nTables}: ${A.name}`, done / nTables);
    if (tablesWithDeclaredFks.has(A.id) || copies.has(A.id)) continue;
    const aPk = pks.get(A.id);
    const aPkSet = new Set((aPk?.columns ?? []).map(flat));
    const suppressed = new Set<string>();

    // Composite FKs first: A contains every column of B's composite PK.
    // Group targets by key shape, so copies of B in other schemas don't each get a link.
    const compositeByShape = new Map<string, [string, PkGuess][]>();
    for (const [bId, bPk] of compositeTargets) {
      if (bId === A.id || copies.has(bId)) continue;
      const bCols = bPk.columns.map(flat);
      if (!bCols.every((c) => info.col.has(c))) continue;
      if (bCols.length === aPkSet.size && bCols.every((c) => aPkSet.has(c))) continue; // peer with the same grain
      if (aPkSet.size && [...aPkSet].every((c) => bCols.includes(c))) continue; // A is B's parent (work_order -> work_order_routing)
      if (bCols.some((c) => declaredCovered.has(`${A.id}|${c}`))) continue;
      const shape = [...bCols].sort().join(',');
      compositeByShape.set(shape, [...(compositeByShape.get(shape) ?? []), [bId, bPk]]);
    }
    for (const group of compositeByShape.values()) {
      const sameCat = group.filter(([id]) => infos.get(id)!.t.catalog === A.catalog);
      if (!sameCat.length) continue; // composite keys don't cross catalogs
      group.splice(0, group.length, ...sameCat);
      const local = group.filter(([id]) => sameSchema(infos.get(id)!.t, A));
      let pool = group.length === 1 ? group : local.length ? local : group;
      if (pool.length > 1) {
        // fact_internet_sales_reason -> fact_internet_sales, not fact_reseller_sales
        const scored = pool.map((g) => ({ g, s: rankTarget(info, g[0]) })).sort((x, y) => y.s - x.s);
        pool = scored[0].s - scored[1].s >= 50 ? [scored[0].g] : [];
      }
      if (!pool.length) continue; // several equally plausible composite targets: leave it to the user
      const [bId, bPk] = pool[0];
      const bCols = bPk.columns.map(flat);
      const fromColumns = bCols.map((c) => info.col.get(c)!.name);
      const bInfo = infos.get(bId)!;
      // If every key column of B also points elsewhere, B is a bridge and the composite link is a guess.
      const allReferenceable = bPk.columns.every((c) => referenceable(bInfo, bInfo.col.get(flat(c))!));
      links.push({
        id: linkId(A.id, fromColumns, bId, bPk.columns),
        from: A.id,
        fromColumns,
        to: bId,
        toColumns: bPk.columns,
        source: 'inferred',
        confidence: allReferenceable ? 0.5 : 0.7,
        reasons: [`contains the full composite key of ${bInfo.t.name}`, ...(allReferenceable ? ['target is a bridge; could be coincidental'] : [])],
      });
      if (!allReferenceable) for (const c of bCols) suppressed.add(c);
    }

    for (const c of A.columns) {
      const fc = flat(c.name);
      if (suppressed.has(fc) || declaredCovered.has(`${A.id}|${fc}`)) continue;
      const kp = keyParts(c.name);
      // A's own key (email_address.email_address_id) is never an FK.
      if (aPkSet.has(fc) && claimOf(info, c) === 'exact') continue;
      type Cand = { to: string; toCol: string; confidence: number; reason: string; role?: string };
      let cands: Cand[] = [];

      // R1: same name as another table's single-column PK
      for (const to of singlePk.get(fc) ?? []) {
        if (to === A.id) continue;
        // cd_demo_sk / hd_demo_sk: two prefixed tables whose own keys strip to the same name are peers, not parent and child.
        if (aPkSet.size === 1 && aPkSet.has(fc) && prefixed.has(A.id) && prefixed.has(to)) continue;
        cands.push({ to, toCol: singlePkCol(to)!, confidence: 0.9, reason: `same name as PK of ${infos.get(to)!.t.name}` });
      }
      // R2: <entity>_id where the entity's PK is named differently (person_id -> person.business_entity_id)
      if (!cands.length && kp) {
        for (const to of othersWithEntity(kp.stem, A.id)) {
          const pkCol = singlePkCol(to);
          if (!pkCol || flat(pkCol) === fc) continue;
          cands.push({ to, toCol: pkCol, confidence: 0.75, reason: `${c.name} names entity ${infos.get(to)!.t.name} (PK ${pkCol})` });
        }
      }
      // R3: role-playing: <role>_<pk name> (order_date_key -> date_key, parent_account_key -> account_key)
      if (!cands.length && (kp || isStrongKeyLike(c.name))) {
        const ctoks = tokenize(c.name);
        let bestLen = 0;
        for (const [pkFlat, tos] of singlePk) {
          const roleLen = fc.length - pkFlat.length;
          // "to_currency_code" is fine; unseparated names need >= 3 chars unless the role is a known short word.
          const roleOk = roleLen >= 3 || (roleLen === 2 && (ctoks.length > 1 || SHORT_ROLES.has(fc.slice(0, 2))));
          if (pkFlat === fc || pkFlat.length <= bestLen || !fc.endsWith(pkFlat) || !roleOk) continue;
          if (ctoks.length > 1) {
            const ptoks = tokenize(singlePkCol(tos[0])!);
            if (ctoks.slice(-ptoks.length).join('') !== ptoks.join('')) continue; // token boundary
          }
          bestLen = pkFlat.length;
          const role =
            ctoks.length > 1
              ? ctoks.slice(0, ctoks.length - tokenize(singlePkCol(tos[0])!).length).join('_')
              : fc.slice(0, fc.length - pkFlat.length);
          cands = tos.map((to) => ({
            to,
            toCol: singlePkCol(to)!,
            confidence: to === A.id ? 0.75 : 0.7,
            role,
            reason: to === A.id ? `self-reference via role "${role}"` : `role-playing "${role}" of ${infos.get(to)!.t.name}`,
          }));
        }
      }

      // R4: abbreviated target: <role>_<abbrev>_<suffix> where abbrev abbreviates the target's
      // entity or PK stem (cdemo_sk -> customer_demographics.demo_sk, addr_sk -> customer_address.address_sk).
      if (!cands.length && kp?.separated) {
        const ctoks = tokenize(c.name);
        const word = singularizeLast(ctoks[ctoks.length - 2]);
        const role = ctoks.slice(0, -2).join('_') || undefined;
        if (word.length >= 3) {
          for (const [pkFlat, tos] of singlePk) {
            for (const to of tos) {
              if (to === A.id || pkFlat === fc) continue;
              const pkName = singlePkCol(to)!;
              const tkp = keyParts(pkName);
              if (!tkp || tkp.suffix !== kp.suffix || tkp.stem === word) continue;
              const tgt = infos.get(to)!;
              const nameToks = tokenize(tgt.t.name);
              if (nameToks.length > 1 && TABLE_PREFIXES.includes(nameToks[0])) nameToks.shift();
              if (!isAbbreviation(word, tokenize(pkName).slice(0, -1)) && !isAbbreviation(word, nameToks)) continue;
              cands.push({ to, toCol: singlePkCol(to)!, confidence: 0.6, role, reason: `"${word}" abbreviates ${tgt.t.name}` });
            }
          }
        }
      }

      cands = cands.filter((x) => !copies.has(x.to));
      cands = cands.filter((x) => {
        const target = infos.get(x.to)!;
        const tc = target.col.get(flat(x.toCol));
        return !tc || typesCompatible(c.dataType, tc.dataType);
      });
      if (!cands.length) continue;
      // Links between catalogs (separate databases) are possible but rarely intended:
      // drop them when a same-catalog candidate exists, otherwise send them to review.
      if (cands.some((x) => infos.get(x.to)!.t.catalog === A.catalog)) cands = cands.filter((x) => infos.get(x.to)!.t.catalog === A.catalog);
      else
        cands = cands.map((x) => ({
          ...x,
          confidence: Math.min(x.confidence, 0.6),
          reason: `${x.reason}; in another catalog (${infos.get(x.to)!.t.catalog})`,
        }));

      // Prefer the only candidate in A's own schema (dev/prod copies, per-domain schemas).
      const localCands = cands.filter((x) => sameSchema(infos.get(x.to)!.t, A));
      const topConf = Math.max(...cands.map((x) => x.confidence));
      const soleLocal = localCands.length === 1 && localCands[0].confidence === topConf ? localCands[0] : undefined;
      const ranked = cands
        .map((x) => ({ x, score: (x === soleLocal ? 1000 : 0) + rankTarget(info, x.to, kp?.stem) }))
        .sort((a, b) => b.x.confidence - a.x.confidence || b.score - a.score);
      const best = ranked[0].x;
      const alternatives = ranked.slice(1).map((r) => r.x.to);
      const reasons = [best.reason];
      let confidence = best.confidence;
      if (alternatives.length && soleLocal) {
        reasons.push(`only candidate in schema ${A.schema} (${alternatives.length} in other schemas)`);
        confidence = Math.min(confidence, 0.85);
      } else if (alternatives.length) {
        reasons.push(`ambiguous: ${ranked.length} candidate targets`);
        confidence = Math.min(confidence, 0.6);
      }
      links.push({
        id: linkId(A.id, [c.name], best.to, [best.toCol]),
        from: A.id,
        fromColumns: [c.name],
        to: best.to,
        toColumns: [best.toCol],
        source: 'inferred',
        confidence,
        reasons,
        role: best.role,
        alternatives: alternatives.length ? alternatives : undefined,
      });
    }
  }

  function rankTarget(src: TInfo, to: string, stem?: string): number {
    const tgt = infos.get(to)!;
    let score = 0;
    // employee_pay_history.business_entity_id -> employee (source name starts with target entity)
    if (src.ent.entity.startsWith(tgt.ent.entity) && src.ent.entity !== tgt.ent.entity) score += 100 + tgt.ent.entity.length;
    // product_vendor.business_entity_id -> vendor (source name ends with target entity)
    else if (src.ent.entity.endsWith(tgt.ent.entity) && src.ent.entity !== tgt.ent.entity) score += 80 + tgt.ent.entity.length;
    if (src.t.schema && sameSchema(src.t, tgt.t)) score += 20;
    if (stem && (tgt.ent.entity === stem || tgt.ent.full === stem)) score += 50; // the table named after the key
    if (tgt.ent.prefix === 'dim' || tgt.ent.prefix === 'd') score += 10;
    score -= tgt.t.name.length / 100;
    return score;
  }

  return { pks, links };
}

const singularizeLast = (w: string) => keyParts(`${w}_id`)?.stem ?? w;

/**
 * Word-aligned abbreviation: `short` is a concatenation of leading letters of `words`,
 * in order, starting with the first word (later words may be skipped), and shorter
 * than the words joined. "cdemo" abbreviates [customer, demographics]; "addr"
 * abbreviates [address]; "alternate" does not abbreviate [additional, international, ...].
 */
export function isAbbreviation(short: string, words: string[]): boolean {
  if (!short || !words.length || short.length >= words.join('').length) return false;
  const go = (rest: string, from: number): boolean => {
    if (!rest) return true;
    for (let j = from; j < words.length; j++) {
      const w = words[j];
      for (let k = Math.min(w.length, rest.length); k >= 1; k--) {
        if (rest.startsWith(w.slice(0, k)) && go(rest.slice(k), j + 1)) return true;
      }
      if (from === 0) return false; // must start with the first word
    }
    return false;
  };
  return go(short, 0);
}
