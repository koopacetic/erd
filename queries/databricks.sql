-- ERD Explorer: Databricks (Unity Catalog) metadata query
--
-- Returns one row per column, plus one extra row for each additional FK on that column.
-- Copy the whole result grid (with headers) and paste it into ERD Explorer.
--
-- Scope: tables in the CURRENT catalog. Run `USE CATALOG <name>;` first, or
-- replace `information_schema.` with `<catalog>.information_schema.` throughout.
-- `system.information_schema` spans every catalog you can read, but can be slow
-- on large metastores.
--
-- Declared PK/FK constraints (informational, NOT ENFORCED in Databricks) are
-- included when present. If none are declared, the key columns come back NULL
-- and ERD Explorer infers the relationships from column and table names instead.

WITH pk_cols AS (
  SELECT kcu.table_catalog, kcu.table_schema, kcu.table_name, kcu.column_name,
         kcu.constraint_name
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON  kcu.constraint_catalog = tc.constraint_catalog
    AND kcu.constraint_schema  = tc.constraint_schema
    AND kcu.constraint_name    = tc.constraint_name
  WHERE tc.constraint_type = 'PRIMARY KEY'
),
fk_cols AS (
  SELECT fk.table_catalog, fk.table_schema, fk.table_name, fk.column_name,
         fk.constraint_name,
         pk.table_catalog AS ref_catalog,
         pk.table_schema  AS ref_schema,
         pk.table_name    AS ref_table,
         pk.column_name   AS ref_column
  FROM information_schema.referential_constraints rc
  JOIN information_schema.key_column_usage fk
    ON  fk.constraint_catalog = rc.constraint_catalog
    AND fk.constraint_schema  = rc.constraint_schema
    AND fk.constraint_name    = rc.constraint_name
  JOIN information_schema.key_column_usage pk
    ON  pk.constraint_catalog = rc.unique_constraint_catalog
    AND pk.constraint_schema  = rc.unique_constraint_schema
    AND pk.constraint_name    = rc.unique_constraint_name
    AND pk.ordinal_position   = fk.position_in_unique_constraint
)
SELECT c.table_catalog,
       c.table_schema,
       c.table_name,
       t.table_type,
       c.column_name,
       c.ordinal_position,
       c.data_type,
       c.is_nullable,
       p.constraint_name AS pk_constraint,
       f.constraint_name AS fk_constraint,
       f.ref_catalog,
       f.ref_schema,
       f.ref_table,
       f.ref_column
FROM information_schema.columns c
JOIN information_schema.tables t
  ON  t.table_catalog = c.table_catalog
  AND t.table_schema  = c.table_schema
  AND t.table_name    = c.table_name
LEFT JOIN pk_cols p
  ON  p.table_catalog = c.table_catalog
  AND p.table_schema  = c.table_schema
  AND p.table_name    = c.table_name
  AND p.column_name   = c.column_name
LEFT JOIN fk_cols f
  ON  f.table_catalog = c.table_catalog
  AND f.table_schema  = c.table_schema
  AND f.table_name    = c.table_name
  AND f.column_name   = c.column_name
WHERE c.table_schema <> 'information_schema'
ORDER BY c.table_catalog, c.table_schema, c.table_name, c.ordinal_position;
