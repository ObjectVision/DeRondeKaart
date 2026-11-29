/**
 * The Mosaic client behind the dashboard component kinds that render through
 * the app's own components (`StatCard`, `ChartCard`, the summary table) rather
 * than through vgplot.
 *
 * Each client asks the coordinator for one aggregate query (`queries.ts`),
 * filtered by its selection, and hands the rows to a callback — the Solid
 * component owns the signal.
 */
import { MosaicClient, type Selection } from "@uwdata/mosaic-core";
import type { FilterExpr, Query } from "@uwdata/mosaic-sql";

import type { Row } from "@/dashboard/mosaic/results";

/** Mosaic hands results over as an Arrow-like table; components want rows. */
function toRows(data: unknown): Row[] {
  if (data && typeof (data as { toArray?: unknown }).toArray === "function") {
    return Array.from((data as { toArray: () => Iterable<Row> }).toArray());
  }
  return [];
}

/**
 * A client whose query is fixed apart from its selection filter, reporting
 * rows, failures and the pending state to callbacks.
 */
export class RowsClient extends MosaicClient {
  private readonly build: (filter: FilterExpr | null | undefined) => Query;
  private readonly onRows: (rows: Row[]) => void;
  private readonly onError: () => void;

  constructor(
    filterBy: Selection | undefined,
    build: (filter: FilterExpr | null | undefined) => Query,
    onRows: (rows: Row[]) => void,
    onError: () => void,
  ) {
    super(filterBy);
    this.build = build;
    this.onRows = onRows;
    this.onError = onError;
  }

  override query(filter?: FilterExpr | null): Query {
    return this.build(filter);
  }

  override queryResult(data: unknown): this {
    this.onRows(toRows(data));
    return this;
  }

  override queryError(error: unknown): this {
    console.error("dashboard: query failed", error);
    this.onError();
    return this;
  }
}
