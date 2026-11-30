# testdata/

This folder is gitignored, except for this README. Its contents are rebuilt with:

```bash
npm run samples:adventureworks   # AdventureWorks DDL -> aw_dw.* / aw_oltp.* (+ public/samples/adventureworks.tsv)
npm run samples:databricks       # TPC-H / TPC-DS DDL -> tpch.lower.* / tpcds.lower.* (+ public/samples/databricks-samples.tsv)
```

Output is written to `out/`, one set of files per variant:

| File | What it is |
|---|---|
| `<dataset>.<naming>.keys.tsv` | Output of `queries/databricks.sql` with the declared PK/FK constraints included |
| `<dataset>.<naming>.nokeys.tsv` | The same output with the constraints removed. This is the inference test case. |
| `<dataset>.<naming>.ground_truth.json` | The declared FK links, used to score the inference |
| `<dataset>.<naming>.information_schema.db` | SQLite mock of the Unity Catalog `information_schema` |

- **dataset:** `aw_dw` is AdventureWorksDW, a Kimball warehouse (31 tables, 44 FKs). `aw_oltp` is AdventureWorks OLTP (71 tables, 90 FKs).
- **naming:** `snake` converts names like `FactInternetSales` to `fact_internet_sales`. `lower` converts them to `factinternetsales`, which is what Unity Catalog stores when CamelCase names are migrated unchanged.
