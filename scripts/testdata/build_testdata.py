#!/usr/bin/env python3
"""Build Databricks-shaped test inputs from the AdventureWorks T-SQL DDL.

Pipeline:
  1. Parse CREATE TABLE / PRIMARY KEY / FOREIGN KEY statements out of the
     downloaded T-SQL install scripts (see fetch_adventureworks.sh).
  2. Load them into a SQLite database that mimics the Databricks Unity Catalog
     information_schema (tables, columns, table_constraints, key_column_usage,
     referential_constraints).
  3. Attach that database as `information_schema` and run queries/databricks.sql
     unchanged, so the query the app ships is what produces the test inputs.
  4. Write paste-ready TSV files and a ground-truth link list per variant.

Variants, written as <dataset>.<naming>.<keys>.tsv:
  dataset: aw_dw (Kimball warehouse, 31 tables) | aw_oltp (normalized OLTP, 71 tables)
  naming:  snake (FactInternetSales -> fact_internet_sales; typical Databricks style)
           lower (FactInternetSales -> factinternetsales; what Unity Catalog stores
                  when CamelCase names are migrated without renaming)
  keys:    keys   (declared PK/FK constraints present)
           nokeys (constraints removed: exercises PK/FK inference)

Output: testdata/out/ (gitignored). Usage: python3 scripts/testdata/build_testdata.py
"""

from __future__ import annotations

import csv
import json
import re
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "testdata" / "downloads" / "adventureworks"
OUT = ROOT / "testdata" / "out"
QUERY = ROOT / "queries" / "databricks.sql"

DATASETS = {
    "aw_dw": ("instawdbdw.sql", "adventureworks_dw"),
    "aw_oltp": ("instawdb.sql", "adventureworks"),
}

# T-SQL type (including AdventureWorks user-defined types) -> (Databricks data_type, full type)
TYPE_MAP = {
    "int": "INT",
    "bigint": "BIGINT",
    "smallint": "SMALLINT",
    "tinyint": "TINYINT",
    "bit": "BOOLEAN",
    "flag": "BOOLEAN",
    "namestyle": "BOOLEAN",
    "money": "DECIMAL",
    "smallmoney": "DECIMAL",
    "decimal": "DECIMAL",
    "numeric": "DECIMAL",
    "float": "DOUBLE",
    "real": "FLOAT",
    "date": "DATE",
    "datetime": "TIMESTAMP",
    "datetime2": "TIMESTAMP",
    "smalldatetime": "TIMESTAMP",
    "datetimeoffset": "TIMESTAMP",
    "varbinary": "BINARY",
    "binary": "BINARY",
    "image": "BINARY",
    "hierarchyid": "BINARY",
    "geography": "BINARY",
}  # everything else -> STRING


@dataclass
class Column:
    name: str
    data_type: str
    nullable: bool


@dataclass
class Table:
    schema: str
    name: str
    columns: list[Column] = field(default_factory=list)


@dataclass
class Constraint:
    name: str
    kind: str  # 'PRIMARY KEY' | 'FOREIGN KEY'
    schema: str
    table: str
    columns: list[str]
    ref: tuple[str, str, list[str]] | None = None  # (schema, table, columns)


def split_top_level(body: str) -> list[str]:
    parts, depth, cur = [], 0, []
    for ch in body:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    parts.append("".join(cur))
    return [p.strip() for p in parts if p.strip()]


def bracket_list(s: str) -> list[str]:
    return re.findall(r"\[(\w+)\]", s)


CREATE_RE = re.compile(r"CREATE TABLE \[(\w+)\]\.\[(\w+)\]\s*\(", re.I)
PK_RE = re.compile(r"CONSTRAINT\s+\[(\w+)\]\s+PRIMARY KEY\s+(?:CLUSTERED|NONCLUSTERED)?\s*\(([^)]*)\)", re.I)
FK_RE = re.compile(
    r"CONSTRAINT\s+\[(\w+)\]\s+FOREIGN KEY\s*\(([^)]*)\)\s*REFERENCES\s*"
    r"\[(\w+)\]\.\[(\w+)\]\s*\(([^)]*)\)",
    re.I,
)
ALTER_RE = re.compile(r"ALTER TABLE \[(\w+)\]\.\[(\w+)\]", re.I)


def strip_comments(text: str) -> str:
    """Remove /* block */ and -- line comments (string literals in this DDL never contain them)."""
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    return re.sub(r"--[^\n]*", "", text)


def parse_ddl(text: str) -> tuple[list[Table], list[Constraint]]:
    text = strip_comments(text)
    tables: list[Table] = []
    for m in CREATE_RE.finditer(text):
        # walk to the matching close paren
        i, depth = m.end(), 1
        while depth:
            depth += {"(": 1, ")": -1}.get(text[i], 0)
            i += 1
        body = text[m.end() : i - 1]
        t = Table(m.group(1), m.group(2))
        for item in split_top_level(body):
            if item.upper().startswith("CONSTRAINT"):
                continue
            cm = re.match(r"\[(\w+)\]\s*(.*)", item, re.S)
            if not cm:
                continue
            name, rest = cm.group(1), cm.group(2)
            if re.match(r"AS\b", rest, re.I):  # computed column
                dtype = "STRING"
            else:
                tm = re.match(r"\[?(\w+)\]?", rest)
                dtype = TYPE_MAP.get(tm.group(1).lower(), "STRING") if tm else "STRING"
            nullable = not re.search(r"\bNOT\s+NULL\b", rest, re.I)
            t.columns.append(Column(name, dtype, nullable))
        tables.append(t)

    constraints: list[Constraint] = []
    alters = list(ALTER_RE.finditer(text))
    for idx, m in enumerate(alters):
        end = alters[idx + 1].start() if idx + 1 < len(alters) else len(text)
        seg = text[m.start() : end]
        schema, table = m.group(1), m.group(2)
        for pm in PK_RE.finditer(seg):
            constraints.append(Constraint(pm.group(1), "PRIMARY KEY", schema, table, bracket_list(pm.group(2))))
        for fm in FK_RE.finditer(seg):
            constraints.append(
                Constraint(
                    fm.group(1),
                    "FOREIGN KEY",
                    schema,
                    table,
                    bracket_list(fm.group(2)),
                    (fm.group(3), fm.group(4), bracket_list(fm.group(5))),
                )
            )
    return tables, constraints


def snake(name: str) -> str:
    s = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", "_", name)
    return re.sub(r"_+", "_", s).lower()


NAMERS = {"snake": snake, "lower": str.lower}

SCHEMA_DDL = """
CREATE TABLE tables (table_catalog, table_schema, table_name, table_type);
CREATE TABLE columns (table_catalog, table_schema, table_name, column_name,
                      ordinal_position INT, data_type, is_nullable);
CREATE TABLE table_constraints (constraint_catalog, constraint_schema, constraint_name,
                                table_catalog, table_schema, table_name, constraint_type);
CREATE TABLE key_column_usage (constraint_catalog, constraint_schema, constraint_name,
                               table_catalog, table_schema, table_name, column_name,
                               ordinal_position INT, position_in_unique_constraint INT);
CREATE TABLE referential_constraints (constraint_catalog, constraint_schema, constraint_name,
                                      unique_constraint_catalog, unique_constraint_schema,
                                      unique_constraint_name);
"""


def build_info_schema(db: Path, catalog: str, tables: list[Table], constraints: list[Constraint], nm) -> list[dict]:
    db.unlink(missing_ok=True)
    con = sqlite3.connect(db)
    con.executescript(SCHEMA_DDL)
    for t in tables:
        s, n = nm(t.schema), nm(t.name)
        con.execute("INSERT INTO tables VALUES (?,?,?,'MANAGED')", (catalog, s, n))
        # Databricks information_schema.columns.ordinal_position is 0-based
        for pos, c in enumerate(t.columns):
            con.execute(
                "INSERT INTO columns VALUES (?,?,?,?,?,?,?)",
                (catalog, s, n, nm(c.name), pos, c.data_type, "YES" if c.nullable else "NO"),
            )

    pk_by_table: dict[tuple[str, str], Constraint] = {}
    for c in constraints:
        if c.kind == "PRIMARY KEY":
            pk_by_table[(c.schema, c.table)] = c

    truth = []
    for c in constraints:
        s, n, cn = nm(c.schema), nm(c.table), nm(c.name)
        con.execute("INSERT INTO table_constraints VALUES (?,?,?,?,?,?,?)", (catalog, s, cn, catalog, s, n, c.kind))
        if c.kind == "PRIMARY KEY":
            for pos, col in enumerate(c.columns, 1):
                con.execute(
                    "INSERT INTO key_column_usage VALUES (?,?,?,?,?,?,?,?,NULL)",
                    (catalog, s, cn, catalog, s, n, nm(col), pos),
                )
            continue
        rs, rt, rcols = c.ref
        ref_pk = pk_by_table.get((rs, rt))
        if ref_pk is None or [x.lower() for x in ref_pk.columns] != [x.lower() for x in rcols]:
            print(f"  warn: FK {c.name} does not reference a PK; skipped", file=sys.stderr)
            continue
        con.execute(
            "INSERT INTO referential_constraints VALUES (?,?,?,?,?,?)",
            (catalog, s, cn, catalog, nm(rs), nm(ref_pk.name)),
        )
        for pos, col in enumerate(c.columns, 1):
            con.execute(
                "INSERT INTO key_column_usage VALUES (?,?,?,?,?,?,?,?,?)",
                (catalog, s, cn, catalog, s, n, nm(col), pos, pos),
            )
        truth.append(
            {
                "from": {"schema": s, "table": n, "columns": [nm(x) for x in c.columns]},
                "to": {"schema": nm(rs), "table": nm(rt), "columns": [nm(x) for x in rcols]},
                "constraint": cn,
            }
        )
    con.commit()
    con.close()
    return truth


def run_query(db: Path, strip_keys: bool) -> tuple[list[str], list[tuple]]:
    con = sqlite3.connect(":memory:")
    con.execute("ATTACH DATABASE ? AS information_schema", (str(db),))
    if strip_keys:
        con.execute("BEGIN")
        for t in ("table_constraints", "key_column_usage", "referential_constraints"):
            con.execute(f"DELETE FROM information_schema.{t}")
    cur = con.execute(QUERY.read_text())
    headers = [d[0] for d in cur.description]
    rows = cur.fetchall()
    con.rollback()
    con.close()
    return headers, rows


def main() -> int:
    if not all((SRC / f).exists() for f, _ in DATASETS.values()):
        print("Missing DDL. Run scripts/testdata/fetch_adventureworks.sh first.", file=sys.stderr)
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    for key, (fname, catalog) in DATASETS.items():
        text = (SRC / fname).read_text(encoding="utf-8-sig")
        tables, constraints = parse_ddl(text)
        n_pk = sum(c.kind == "PRIMARY KEY" for c in constraints)
        n_fk = sum(c.kind == "FOREIGN KEY" for c in constraints)
        print(f"{key}: {len(tables)} tables, {sum(len(t.columns) for t in tables)} columns, {n_pk} PKs, {n_fk} FKs")
        for naming, nm in NAMERS.items():
            db = OUT / f"{key}.{naming}.information_schema.db"
            truth = build_info_schema(db, catalog, tables, constraints, nm)
            (OUT / f"{key}.{naming}.ground_truth.json").write_text(json.dumps(truth, indent=1))
            for keys in ("keys", "nokeys"):
                headers, rows = run_query(db, strip_keys=(keys == "nokeys"))
                path = OUT / f"{key}.{naming}.{keys}.tsv"
                with path.open("w", newline="") as fh:
                    w = csv.writer(fh, delimiter="\t", lineterminator="\n")
                    w.writerow(headers)
                    w.writerows(["" if v is None else v for v in r] for r in rows)
                print(f"  wrote {path.relative_to(ROOT)} ({len(rows)} rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
