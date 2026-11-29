/**
 * The Mosaic runtime for one dashboard page: a coordinator on the app's own
 * DuckDB instance, the vgplot API bound to it, and the page's named selections.
 *
 * **Reached only through `await import()`** — like `duckdb-engine.ts`, this
 * module (and every Mosaic package it pulls in) must stay off the map
 * application's entry graph. `@uwdata/mosaic-core` imports duckdb-wasm itself,
 * so plans/dashboard-capabilities.md §4 rules 1 and 2 cover Mosaic too.
 */
import { Coordinator, Selection, coordinator as setGlobalCoordinator, wasmConnector } from "@uwdata/mosaic-core";
import { createAPIContext } from "@uwdata/vgplot";

import { ensureDuckDb, registerTables } from "@/dashboard/duckdb-engine";
import type { DashboardSpec, SelectionKind } from "@/dashboard/dashboard-spec";
import type { SemanticModel } from "@/dashboard/semantic-model";

export type VgApi = ReturnType<typeof createAPIContext>;

export interface MosaicRuntime {
  coordinator: Coordinator;
  /** vgplot API bound to `coordinator`, for spec instantiation and inputs. */
  api: VgApi;
  /** The page's named selections; shared by every component on it. */
  selections: Map<string, Selection>;
  /** Point the views at new parquet URLs and re-query every component. */
  reload: (model: SemanticModel) => Promise<void>;
}

function makeSelection(kind: SelectionKind): Selection {
  switch (kind) {
    case "crossfilter":
      return Selection.crossfilter();
    case "single":
      return Selection.single();
    case "union":
      return Selection.union();
    default:
      return Selection.intersect();
  }
}

/** One fresh `Selection` per declared name. Exported for tests. */
export function buildSelections(spec: DashboardSpec): Map<string, Selection> {
  const selections = new Map<string, Selection>();
  for (const [name, kind] of spec.selections) {
    selections.set(name, makeSelection(kind));
  }
  return selections;
}

/**
 * Build the runtime: the shared engine, the model's tables registered as views,
 * and a coordinator querying through the same connection.
 *
 * A fresh `Coordinator` per runtime rather than Mosaic's lazily-created
 * default, so it is built on this engine's connection; it is then installed as
 * the global one for code paths that do not take a context. Pre-aggregation
 * stays off: the example tables are small, and its
 * materialized views would outlive a `dashboard-reload` that re-points the data.
 */
export async function createMosaicRuntime(
  spec: DashboardSpec,
  model: SemanticModel,
): Promise<MosaicRuntime> {
  const engine = await ensureDuckDb();
  await registerTables(engine, model);
  const { db, connection } = engine.handles();
  const coordinator = new Coordinator(wasmConnector({ duckdb: db, connection }), {
    preagg: { enabled: false },
    // The default console logger narrates every query at debug level; query
    // failures still surface through each client's queryError.
    logger: null,
  });
  // vgplot inputs and marks created without an explicit context fall back to
  // Mosaic's global coordinator; point that at this one too.
  setGlobalCoordinator(coordinator);
  const api = createAPIContext({ coordinator });

  return {
    coordinator,
    api,
    selections: buildSelections(spec),
    reload: async (next) => {
      await registerTables(engine, next);
      // Keep the clients, drop cached results, then let every client re-query.
      coordinator.clear({ clients: false, cache: true });
      for (const client of coordinator.clients) client.requestUpdate();
    },
  };
}
