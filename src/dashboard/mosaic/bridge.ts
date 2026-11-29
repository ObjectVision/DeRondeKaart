/**
 * The host's area selection as a Mosaic selection clause.
 *
 * A host (Power BI, or a page embedding the dashboard) sets the selection with
 * a `dashboard-set` postMessage (`postmessage-bridge.ts` → `dashboard-state.ts`).
 * For a component document, that selection becomes one clause on the selection
 * named by `bridge` — so every component filtered by it narrows to the host's
 * areas, alongside whatever the dashboard's own inputs select.
 *
 * The predicate is the CBS code-prefix rule of `query-builder.ts`, so a
 * gemeente code selects its buurten exactly as in the widget dashboard.
 */
import type { SelectionClause } from "@uwdata/mosaic-core";
import { column, verbatim } from "@uwdata/mosaic-sql";

import type { DashboardSelection } from "@/dashboard/dashboard-state";
import { areaCondition } from "@/dashboard/query-builder";

/** The identity the host's clause is filed under; one per page. */
export interface BridgeSource {
  readonly name: "host-bridge";
}

export function createBridgeSource(): BridgeSource {
  return { name: "host-bridge" };
}

/**
 * The clause for a host selection, or `null` when there is nothing to filter on
 * (no selection, or no usable code) — the caller then removes the clause.
 */
export function bridgeClause(
  source: BridgeSource,
  selection: DashboardSelection | null,
): SelectionClause | null {
  if (!selection) return null;
  const condition = areaCondition({ kind: "area", column: selection.column, codes: selection.codes });
  if (!condition) return null;
  return {
    source,
    value: [...selection.codes],
    predicate: verbatim(condition),
    fields: [column(selection.column)],
  };
}
