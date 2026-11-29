/**
 * The SQL behind the client-backed dashboard components (`statistic`, `chart`,
 * `table`), as Mosaic query objects.
 *
 * Pure: imports only `@uwdata/mosaic-sql`, so it is testable without a
 * database — `@uwdata/mosaic-core` loads duckdb-wasm, which needs a Worker.
 *
 * Measure `expression`s and component `where`s are trusted config, inserted as
 * authored — the same stance as `query-builder.ts`. Values are cast to DOUBLE
 * because DuckDB sums integers into HUGEINT, which arrives as a bigint.
 */
import { Query, asc, column, desc, verbatim, type FilterExpr } from "@uwdata/mosaic-sql";

import type { MeasureAggregation, ModelMeasure } from "@/dashboard/semantic-model";

const AGGREGATE_SQL: Record<MeasureAggregation, string> = {
  sum: "SUM",
  mean: "AVG",
  count: "COUNT",
  min: "MIN",
  max: "MAX",
};

/** `CAST(SUM(expression) AS DOUBLE)` for one measure. */
export function measureSql(measure: ModelMeasure): string {
  return `CAST(${AGGREGATE_SQL[measure.aggregation]}(${measure.expression}) AS DOUBLE)`;
}

/** The component's own condition plus the selection's, skipping empty parts. */
function conditions(where: string | undefined, filter: FilterExpr | null | undefined): FilterExpr[] {
  const out: FilterExpr[] = [];
  if (where) out.push(where);
  if (Array.isArray(filter)) {
    out.push(...filter);
  } else if (filter !== null && filter !== undefined) {
    out.push(filter);
  }
  return out;
}

/** One row, one column `value`: the measure over the filtered table. */
export function statisticQuery(
  measure: ModelMeasure,
  where: string | undefined,
  filter: FilterExpr | null | undefined,
): Query {
  return Query.from(measure.table)
    .select({ value: verbatim(measureSql(measure)) })
    .where(...conditions(where, filter));
}

/** One row per value of `groupBy`: columns `label` and `value`. */
export function groupQuery(
  measure: ModelMeasure,
  groupBy: string,
  where: string | undefined,
  filter: FilterExpr | null | undefined,
): Query {
  return Query.from(measure.table)
    .select({ label: column(groupBy), value: verbatim(measureSql(measure)) })
    .where(...conditions(where, filter))
    .groupby(column(groupBy))
    .orderby(column(groupBy));
}

/**
 * The summary table: the `groupBy` columns, then one column per measure named
 * by its id. `orderBy` names a column or measure id, `-` prefixed for
 * descending; without it rows follow the grouping columns.
 */
export function tableQuery(
  measures: ModelMeasure[],
  groupBy: string[],
  where: string | undefined,
  orderBy: string | undefined,
  filter: FilterExpr | null | undefined,
): Query {
  const select: Record<string, ReturnType<typeof column> | ReturnType<typeof verbatim>> = {};
  for (const name of groupBy) select[name] = column(name);
  for (const measure of measures) select[measure.id] = verbatim(measureSql(measure));

  const query = Query.from(measures[0].table)
    .select(select)
    .where(...conditions(where, filter));
  if (groupBy.length > 0) query.groupby(...groupBy.map((name) => column(name)));

  if (orderBy) {
    const descending = orderBy.startsWith("-");
    const key = descending ? orderBy.slice(1) : orderBy;
    query.orderby(descending ? desc(column(key)) : asc(column(key)));
  } else if (groupBy.length > 0) {
    query.orderby(...groupBy.map((name) => column(name)));
  }
  return query;
}
