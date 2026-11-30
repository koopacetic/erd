#!/usr/bin/env bash
# Build sample datasets into public/samples/ (gitignored). They ship with the site when present.
#
#   bash scripts/testdata/build_samples.sh adventureworks   # one sample
#   bash scripts/testdata/build_samples.sh all              # every sample
#
# Each sample is the output of queries/databricks.sql run against a mock Unity Catalog
# information_schema, with declared PK/FK constraints (the app can ignore them).
# To add a sample: add an entry to scripts/testdata/samples.json and a build_<id> function below.
# Needs python3 and network (first run downloads the DDL into testdata/downloads/).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
OUT=public/samples
mkdir -p "$OUT"

# Concatenate TSVs that share the same header (keep the first header only).
concat() { local out="$1"; shift; head -n1 "$1" > "$out"; for f in "$@"; do tail -n +2 "$f" >> "$out"; done; }

build_adventureworks() {
  [[ -f testdata/downloads/adventureworks/instawdbdw.sql && -f testdata/downloads/adventureworks/instawdb.sql ]] \
    || bash scripts/testdata/fetch_adventureworks.sh
  python3 -I scripts/testdata/build_testdata.py
  concat "$OUT/adventureworks.tsv" testdata/out/aw_dw.snake.keys.tsv testdata/out/aw_oltp.snake.keys.tsv
}

build_databricks() {
  [[ -f testdata/downloads/tpc/dss.ddl && -f testdata/downloads/tpc/tpcds.sql ]] || bash scripts/testdata/fetch_tpc.sh
  python3 -I scripts/testdata/build_tpc.py
  concat "$OUT/databricks-samples.tsv" testdata/out/tpch.lower.keys.tsv testdata/out/tpcds.lower.keys.tsv
}

target="${1:-all}"
case "$target" in
  all) build_adventureworks; build_databricks ;;
  adventureworks|databricks) "build_$target" ;;
  *) echo "Unknown sample '$target'. Use: adventureworks | databricks | all" >&2; exit 1 ;;
esac

# Manifest + NOTICE list only the samples that have been built.
python3 -I - "$ROOT" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
out = root / "public" / "samples"
registry = json.loads((root / "scripts" / "testdata" / "samples.json").read_text())
built = [s for s in registry if (out / s["file"]).exists()]
(out / "manifest.json").write_text(json.dumps([{k: s[k] for k in ("id", "file", "label", "description")} for s in built], indent=1))
lines = ["Only table/column/constraint metadata is included; no row data.", ""] + [s["notice"] for s in built]
(out / "NOTICE.txt").write_text("\n".join(lines) + "\n")
print("Samples in public/samples/:", ", ".join(s["id"] for s in built) or "none")
PY
