# Dashboard library evaluation: DuckDB-Wasm beside MapLibre

**Status:** implemented as a first version, 2026-11-29 (see *Implementation notes* at the end). Evaluation written 2026-11-28.
**Question:** which client-side library should provide the dashboard components (tables, graphs, charts) on top of the DuckDB-Wasm engine the dashboard already uses, so that:
- a dashboard is **composed from JSON**, the way the map is composed from `layers.json` and `navigation.json`,
- the components read parquet directly,
- the map can link to them?

**Answer:** **Mosaic** (`@uwdata/vgplot`, `mosaic-core`, `mosaic-inputs`, `mosaic-spec`, version 0.35.1, BSD-3-Clause), connected to the existing DuckDB instance.
- Mosaic already has a declarative **JSON spec format** (`@uwdata/mosaic-spec`: `parseSpec` and then `astToDOM`). Each chart component in our dashboard JSON can be a Mosaic spec fragment.
- Our own layer stays thin: the layout tree, the component library, the selections and the map link (§4).
- Everything else is either React-only, a site generator, or a second data engine.

This builds on [dashboard-capabilities.md](dashboard-capabilities.md). Its locked decisions in §1 still stand: DuckDB-Wasm is the engine and Perspective is rejected. So do its lazy-loading rules in §4. This document adds a component layer above that engine. It does not replace the engine.

## 1. Where we are

- **Engine:** [duckdb-engine.ts](../src/dashboard/duckdb-engine.ts).
  - It holds a promise-memoized `AsyncDuckDB` and is reached only through `await import()`.
  - `registerTables` creates a view per semantic-model table, each a `read_parquet(url)` over HTTP range requests.
  - Results are converted to plain JSON rows (`QueryRow`), because the package's bundled apache-arrow conflicts with the app's copy.
- **Queries:** [query-builder.ts](../src/dashboard/query-builder.ts) turns measure and dimension ids into SQL. It resolves joins by breadth-first search over relationships.
- **Components:** hand-built D3 SVG charts in `src/components/charts/` (Donut, Bar, Line, StatCard), laid out by [DashboardGrid.tsx](../src/components/dashboard/DashboardGrid.tsx) from JSON (`columns` and `span`).
- **Gaps this evaluation targets:**
  1. **No table component.**
  2. **Flat composition.** The JSON layout is one grid of `chart`, `statistic` and `text` widgets ([layout-config.ts](../src/dashboard/layout-config.ts)). It has no nesting, no sections or tabs, no tables and no inputs. The map side composes richer structures from JSON: `navigation.json` is a nested tree of groups that reference layer ids, and the layers themselves are defined in `layers.json`.
  3. **No linking.** Dashboard charts don't filter each other. The map's area filter and box filter ([area-filter.ts](../src/layers/area-filter.ts), [box-filter.ts](../src/layers/box-filter.ts)) don't feed the DuckDB queries, and the dashboard doesn't highlight the map. The only link is click-to-compare in complementary mode.

## 2. Hard filters

A candidate must pass all of these:

| # | Filter | Why |
|---|---|---|
| F1 | Works without React, through plain DOM or Solid | The app is SolidJS 1.9. A React island means a second runtime and a second reactivity model. |
| F2 | Runs on **our** DuckDB-Wasm instance | One engine, one copy of the wasm (about 74 MB raw across both bundles), and one set of registered views. |
| F3 | Reads parquet directly in the browser | No server. Parquet URLs come from the semantic model. |
| F4 | Can be lazy-loaded, never in the map bundle | Rules in `dashboard-capabilities.md` §4. |
| F5 | Has an API for a map link: accepts external predicates and emits selections | Linking the map and the dashboard is the point of combining them. |
| F6 | **Composable from JSON**: placement, chart definitions, tables, inputs and linking all declared in config, with no project-specific code | Same principle as the map: content comes from runtime JSON, not from code (AGENTS.md). The components are code; their placement and setup are config. |

## 3. Candidates

| Candidate | Engine | Parquet | Charts / tables | F1 Solid | F2 own DuckDB | F5 map link | Verdict |
|---|---|---|---|---|---|---|---|
| **Mosaic** (vgplot, inputs, spec) | DuckDB (wasm, server or socket connector) | yes, via DuckDB | Observable Plot grammar; `vg.table`; menu, search and slider inputs; **JSON/YAML spec** | ✅ outputs DOM elements | ✅ `wasmConnector({ duckdb, connection })` | ✅ `Selection` plus custom `MosaicClient` | **Recommended** |
| **SQLRooms** (Foursquare / OpenJS) | DuckDB-Wasm | yes | data table, SQL editor, Mosaic and deck.gl panels | ❌ React with zustand | partial; it owns its store | ✅ (deck.gl + Mosaic example) | Rejected (React-only); good source of patterns |
| **Evidence.dev** | DuckDB-Wasm over build-time parquet | yes | SQL plus Markdown pages | ❌ Svelte site generator | ❌ | ❌ | Rejected: a site generator, not a library |
| **Observable Framework** | DuckDB-Wasm (`DuckDBClient`) | yes | Plot, Mosaic, Vega-Lite | ❌ site generator | ❌ | ❌ | Rejected as a host; confirms the architecture |
| **Perspective** (FINOS) | its own C++/wasm engine | via Arrow | data grid and D3FC charts | ✅ web components | ❌ second engine | limited | Rejected again (see §1 of the capabilities plan) |
| **Chart library plus our query builder** (ECharts, Observable Plot or uPlot; TanStack Table for Solid) | our DuckDB | yes | whatever we build | ✅ | ✅ | we build it | Fallback |
| **maplibre-gl-duckdb, GeoLibre** (opengeos) | DuckDB-Wasm | yes (GeoParquet) | GeoLibre: attribute table and charts panel | ✅ / app | ❌ | map-centric | Reference only; low maturity |

### Why Mosaic

- **Declarative by design.** `@uwdata/mosaic-spec` reads a Mosaic app from JSON.
  - A spec can contain `params` (selections such as `{ "select": "crossfilter" }`), `plot` (an array of marks, interactors and legends), `input`, `hconcat`/`vconcat` and `data`.
  - Selections are referenced as `"$name"`, for example `"filterBy": "$brush"`.
  - `astToDOM(parseSpec(spec), { api, params })` returns `{ element, params }`. The `params` option takes a `Map` of live selections that is **shared across specs**. So several chart components, each defined separately in our JSON, can link to one another and to the map.
  - None of the other candidates has a declarative format that works without a framework.
- **No framework dependency.** Every vgplot view and input is a plain `HTMLElement`, so a Solid component mounts it in a `ref` and removes it in `onCleanup`. No React and no second reactivity system.
- **Runs on our engine.** `wasmConnector` takes an existing DuckDB-Wasm instance and connection (`duckdb` and `connection` options). Our engine's bundle selection, CSP-safe `?url` assets and registered semantic-model views carry over unchanged.
- **Our version line.** `@uwdata/mosaic-core@0.35.1` depends on `@duckdb/duckdb-wasm` **1.33.1-dev114.0**, an exact pin. Our range `^1.33.1-dev57.0` admits that version, so npm can install a single copy, provided we bump to it.
- **No apache-arrow conflict.** Mosaic decodes results with `@uwdata/flechette`, not apache-arrow, so the conflict that forced JSON rows does not come back.
- **Has a table.** `vg.table({ from, columns, format, align, width, height, filterBy, as })` is a sortable, scrollable table that loads rows on demand from DuckDB, 100 rows per batch by default.
  - `filterBy` makes the table respond to selections.
  - `as` publishes the selected row as a clause.
  - The docs list no pagination option; on-demand scrolling replaces it.
- **Linking happens in SQL.**
  - A `Selection` (`single`, `union`, `intersect` or `crossfilter`) collects *clauses*, each with a `source`, `predicate`, `value` and optional `meta`.
  - Every client that is filtered by the selection re-queries DuckDB with the combined predicate, so filtering a million rows never touches JavaScript arrays.
  - Calling `selection.update(clause)` from code is how an external source, such as the map, joins in. A new clause replaces any earlier clause from the same `source`.
- **Its own query API is small.** A custom `MosaicClient` implements `query(filter)` and `queryResult(data)`, optionally `fields()` and `fieldInfo()`, and is registered with `coordinator.connect(client)`. This is the hook for the map link.
- **Print stays vector.** Plot renders SVG, so the existing `window.print()` and `PrintLayout` path keeps working.

## 4. Recommended architecture: dashboards composed from JSON

### 4.1 Same composition model as the map

The map is composed from two kinds of config:
- a **library of definitions**: `layers.json`, where each layer has an id and its rendering;
- a **composition tree**: `navigation.json`, nested groups with `label`, `icon`, `color` and `children` that reference layer ids.

The dashboard should use the same split:

| Map | Dashboard | Holds |
|---|---|---|
| `layers.json` | **component library** (`components` block) | Each component by id: its kind and its setup, such as a Mosaic plot spec, table columns or input options |
| `navigation.json` | **layout tree** (`layout` block) | Nested `row` / `column` / `section` / `tabs` nodes with `label`, `icon` and `span`, whose leaves reference component ids |
| `filter.json` (gebiedsfilter) | **selections plus map link** (`selections`, `mapLink`) | Named cross-filter selections and how each one binds to the map's area filter, box filter or clicks |
| `dashboard_semantic_model.json` | *(unchanged)* | Tables with parquet URLs, relationships and measures. This stays the **only place that names parquet URLs**. |

Two consequences:
- A component can be reused in several places, in the standalone, complementary and export layouts, just as a layer can appear in more than one navigation group.
- The existing config machinery carries over unchanged: the per-project overlay, the `variants` subdirectories, and the warn-and-drop validation through `loadConfig`.

### 4.2 Illustrative shape (`dashboard_standalone.json`)

```jsonc
{
  "title": "Wonen en zorg",
  "selections": {
    "gebied": { "select": "crossfilter" },          // Mosaic selection, referenced as "$gebied"
    "leeftijd": { "select": "crossfilter" }
  },
  "mapLink": [
    { "selection": "gebied", "source": "areaFilter", "column": "gm_code" },   // map → dashboard
    { "selection": "gebied", "target": "highlight", "layer": "gemeenten", "key": "gm_code" } // dashboard → map
  ],
  "components": {
    "inwoners":  { "kind": "statistic", "measure": "inwoners" },
    "leeftijd_hist": {
      "kind": "plot",
      "title": "Leeftijdsopbouw",
      "spec": {                                      // a Mosaic spec fragment, passed to parseSpec
        "plot": [
          { "mark": "rectY", "data": { "from": "kerncijfers_buurt", "filterBy": "$gebied" },
            "x": { "bin": "leeftijd" }, "y": { "count": null } },
          { "select": "intervalX", "as": "$leeftijd" }
        ],
        "height": 220
      }
    },
    "buurten_tabel": {
      "kind": "table",
      "from": "kerncijfers_buurt",
      "columns": ["bu_naam", "aantal_inwoners", "pct_65plus"],
      "format": { "pct_65plus": "percent" },
      "filterBy": "gebied"
    },
    "gemeente_menu": { "kind": "input", "input": "menu", "from": "gemeente", "column": "gm_naam", "as": "gebied" },
    "toelichting":   { "kind": "text", "body": "Bron: CBS kerncijfers 2026" }
  },
  "layout": [
    { "type": "row", "children": ["gemeente_menu", "inwoners"] },
    { "type": "section", "label": "Bevolking", "icon": "groups", "children": [
      { "type": "row", "children": [ { "ref": "leeftijd_hist", "span": 2 }, "buurten_tabel" ] }
    ] },
    { "type": "tabs", "children": [
      { "label": "Toelichting", "children": ["toelichting"] }
    ] }
  ]
}
```

This is a sketch of the idea, not a finished schema. The field names get settled in a spec.

### 4.3 Runtime pieces

```mermaid
flowchart LR
    subgraph cfg["runtime JSON (configs/&lt;slug&gt;/…)"]
      sm["dashboard_semantic_model.json<br/>tables · parquet URLs · measures"]
      dj["dashboard_*.json<br/>selections · mapLink · components · layout"]
    end
    subgraph lazy["lazy chunk (await import)"]
      eng["duckdb-engine.ts<br/>AsyncDuckDB + views"] --> coord["Mosaic coordinator<br/>wasmConnector({duckdb, connection})"]
      reg["selection registry<br/>Map&lt;name, Selection&gt;"]
      rend["layout renderer<br/>(Solid: row / section / tabs)"] --> comp["component renderers<br/>plot → parseSpec + astToDOM<br/>table → vg.table · input → vg.menu…<br/>statistic / text → existing"]
      comp <--> reg
      msc["MapSelectionClient<br/>(MosaicClient)"] <--> reg
      coord --> comp
    end
    sm --> eng
    dj --> rend
    dj --> reg
    map["MapLibre<br/>area filter · box filter · click"] <--> msc
```

1. **One engine, one coordinator.**
   - `duckdb-engine.ts` stays the only module that touches `@duckdb/duckdb-wasm` (rule 1).
   - It gains one export that builds the Mosaic connector from its own `db` and `connection`. `mosaic-core` imports duckdb-wasm internally, so every Mosaic module must also be reached only through `await import()` (rule 2 widens to cover Mosaic).
   - Never call `wasmConnector()` without arguments. It would start a second instance and fetch bundles from jsDelivr, which breaks under a CSP or offline.
2. **Data stays in the semantic model.**
   - Component specs refer to **view names** (`"from": "kerncijfers_buurt"`) that `registerTables` has already created.
   - The validator **drops** any Mosaic `data` block that declares a `file`, with a warning. Otherwise parquet URLs would leak into a second config file, and `withTableUrls` (the Power BI `dashboard-reload`) would stop covering them.
3. **Selection registry.**
   - The `selections` block is turned into one `Map<string, Selection>` per dashboard page.
   - Every `astToDOM` call receives that same map (`params`), and so do tables, inputs and the map client. That shared map is what links components that are defined separately.
   - An undefined `$name` in a spec silently becomes a new intersect selection in Mosaic. The validator should reject names that are not declared, so a typo cannot silently break linking.
4. **Renderers.**
   - A small Solid layout renderer walks the `layout` tree, using CSS grid with `span` as `DashboardGrid` does today.
   - Each leaf is resolved to a component renderer by `kind`: `plot` uses `parseSpec` and `astToDOM`, `table` uses `vg.table`, and `input` uses `vg.menu`, `vg.search` or `vg.slider`. `statistic` and `text` keep the existing `StatCard` and text paths, and the existing `chart` kind (the `charts.json` ref) keeps working.
   - Mosaic elements mount through a `ref` and are disconnected in `onCleanup`.
   - Follow the silent-failure rules in [code-standards.md](../docs/code-standards.md): never destructure props, and read every reactive input before an early return.
5. **Map link (`mapLink`).** The `MapSelectionClient` is generic code. Each project configures which store feeds which selection, and which layer it highlights, in `mapLink`:
   - `source: "areaFilter" | "boxFilter" | "click"` (map → dashboard): an effect reads the store and calls `selection.update({ source: client, predicate })`.
     - The area predicate reuses the CBS code-prefix rule (`digitsMatch` in `area-filter.ts`) that `query-builder.ts` already expresses as SQL `LIKE`.
     - The box predicate is a bounding-box test on x and y columns.
   - `target: "highlight" | "filter"` (dashboard → map): the client is `filterBy` the selection. Its `query(filter)` selects the matching keys, and `queryResult` applies them as feature-state (as [use-compare-selection.ts](../src/hooks/use-compare-selection.ts) does for compare slots) or as a `setFilter` expression on the named layer.
   - A loop guard skips clauses whose `source` is the client itself.
6. **Validation.** Follow the same approach as the existing config modules: a typed `validate*` function plus a `load*` that caches at module level, never throws, and drops invalid components or layout nodes with a `console.warn`.
   - Mosaic publishes TypeScript types for its spec but no JSON Schema. Our validator checks the envelope (kind, refs, selection names, view names), and `parseSpec` errors inside one component drop only that component, which shows as "unavailable" just like `resolve-widgets.ts` does today.
7. **Styling.** Map the app's design tokens onto Plot's `style` and colour scales through `plotDefaults`. Use ColorBrewer schemes to match the map, and Dutch number formatting (`nl-NL`). Named formats such as `"percent"` resolve in our code, so the JSON never contains format functions.
8. **Existing D3 charts.** Keep them for the map's analytics panel, which runs on parquet-wasm and not DuckDB. In the dashboard, `kind: "chart"` stays available next to `kind: "plot"`, and whether to retire it is decided after a spike.

## 5. Risks and open points

| Risk | Mitigation |
|---|---|
| Mosaic is pre-1.0 (0.35.x) and APIs move between minor versions | Pin the exact version, keep all Mosaic use behind the component renderers, and keep the fallback (chart library plus our query builder) available |
| **Mosaic spec fragments in project JSON tie configs to Mosaic's spec format.** A breaking change in the spec means migrating every project's `plot` components. | Our envelope (`components`, `layout`, `selections`, `mapLink`) is ours and stable; only the `spec` inside `kind: "plot"` is Mosaic's. Write a version check into the loader, and keep a small set of tested example specs in `public/` as a regression fixture. |
| Mosaic `data` blocks can declare `file` URLs, bypassing the semantic model | The validator drops them (§4.3 item 2) |
| An undeclared `$name` silently creates a new selection | The validator rejects names not declared in `selections` |
| Mosaic publishes TypeScript types but no JSON Schema, so config authors get no editor validation | Optionally generate a JSON Schema from the spec types later; the runtime warnings remain the contract |
| Bundle size: vgplot brings Observable Plot, D3 modules, mosaic-sql and flechette | About 187 KB brotli for Mosaic, on top of about 5.5 MB brotli for DuckDB (§5a). All of it lands in the lazy chunk next to `vendor-duckdb` and never in the map bundle. Add it to `manualChunks`. |
| `mosaic-core` pins duckdb-wasm exactly (1.33.1-dev114.0) | Bump our dependency to the same version so one copy ships, and check with `npm ls @duckdb/duckdb-wasm` |
| A second duckdb-wasm entry point (`mosaic-core`) could break rule 1 | Import Mosaic only inside the lazy chunk, and extend the laziness build assertion from §10 of the capabilities plan to Mosaic |
| DuckDB-Wasm runs single-threaded and needs CORS and range requests for parquet | Already accepted in the capabilities plan. Keep tables pre-aggregated per CBS level. |
| Cold start: wasm init, then parquet fetch, then the first query, one after another | Initialize the coordinator when the dashboard opens, not on page load, and show a Dutch loading state off a signal (rule 4: no `<Suspense>`) |
| Two chart idioms in the codebase (D3 and Plot) | Accepted until the spike decides |
| No pagination in `vg.table` | Scrolling loads rows on demand. If paging is needed, write a small custom `MosaicClient` table. |

## 5a. Wire size

**Method** (measured 2026-11-29):
- Local `node_modules` files (`@duckdb/duckdb-wasm` 1.33.1-dev57.0), compressed at `brotli -q 11` and `gzip -9`, the same levels as `precompressDist`.
- Mosaic 0.35.1 measured as esm.sh's self-contained, minified bundles, with `@duckdb/duckdb-wasm` left out.
- Extension sizes as served by `extensions.duckdb.org`.

Each browser downloads **one** DuckDB bundle. Modern browsers get the eh bundle; the mvp bundle is a fallback for old browsers.

| Part | Raw | gzip | **brotli** | Notes |
|---|---|---|---|---|
| `duckdb-eh.wasm` | 35.9 MB | 8.06 MB | **5.32 MB** | Parquet reader built in (`parquet_metadata` and `parquet_schema` are in the binary); no extension needed |
| `duckdb-browser-eh.worker.js` | 773 KB | 188 KB | **156 KB** | |
| `duckdb-browser.mjs` (driver) | 32 KB | 8 KB | **7 KB** | |
| apache-arrow 17 (DuckDB's own nested copy; the app uses 21.2) | 209 KB | – | **41 KB** | Rides along in `vendor-duckdb` |
| **Mosaic**: `mosaic-spec` bundle (vgplot, core, plot, inputs, sql, flechette, Observable Plot, D3) | 662 KB | 222 KB | **187 KB** | vgplot alone is 181 KB, so the JSON spec parser adds about 6 KB |
| **Total, eh path** | ≈ 37.6 MB | ≈ 8.5 MB | **≈ 5.7 MB** | DuckDB ≈ 96%, Mosaic ≈ 3% |
| mvp fallback (instead of eh) | 41.3 MB | 9.18 MB | 5.99 MB + 160 KB worker | |
| *Optional:* `spatial` extension (v1.4.1, wasm_eh) | 23.5 MB | – | ≈ 4.4 MB as served | Only for `ST_*` geometry; must be self-hosted to stay fully client-side |
| *For comparison:* parquet-wasm (map path, already shipped) | 4.6 MB | – | 714 KB | |

- **One-time and lazy.** The cost is paid when the dashboard first opens, never on map load (rules 1 and 2 in §4 of the capabilities plan). Hashed asset names allow `Cache-Control: immutable`, so later visits download nothing.
- **Data comes on top.** Parquet is read with HTTP range requests: per table, the footer plus only the column chunks a query touches. That cost depends on the semantic model, not on the library.
- **Possible savings.** Align our duckdb-wasm pin with Mosaic's version (1.33.1-dev114.0) so only one copy ships. Vite dedupes the D3 modules Mosaic shares with the app, but that saves only kilobytes.
- **Device cost.** About 36 MB of wasm is compiled in the browser, which is noticeable on low-end phones. Cold start is wasm compile, then parquet footer fetches, then the first query.

### Can DuckDB's parquet reader replace parquet-wasm?

**Technically possible, but not worth it.** Parquet support does ship twice (DuckDB's reader is compiled into its wasm core and cannot be split out), but the two copies serve different load paths.

- **Every map visitor pays more.** parquet-wasm (714 KB brotli) loads **with the map**:
  - it streams geoarrow layers ([parquet-loader.ts](../src/layers/parquet-loader.ts));
  - `use-area-filter` loads every filter level at startup;
  - the study area and the `attributeSource` sidecars use it;
  - [parquet-row.ts](../src/layers/parquet-row.ts) reads single rows.

  Replacing it with DuckDB moves about 5.5 MB brotli, and about 36 MB of wasm to compile, onto the map's first load. That is +4.8 MB for every visitor, to save 714 KB for the visitors who also open the dashboard. It also breaks rules 1 and 2 of the capabilities plan.
- **Geometry is a risk.** The map reads GeoArrow-encoded geometry with no conversion. Through DuckDB, the geometry would come back as BLOB or need the spatial extension (+4.4 MB). It would then have to cross DuckDB's Arrow 17 into the app's Arrow 21.
- **Progressive rendering may be lost.** DuckDB returns query results, not the progressive record-batch stream deck.gl renders from today.
- **The reverse doesn't work either.** Mosaic and the semantic model need SQL with joins, which parquet-wasm does not offer (capabilities plan §1).

**The duplicate worth removing is apache-arrow.**
- DuckDB ships its own nested apache-arrow 17 (41 KB brotli) next to the app's 21.2.
- An npm `overrides` entry, `"@duckdb/duckdb-wasm": { "apache-arrow": "$apache-arrow" }`, could make DuckDB use the app's copy. That saves about 41 KB on the dashboard path.
- If that works, `duckdb-engine.ts` could return Arrow tables instead of JSON rows ([duckdb-engine.ts:27-35](../src/dashboard/duckdb-engine.ts#L27-L35)).
- It is only safe if duckdb-wasm's Arrow usage still works on 21.x, so verify it in the spike (§6). Mosaic decodes with flechette and is not affected either way.

**New domain terms**, to add to `CONTEXT.md` if this goes ahead:
- *selection*: a Mosaic cross-view filter state
- *clause*: one source's contribution to a selection
- *selection client*: a component that queries through, or contributes to, a selection; the map is one
- *dashboard component*: an entry in the `components` library, referenced by id from a layout tree (the dashboard counterpart of a *layer*)
- *layout node*: a `row`, `column`, `section` or `tabs` node in the dashboard layout tree (the counterpart of a navigation group)

## 6. Next step, if accepted

A spike with the `prototype` skill: a throwaway branch with no config changes. It would:
- render one hand-written `dashboard_standalone.json` in the §4.2 shape: a `plot` histogram, a `table`, a `menu` input, a nested `section` and one `mapLink` to the area filter;
- confirm that `astToDOM` with a shared `params` map links separately defined components, and that specs can query views registered by `registerTables` without a `data` file block;
- try the apache-arrow `overrides` entry (§5a): `npm ls apache-arrow` should show one copy, dashboard queries should return correct types, and `vendor-duckdb` should shrink;
- measure the lazy chunk size, the cold start to first chart, and the round trip from a map click to a dashboard update and back;
- check the result with `npm run build && npm run preview`, not dev alone.

Whether to go from the spike to a production plan is a separate decision.

## Sources

- Mosaic: [what is Mosaic](https://idl.uw.edu/mosaic/what-is-mosaic) · [core](https://idl.uw.edu/mosaic/core/) · [connectors (`wasmConnector`)](https://idl.uw.edu/mosaic/api/core/connectors) · [MosaicClient](https://idl.uw.edu/mosaic/api/core/client.html) · [Selection](https://idl.uw.edu/mosaic/api/core/selection.html) · [Table input](https://idl.uw.edu/mosaic/api/inputs/table.html) · [Coordinator](https://idl.uw.edu/mosaic/api/core/coordinator.html) · [Declarative spec](https://idl.uw.edu/mosaic/spec/) · [Spec format](https://idl.uw.edu/mosaic/api/spec/format.html) · [Spec parser and generators (`parseSpec`, `astToDOM`)](https://idl.uw.edu/mosaic/api/spec/parser-generators.html) · npm `@uwdata/mosaic-spec` 0.35.1 · [Using Mosaic and DuckDB-Wasm](https://idl.uw.edu/mosaic-framework-example/mosaic-duckdb-wasm) · [GitHub](https://github.com/uwdata/mosaic) · npm: `@uwdata/vgplot` and `@uwdata/mosaic-core` 0.35.1, BSD-3-Clause; `mosaic-core` depends on `@duckdb/duckdb-wasm` 1.33.1-dev114.0 and `@uwdata/flechette` ^2.8.1
- SQLRooms: [GitHub](https://github.com/Tarekk/sqlrooms) · [Foursquare introduces SQLRooms](https://foursquare.com/resources/blog/products/foursquare-introduces-sqlrooms/) · [deck.gl + Mosaic demo](https://github.com/fhk/sqlroomsdemo) · [`@sqlrooms/mosaic`](https://npmjs.com/package/@sqlrooms/mosaic) · npm `@sqlrooms/duckdb` 0.29.0 has peer `apache-arrow` 17.0.0
- Observable Framework: [DuckDB](https://observablehq.com/framework/lib/duckdb) · [Mosaic](https://observablehq.com/framework/lib/mosaic)
- Evidence: [MotherDuck glossary](https://motherduck.com/glossary/evidence/) · [A duck for your dashboard (DuckCon 5)](https://blobs.duckdb.org/events/duckcon5/robert-kosara-a-duck-for-your-dashboard.pdf)
- Perspective: [DuckDB as a data source, discussion #1664](https://github.com/finos/perspective/discussions/1664)
- Map + DuckDB: [maplibre-gl-duckdb](https://awesome.ecosyste.ms/projects/github.com%2Fopengeos%2Fmaplibre-gl-duckdb) · [GeoLibre](https://awesome.ecosyste.ms/projects/github.com%2Fopengeos%2FGeoLibre) · [Camptocamp: GeoParquet with DuckDB-Wasm](https://dev.to/fgravin/querying-overture-maps-geoparquet-directly-in-the-browser-with-duckdb-wasm-4jn4) · [Development Seed: spatial access lab](https://developmentseed.org/blog/2025-10-08-spatial-access-lab) · [DuckDB-Wasm docs](https://duckdb.org/docs/current/clients/wasm/overview) · [DuckDB-Wasm extensions](https://duckdb.org/docs/current/clients/wasm/extensions) · bundle measurements via [esm.sh](https://esm.sh) and [extensions.duckdb.org](https://extensions.duckdb.org)

## Implementation notes (2026-11-29)

The first version is built, and the "Mensen" Power BI page is ported as an example in
`configs/woonzorglimburg_ontwikkel/` (synthetic data). Where it differs from the plan above:

- **DuckDB bundle.** Aligning with Mosaic's pin moved `@duckdb/duckdb-wasm` to
  1.33.1-dev114.0. That release replaces the mvp/eh bundles with `base` and `threads`.
  - We ship only `base` (33.8 MB raw, **5.51 MB brotli**, worker 162 KB brotli). `threads`
    needs a cross-origin-isolated page.
  - A build now contains one DuckDB wasm instead of two, which roughly halves
    `precompress-dist`.
  - The §5a numbers for eh still hold within about 4%.
- **Mosaic chunk.** `vendor-mosaic` is 565 KB raw / 189 KB gzip.
  - The d3 modules the map's own charts use (`d3-scale`, `d3-shape` and their imports) go
    in a separate `vendor-d3` chunk.
  - Left unnamed, they followed Plot into `vendor-mosaic`, and `index.html` then
    *modulepreloaded* Mosaic and DuckDB on the map route. Now neither is preloaded.
  - DuckDB's nested apache-arrow 17 is matched before the `apache-arrow` rule, so it
    stays in `vendor-duckdb`.
- **`table` kind.** The `table` component is a grouped summary (our own client and
  markup), not `vg.table`. The Power BI page needs aggregated rows, and `vg.table`
  only lists a table's raw rows.
- **Share per year.** Mosaic does not treat a windowed SQL expression as an aggregate, so
  "each age group's share of its year" cannot be a `lineY` per group. The example uses
  one 100% stacked `areaY` (`offset: "normalize"`) instead, which shows the same
  information.
- **Unchanged:**
  - `dashboard_export.json` does not apply to component documents yet.
  - The complementary panel still uses the widget path.
  - Linking to the in-app MapLibre view (`mapLink`) is not built; the host
    postMessage selection feeds a selection through `bridge`.
- **Dev overlay.** The dev config overlay ignores `Range` headers. DuckDB is opened with
  `allowFullHTTPReads`, so it falls back to downloading the whole file.

