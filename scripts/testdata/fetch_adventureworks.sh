#!/usr/bin/env bash
# Download the AdventureWorks DDL install scripts (Microsoft sql-server-samples, MIT license)
# into testdata/downloads/adventureworks/. Only the DDL is used; no row data is downloaded.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="$ROOT/testdata/downloads/adventureworks"
BASE="https://raw.githubusercontent.com/microsoft/sql-server-samples/master/samples/databases/adventure-works"

mkdir -p "$DEST"
curl -sSfL -o "$DEST/instawdbdw.sql" "$BASE/data-warehouse-install-script/instawdbdw.sql"
curl -sSfL -o "$DEST/instawdb.sql"   "$BASE/oltp-install-script/instawdb.sql"
echo "Downloaded to $DEST"
