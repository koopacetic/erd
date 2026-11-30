#!/usr/bin/env python3
"""Build Databricks-shaped test inputs from the TPC-H and TPC-DS kit DDL.

Databricks ships both schemas in the `samples` catalog (samples.tpch,
samples.tpcds_sf1) without declared constraints. The TPC kits declare PKs and
FKs, so they give ground truth for the same column names that real Databricks
users see. Both use per-table column prefixes (o_custkey -> c_custkey,
ss_sold_date_sk -> d_date_sk), which AdventureWorks does not exercise.

Reuses build_info_schema / run_query from build_testdata.py, so the TSVs come
from queries/databricks.sql unchanged. Writes <dataset>.lower.{keys,nokeys}.tsv
and <dataset>.lower.ground_truth.json into testdata/out/ (names are already
lowercase, so there is a single naming variant).

Usage: bash scripts/testdata/fetch_tpc.sh && python3 -I scripts/testdata/build_tpc.py
"""

from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_testdata import (
    OUT,
    ROOT,
    Column,
    Constraint,
    Table,
    build_info_schema,
    run_query,
    split_top_level,
)

SRC = ROOT / "testdata" / "downloads" / "tpc"
CATALOG = "samples"
DATASETS = {
    # key: (schema name as in Databricks samples, table DDL, RI DDL)
    "tpch": ("tpch", "dss.ddl", "dss.ri"),
    "tpcds": ("tpcds_sf1", "tpcds.sql", "tpcds_ri.sql"),
}
TYPE_MAP = {
    "integer": "INT",
    "int": "INT",
    "bigint": "BIGINT",
    "decimal": "DECIMAL",
    "numeric": "DECIMAL",
    "date": "DATE",
}  # char/varchar/time -> STRING

CREATE_RE = re.compile(r"create\s+table\s+(\w+)\s*\(", re.I)
PK_INLINE_RE = re.compile(r"primary\s+key\s*\(([^)]*)\)", re.I)
# TPC-H:  ALTER TABLE TPCD.NATION ADD PRIMARY KEY (N_NATIONKEY);
PK_ALTER_RE = re.compile(r"alter\s+table\s+(?:\w+\.)?(\w+)\s+add\s+primary\s+key\s*\(([^)]*)\)", re.I)
# TPC-H:  ALTER TABLE TPCD.NATION ADD FOREIGN KEY NATION_FK1 (N_REGIONKEY) references TPCD.REGION;
# TPC-DS: alter table x add constraint cc_d1 foreign key (a) references date_dim (d_date_sk);
FK_RE = re.compile(
    r"alter\s+table\s+(?:\w+\.)?(\w+)\s+add\s+(?:constraint\s+(\w+)\s+)?foreign\s+key\s*(\w+)?\s*"
    r"\(([^)]*)\)\s*references\s+(?:\w+\.)?(\w+)\s*(?:\(([^)]*)\))?",
    re.I,
)


def cols(s: str) -> list[str]:
    return [c.strip().lower() for c in s.split(",") if c.strip()]


def parse(ddl: str, ri: str) -> tuple[list[Table], list[Constraint]]:
    ddl = re.sub(r"--[^\n]*", "", ddl)
    ri = re.sub(r"--[^\n]*", "", ri)
    tables: list[Table] = []
    pks: dict[str, list[str]] = {}
    for m in CREATE_RE.finditer(ddl):
        i, depth = m.end(), 1
        while depth:
            depth += {"(": 1, ")": -1}.get(ddl[i], 0)
            i += 1
        name = m.group(1).lower()
        t = Table("default", name)
        for item in split_top_level(ddl[m.end() : i - 1]):
            if pm := PK_INLINE_RE.match(item):
                pks[name] = cols(pm.group(1))
                continue
            parts = item.split()
            dtype = TYPE_MAP.get(re.sub(r"\(.*", "", parts[1]).lower(), "STRING")
            t.columns.append(Column(parts[0].lower(), dtype, not re.search(r"not\s+null", item, re.I)))
        tables.append(t)
    for m in PK_ALTER_RE.finditer(ri):
        pks[m.group(1).lower()] = cols(m.group(2))

    constraints = [Constraint(f"pk_{t}", "PRIMARY KEY", "default", t, c) for t, c in pks.items()]
    for m in FK_RE.finditer(ri):
        table, ref = m.group(1).lower(), m.group(5).lower()
        name = (m.group(2) or m.group(3) or f"fk_{table}_{ref}").lower()
        ref_cols = cols(m.group(6)) if m.group(6) else pks[ref]
        constraints.append(
            Constraint(name, "FOREIGN KEY", "default", table, cols(m.group(4)), ("default", ref, ref_cols))
        )
    return tables, constraints


def main() -> int:
    if not all((SRC / f).exists() for _, a, b in DATASETS.values() for f in (a, b)):
        print("Missing DDL. Run scripts/testdata/fetch_tpc.sh first.", file=sys.stderr)
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    for key, (schema, ddl_file, ri_file) in DATASETS.items():
        tables, constraints = parse((SRC / ddl_file).read_text(), (SRC / ri_file).read_text())
        n_pk = sum(c.kind == "PRIMARY KEY" for c in constraints)
        n_fk = sum(c.kind == "FOREIGN KEY" for c in constraints)
        print(f"{key}: {len(tables)} tables, {sum(len(t.columns) for t in tables)} columns, {n_pk} PKs, {n_fk} FKs")
        # "default" is a placeholder schema; the namer maps it to the Databricks schema name.
        nm = lambda s, schema=schema: schema if s == "default" else s.lower()  # noqa: E731
        db = OUT / f"{key}.lower.information_schema.db"
        truth = build_info_schema(db, CATALOG, tables, constraints, nm)
        (OUT / f"{key}.lower.ground_truth.json").write_text(json.dumps(truth, indent=1))
        for keys in ("keys", "nokeys"):
            headers, rows = run_query(db, strip_keys=(keys == "nokeys"))
            path = OUT / f"{key}.lower.{keys}.tsv"
            with path.open("w", newline="") as fh:
                w = csv.writer(fh, delimiter="\t", lineterminator="\n")
                w.writerow(headers)
                w.writerows(["" if v is None else v for v in r] for r in rows)
            print(f"  wrote {path.relative_to(ROOT)} ({len(rows)} rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
