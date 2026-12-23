# CONTEXT.md

Domain glossary for De Ronde kaart. One place to look up what a word means in
this codebase, and which spelling to use when naming something new.

This is deliberately *not* an architecture document — `docs/system-design.md`
covers how the parts fit together and `docs/functional-design.md` covers what
the app does for its users. Here each term gets a sentence or two and a pointer.

**Code, comments and docs are in English; user-facing strings are in Dutch.** So
several concepts have two names: the one you write in code and the one the user
reads. Both are listed, because using the Dutch word in code (or translating the
Dutch term afresh in each component) is how they drift apart.

## The map

**Side** — which of the two maps something refers to: `"left"` or `"right"`.
The type is `MapSideId` and the pair type is `MapSidePair<T>`; resolve one with
`forSide(pair, side)`. See `src/lib/map-side.ts`.

Two spellings persist deliberately and must not be "tidied":

- `"a"` / `"b"` is the **wire** format, in share-link URLs (`map=a`) and host
  `map-command` messages. Convert with `sideFromWire` / `sideToWire`; nothing
  else should spell it. Links already shared depend on it.
- `mapA` / `mapB` are the keys inside a stored **annotation snapshot**, which
  lives in Yjs documents that predate the left/right naming.

**Comparison mode** (Dutch: *vergelijkingsschuif*, the comparison slider) — both
maps shown at once with a draggable divider between them. It turns on by itself
once the right map holds a layer that counts as comparison content; a layer with
`excludeFromComparison` does not count. See `showMapRight` in `src/App.tsx` and
`docs/functional-design.md` §9.

> **Verschilkaart** is what the UI calls this to users — the name of the guide
> tab that explains it (`src/components/ui/map-attribution.tsx`). It is the same
> comparison mode, not a separate feature or a distinct kind of layer. Prefer
> *comparison mode* in code and *Verschilkaart* in Dutch user-facing text.

**Titlebar** — the optional bar above the map, with a logo at the left and a
centred title; `titlebar` in `map.json`, at the root or per variant. Not part of
the map **chrome** (the floating buttons and cards), which it pushes down.
`src/components/ui/Titlebar.tsx`.

**Basemap** — the background style, a whole MapLibre style rather than a layer.
Switching one wipes every source and layer on the map, which is why several
modules expose a `resync()` that re-adds their own.

## Layers

**Layer config** — one entry in `layers.json`: an id, a format, a source, and how
to style it. The catalogue, not the map. Type `LayerConfig` in
`src/layers/types.ts`.

**Layer entry** — a layer config that is *on* a map, held in one side's stack.
`LayerEntry` in `src/hooks/use-map-layers.ts`. The stack is bottom-to-top draw
order and is the single source of truth for z-order.

A config reaches a map only through the navigation tree, a share link, the study
area, the pick layer, or the dashboard's selection layers. Being in `layers.json`
puts nothing on screen.

**Rule** — one class of a layer's legend: a GeoStyler filter plus the symbolizer
to paint what matches. `geostyler.rules` in a layer config. Each rule becomes its
own native MapLibre layer, which is what lets the legend toggle classes
independently.

**Composite** — a layer whose config nests **child** configs, swapped by zoom so
one legend entry can be backed by several archives. Children are never layer
entries: they exist only as native sources on the map. Their synthesized ids end
in `__c<index>`.

**Timeseries** — a layer config with a `timeseries` block (`placeholder`,
`start`, `end`, `step`) whose `sourceLayer` (vector: one archive, a source
layer per step) or `source` (COG: one file per step) holds the placeholder, so a
year slider swaps which step is drawn. One layer entry, many steps.

**Bevolkingsprognose** (population forecast) — the WZW timeseries layers built
by `data/build-wzw-bevolkingsprognoses.py`: one PMTiles archive per region and
kind (`percentage`, `absoluut`, `huishoudens`), one source layer `Y<year>` per
step. Ids start with `bevprog_`.

**Dominante sociale klasse** — the WZW layer `wzw_dominante_sociale_klasse`: per
100 m cell the SCP social class most present there (12 classes), one national
archive built by `data/build-wzw-sociale-klasse.py`.

**Geschiktheid** (dwelling suitability) — the WZW layers `wzw_geschiktheid_*`
under "Woningvoorraad": per 100 m cell the share of dwellings that is
*nultrede* (step-free), *aanpasbaar* (adaptable) or *ongeschikt* (unsuitable)
for someone with limited mobility. Three layers on one national archive, built
by `data/build-wzw-geschiktheid.py`.

**Voorzieningen** — the WZW amenity layers (`wzw_vrz_*`): *locaties*, points of
one amenity type each, and *loopafstanden*, walking distance per 100 m cell to
the nearest one. Built by `data/build-wzw-voorzieningen.py`.

**Reliëf** (stijgingspercentage) — woonzorglimburg's slope layer
`stijgingspercentage_2026`: a composite showing terrain slope (*vlak*) below
zoom 13 and road slope (*weg*) from zoom 13, both from AHN4. Built by
`data/build-wzl-relief.py`.

**Format** — how a layer's data arrives: `mvt`, `pmtiles`, `cog`, `flatgeobuf`,
`geojson` (in-memory, pushed by an embedding host), or `composite`.
`docs/system-design.md` §5.

**Location info** (Dutch: *Locatie informatie*) — the modal a click opens when
it hits a layer whose `featureinfo.locationinfo` is set, instead of the
*Details* popup. The feature names one row of a parquet sidecar (by `row`), and
that row fills a tabbed template; other layers hit by the same click get a
*Op deze plek* tab, shown first and open by default. Not to be confused with *Kaartlaag informatie*, which is the
metainfo window. `src/components/ui/LocationInfoDialog.tsx`,
`data/locatieinfo/README.md`.

**Study area** (Dutch: *studiegebied*) — the boundary layer naming the region a
project covers, from `map.json`'s `studyarea`. A *variant* may name its own
(`studyarea` on the variant item), which then follows the active variant.
Loaded outside `useMapLayers` on its own channel, so it stays out of the legend,
picking and comparison.

**Pick layer** — an invisible layer, named by `map.json`'s `pickLayer`, whose
only job is to answer clicks. Absent from the legend and navigation, added by
`addPickLayer` to *both* maps. See `src/lib/pick-layer.ts`.

## Filtering and selection

**Gebiedsfilter** (area filter) — the cascading region filter: pick
municipalities, then districts, then neighbourhoods, each narrowing the next.
Configured in `filter.json`, where the levels are project-defined rather than
fixed. Named `areaFilter` in code, but *gebiedsfilter* is the word used in
comments and in conversation, so both appear. `src/layers/area-filter.ts`.

Every level holds a **set** of codes, not one: several areas can be selected at
the same level, and the filter then means *AND across levels, OR within a
level*. A host `filter` message may carry a single code/label or an array of
them per level (`src/hooks/use-host-filter.ts`); the landing page's selector
sends arrays. The sidebar's own dropdowns (`FilterSection`, shown only when
`map.json` sets `filterSection`) remain single-select.

**Combination** (Dutch: *Combinaties*) — a layer the user builds in-session by
scoring how many chosen classes each grid cell passes. Never in `layers.json`,
so it cannot be re-added by id alone: a share link carries the whole definition
in its `combi` param and the recipient recomputes the score grid. Still gone on
a plain reload without that link. Its metainfo is a Toelichting generated from
the definition, not a published fragment, and from there it is edited **in
place**: same id, same legend position. A combination can itself be a criterion
of another: its classes are then referenced by **score**, not label, and the
combinations built on it follow when it is edited (recomputed, sources first).
`src/layers/filter-layers.ts`,
`src/layers/filter-layer-url.ts`, `src/layers/combination-meta.ts`.

**Slot** — one of the (at most four) areas held side by side in the dashboard's
comparison panel. `src/layers/compare-slots.ts`.

## Configuration

**Project** — one deployment's content, a directory under `configs/<slug>/`
selected at build time with `VITE_CONFIG_PROJECT`. It overlays `public/`, and
replaces files whole rather than merging.

A project is also how a **protected staging deployment** is built. Reach for a
project, not a variant, whenever the two sets of content must not be equally
public — a variant cannot be access-controlled, because everything in a build is
served from one origin under paths anyone can request. woonzorglimburg's staging
works this way: the `woonzorglimburg_ontwikkel` project, served behind basic auth.
See `configs/README.md`.

**Variant** — several datasets shipped in one build and switched at runtime without
a reload: model years (2025 / 2026 / a comparison of the two) for startanalyse2026;
woonzorglimburg declares a single one, `versie_1_0`. Only `layers.json`
and `navigation.json` differ per variant; the rest stay shared, except that a
variant may override the boot flags `text_to_tool` / `speech_to_text` and the
initial `center` / `zoom` for the variant a page opens in. `src/config/variant.ts` and `configs/README.md`.

The hazard to know: **layer ids are reused between variants**. Anything keyed by
id holds a value that is *wrong*, not merely stale, once the variant changes, and
nothing errors — the map keeps working and shows the other year's answer. A cache
in that position registers itself with `registerVariantScopedCache`
(`src/config/variant-scope.ts`) so the switch clears it. Caches keyed by URL do
not, because a URL means the same document under either variant.

**Variant host** — an extra domain served by the same map site that opens its own
variant, e.g. `wonenenzorgopdekaart.derondekaart.nl`. Declared as `hosts` on the
variant item in `map.json`; consulted only when the URL has no `?variant=`, and
the address bar keeps the domain (no redirect). Not to be confused with a
**Host** below, which is an embedding page. `bootVariantId` in
`src/config/variant.ts`.

## Embedding and collaboration

**Host** — a page embedding the map in an iframe and driving it over
postMessage: layer commands, view changes, filter selections, variant switches,
and pushed `geojson` datasets. `src/hooks/use-url-commands.ts` and
`use-embed-data.ts`.

**Annotation** — a user-drawn circle, polygon or pin, with a stored **snapshot**
of the session (both maps' layers, hidden ids, gebiedsfilter selections, camera)
so opening one restores what its author was looking at.

**Room** — a collaborative annotation session, identified by a UUID carried in a
share link's `annot` parameter. Peers in a room see each other's annotations and
cursors live. `docs/system-design-collaboration.md`.

## Dashboard

**Standalone** dashboard — the map-less page at `?mode=dashboard`: charts, figures,
tables and inputs over the semantic model's parquet tables. MapLibre is not loaded.
**Complementary** dashboard — the mode where clicking areas puts them into
comparison slots and "meer informatie" opens a panel over them. `map.json`'s
`dashboard` selects `"off"`, `"standalone"`, `"complementary"` or `"both"`.

**Semantic model** — the dashboard's tables, relationships, measures and
dimensions, from `dashboard_semantic_model.json`. Queried through DuckDB-WASM.
The only place that names the dashboard's parquet URLs.

**Component document** — a `dashboard_standalone.json` with `components` and
`layout`, rendered by Mosaic. Composed from config the way the map is: the
**dashboard component** library is the counterpart of `layers.json`, the
**layout** tree the counterpart of `navigation.json`. The older format, a flat
**widget** grid (`widgets[]`), still renders through `resolve-widgets.ts`.

**Dashboard component** — one entry of a component document's `components`, by
id: a `statistic`, `chart`, `table`, `plot` (a Mosaic spec fragment), `input`
or `text`. `src/dashboard/dashboard-spec.ts`.

**Layout node** — a `row` (grid) or `section` (titled card) in a component
document's `layout`, whose leaves reference dashboard components by id.

**Selection** — a named cross-filter the components of one dashboard share
(Mosaic's `Selection`). Inputs write to it; components with `filterBy` narrow
to it. Written `"gebied"` in our keys and `"$gebied"` inside a plot spec.

**Clause** — one source's contribution to a selection: a menu's choice, a
brush, or the host's area selection fed in through `bridge`.

## Where the rest lives

- `docs/functional-design.md` — what the app does, from the user's side
- `docs/system-design.md` — architecture, module structure, the config system
- `docs/code-standards.md` — the coding conventions
- `configs/README.md` — the config overlay and variants in full
- `AGENTS.md` — the house rules every agent reads
