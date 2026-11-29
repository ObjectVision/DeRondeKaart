/**
 * Query rows → the shapes the app's chart components take (`ResolvedChart`,
 * `ResolvedStat` from `src/layers/chart-data.ts`), for the component kinds that
 * render through `ChartCard` / `StatCard` rather than vgplot.
 *
 * Pure and Mosaic-free, so it is testable without a database.
 */
import { CHART_COLORS, type ChartConfig } from "@/layers/charts";
import type { ChartDatum, ResolvedChart, ResolvedStat } from "@/layers/chart-data";
import type { ChartComponent, StatisticComponent } from "@/dashboard/dashboard-spec";
import type { ModelMeasure } from "@/dashboard/semantic-model";

export type Row = Record<string, unknown>;

/** DuckDB returns numbers, bigints or nulls; charts want plain numbers. */
export function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** `value` is `NaN` until the first result, which `StatCard` shows as "–". */
export function statFromRows(
  rows: Row[] | null,
  component: StatisticComponent,
  measure: ModelMeasure,
): ResolvedStat {
  return {
    config: {
      field: measure.expression,
      stat: "sum",
      label: component.label,
      icon: component.icon,
      color: component.color,
      format: measure.format,
    },
    value: rows ? toNumber(rows[0]?.value) : Number.NaN,
  };
}

/**
 * Rows `{ label, value }` as a chart: groups listed in `order` first, in that
 * order, then the rest in result order; colours from `colors`, else the shared
 * categorical palette by position.
 */
export function chartFromRows(
  rows: Row[],
  component: ChartComponent,
  measure: ModelMeasure,
): ResolvedChart {
  const order = component.order ?? [];
  const rank = (label: string): number => {
    const index = order.indexOf(label);
    return index === -1 ? order.length : index;
  };
  const sorted = rows
    .map((row, index) => ({
      label: row.label === null || row.label === undefined ? "Onbekend" : String(row.label),
      value: toNumber(row.value),
      index,
    }))
    .sort((a, b) => rank(a.label) - rank(b.label) || a.index - b.index);

  const data: ChartDatum[] = sorted.map((entry, position) => ({
    label: entry.label,
    value: entry.value,
    color: component.colors?.[entry.label] ?? CHART_COLORS[position % CHART_COLORS.length],
  }));

  const config: ChartConfig = {
    id: component.measure,
    title: component.title,
    type: component.type,
    data: { groupBy: component.groupBy, value: measure.expression },
    aggregation: "sum",
    format: component.format ?? measure.format,
  };
  return { config, data, total: data.reduce((sum, datum) => sum + datum.value, 0) };
}
