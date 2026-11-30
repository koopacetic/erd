#!/usr/bin/env bash
# Download the TPC-H and TPC-DS DDL (table definitions + referential integrity)
# from the gregrahn/tpch-kit and gregrahn/tpcds-kit mirrors of the TPC tools
# into testdata/downloads/tpc/. Only DDL is used; no row data is downloaded.
# The files carry the TPC legal notice; they stay in gitignored testdata/ and
# are used for evaluation only (not bundled into public/samples/).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="$ROOT/testdata/downloads/tpc"
BASE="https://raw.githubusercontent.com/gregrahn"

mkdir -p "$DEST"
curl -sSfL -o "$DEST/dss.ddl"      "$BASE/tpch-kit/master/dbgen/dss.ddl"
curl -sSfL -o "$DEST/dss.ri"       "$BASE/tpch-kit/master/dbgen/dss.ri"
curl -sSfL -o "$DEST/tpcds.sql"    "$BASE/tpcds-kit/master/tools/tpcds.sql"
curl -sSfL -o "$DEST/tpcds_ri.sql" "$BASE/tpcds-kit/master/tools/tpcds_ri.sql"
echo "Downloaded to $DEST"
