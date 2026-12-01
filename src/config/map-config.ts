import type { ViewState } from "@/components/map/MapView";
import { isBasemapId } from "@/components/map/map-view-config";
import { loadConfig, clearConfigCache } from "@/config/load-config";
import { bootVariantId } from "@/config/variant";
import type { GeocodeProviderId } from "@/tools/geocode/types";
import { TOOL_NAMES, isToolName, type ToolName } from "@/tools/tool-names";

/** Absolute URLs of the on-device models, from `map.json`'s `modelUrls`. */
export interface ModelUrls {
  /** Needle 2 weights (`.cact`). */
  needleWeights?: string;
  /** Needle 2 WebAssembly binary. */
  needleWasm?: string;
  /** Needle 2 Emscripten glue (`.js`). */
  needleGlue?: string;
  /** Vosk Dutch model, as the `.tar.gz` vosk-browser's createModel() expects. */
  voskModel?: string;
}

/** Appearance of the marker dropped where the user clicks the map. */
export interface ClickMarkerConfig {
  /**
   * Render the marker at all. `false` disables it (clicks still open feature
   * info popups — only the dropped pin is suppressed). map.json can also use
   * the shorthand `"clickMarker": false`. Defaults to `true`.
   */
  enabled: boolean;
  /**
   * Either a Material Symbols icon **name** (e.g. "location_on") — resolved to
   * Google's hosted SVG — or a **path/URL** to a local SVG/PNG (e.g.
   * "/click-marker.svg"). See {@link resolveMarkerIconUrl}. Rendered as a tinted mask.
   */
  icon: string;
  /** Marker size in pixels. */
  size: number;
  /** Marker color as an [r, g, b, a] tuple (0–255). */
  color: [number, number, number, number];
  /**
   * Pixel offset applied to the rendered icon relative to the click point.
   * Positive X moves right, positive Y moves **down**. Use this to align the
   * icon's visual center with the mouse pointer (e.g. nudge `my_location` down).
   */
  offsetX: number;
  offsetY: number;
}

/**
 * Resolve a `clickMarker.icon` value to an image URL the IconLayer can fetch.
 *
 * - A path/URL (contains "/" or "://", or ends in .svg/.png) is used as-is.
 * - Anything else is treated as a Material Symbols (Outlined) icon name and
 *   resolved to Google's hosted SVG for that symbol — so map.json can say
 *   `"icon": "location_on"` with no asset file. Note this is the default
 *   (unfilled) weight; for a filled glyph, ship a local SVG and use its path.
 */
export function resolveMarkerIconUrl(icon: string): string {
  const isPathOrUrl =
    icon.includes("/") || /\.(svg|png)$/i.test(icon);
  if (isPathOrUrl) return icon;
  return `https://fonts.gstatic.com/s/i/short-term/release/materialsymbolsoutlined/${icon}/default/24px.svg`;
}

/**
 * Visibility of the individual map controls (search-tool and zoom +/-). These
 * work independently of the `searchbar`/`navigation` UI flags: even with the
 * navigation UI off, this card renders standalone (bottom-right) so an embedded
 * map can offer just search and/or zoom.
 */
export interface MapControlsConfig {
  /** Show the location-search tool. Defaults to `true`. */
  search: boolean;
  /** Show the zoom-in / zoom-out buttons. Defaults to `true`. */
  zoom: boolean;
  /**
   * ISO 3166-1 alpha-2 codes the location search is limited to, e.g. `["nl"]`.
   * Empty (the default) searches the whole world.
   *
   * Worth setting wherever a project covers one country: the search takes the
   * FIRST result, so an ambiguous name has no list to correct from. "Bergen"
   * answers with Bergen in Norway, though it is also a town in Noord-Holland
   * and another in Limburg.
   *
   * Applies to the `"nominatim"` provider only — see {@link
   * MapControlsConfig.searchProvider}.
   */
  searchCountries: string[];
  /**
   * A Solr filter query narrowing the location search, passed to PDOK verbatim
   * as `fq`, e.g. `"provincienaam:\"Limburg\""`. Empty (the default) searches
   * the whole country.
   *
   * The counterpart of {@link MapControlsConfig.searchCountries} one level down,
   * and it applies to the `"pdok"` provider ONLY — Nominatim takes no filter
   * query. A project covering one province or a few gemeenten wants this: PDOK
   * ranks "Bergen" as Bergen (L) first, but still offers Bergen (NH) and Bergen
   * op Zoom below it.
   *
   * Any indexed Locatieserver field works — `provincienaam`, `gemeentenaam`,
   * `woonplaatsnaam`, `gemeentecode`, `type` — with the usual Solr syntax:
   * `gemeentenaam:("Venlo" OR "Roermond")`.
   *
   * **This string is NOT validated, and cannot be.** Three ways it fails
   * silently, all of them with zero results and no error:
   *
   * - A value with a space or hyphen must be QUOTED. `provincienaam` is an
   *   analysed field, so bare `Noord-Holland` is tokenised and over-matches
   *   wildly — 46 656 hits against 9 787 for the quoted form.
   * - PDOK's spellings are its own: the northern province is `Fryslân`, and
   *   `"Friesland"` matches nothing.
   * - A field name PDOK does not index is simply never true.
   *
   * Verify a new filter against the API before shipping it. See
   * `configs/README.md`.
   */
  searchFilter: string;
  /**
   * Which geocoding backend the location search uses.
   *
   * - `"pdok"` — PDOK Locatieserver, the Dutch government's own. Ranks Dutch
   *   places and addresses authoritatively and can frame a gemeente's extent
   *   rather than dropping a pin at its centre. Netherlands only, so
   *   {@link MapControlsConfig.searchCountries} is ignored under it and
   *   {@link MapControlsConfig.searchFilter} narrows it instead.
   * - `"nominatim"` — OpenStreetMap. Worldwide, and the default, so a project
   *   that says nothing keeps searching exactly as it did.
   */
  searchProvider: GeocodeProviderId;
}

/**
 * map.json `dashboard` — which dashboard modes a project offers.
 *
 * One key rather than two booleans because the modes are a single editorial
 * choice per project, and the four names read in the config file without a
 * schema at hand.
 */
export type DashboardMode = "off" | "standalone" | "complementary" | "both";

/** Whether `?mode=dashboard` may boot the map-less dashboard. */
export function standaloneDashboardEnabled(mode: DashboardMode): boolean {
  return mode === "standalone" || mode === "both";
}

/** Whether the map app may offer area comparison ("meer informatie"). */
export function complementaryDashboardEnabled(mode: DashboardMode): boolean {
  return mode === "complementary" || mode === "both";
}

/** Server-editable initial-view configuration, loaded from `public/map.json`. */
/** One selectable config variant, e.g. a model year. */
export interface VariantItem {
  /** Directory name under the project config dir, e.g. "2026". */
  id: string;
  /** Dutch label for the host page to show. */
  label: string;
  /**
   * Overrides of map.json's `text_to_tool` / `speech_to_text` for this variant
   * (map.json keys; camelCase here). Undefined = the root value applies.
   *
   * Boot-time only: they decide which models load, so they follow the variant
   * the page OPENS in (`bootVariantId`). A runtime switch via `set-variant` or
   * a share link's hash does not re-evaluate them — a host that needs both
   * behaviours embeds each variant by its own URL, as the landing pages do.
   */
  textToTool?: boolean;
  speechToText?: boolean;
  /**
   * Hostnames that open this variant when the URL names none (`hosts` in
   * map.json, lowercased). Lets an extra domain served by the same site — e.g.
   * `wonenenzorgopdekaart.derondekaart.nl` — land on its own variant while the
   * address bar keeps that domain. `?variant=` still wins. See `bootVariantId`.
   */
  hosts?: string[];
  /**
   * Override of map.json's `studyarea` for this variant: the id of a layer in
   * THIS variant's layers.json. Undefined = the root value applies.
   *
   * Runtime, unlike `textToTool`: the study area follows the ACTIVE variant
   * (see `variantStudyArea`), because each variant's layers.json is its own
   * and a switch refetches it.
   */
  studyarea?: string;
  /**
   * Override of map.json's `pickLayer` for this variant: the id of a layer in
   * THIS variant's layers.json. Undefined = the root value applies.
   *
   * Runtime, like `studyarea`: a variant switch re-adds the pick layers (see
   * `onResetPickLayer`), and `variantPickLayer` hands them this variant's id.
   * Lets one variant answer clicks without the root `pickLayer` naming a layer
   * the other variants lack.
   */
  pickLayer?: string;
  /**
   * Overrides of map.json's `center` / `zoom` for this variant, so a variant
   * host can open on its own region. Undefined = the root value applies.
   *
   * Boot-time, like `textToTool`: the initial view is read once, for the
   * variant the page OPENS in (`bootVariantId`). A runtime switch leaves the
   * camera where it is, and a share link's `#zoom=&center=` still wins.
   */
  center?: [number, number];
  zoom?: number;
  /**
   * Override of map.json's `titlebar` for this variant. Replaces the root value
   * whole — no key-by-key merge — so a variant can also switch a root bar off
   * with `{ "active": false }`. Undefined = the root value applies.
   *
   * Runtime, like `studyarea`: the bar follows the ACTIVE variant (see
   * `variantTitlebar`), so it appears and disappears on a variant switch.
   */
  titlebar?: TitlebarConfig;
}

/**
 * The optional bar above the map (`titlebar` in map.json): a logo at the left
 * and a title centred on the full width. Rendered by `Titlebar` only when
 * `active` is true and at least one of `title` / `logo` is set.
 */
export interface TitlebarConfig {
  active: boolean;
  /** Text centred in the bar. */
  title?: string;
  /** Image URL, absolute or root-relative. */
  logo?: string;
}

/**
 * Optional runtime config variants. When present, `layers.json` and
 * `navigation.json` are fetched from `/<variant-id>/` instead of the site root,
 * and the host page can switch between them without reloading the app.
 * See `src/config/variant.ts`.
 */
export interface VariantsConfig {
  /** Variant selected when the URL names none. Defaults to the first item. */
  default?: string;
  items: VariantItem[];
}

export interface MapConfig {
  /** Map center as [longitude, latitude]. */
  center: [number, number];
  /** Initial zoom level. */
  zoom: number;
  /**
   * Optional set of config variants (e.g. model years 2025/2026) the project
   * ships side by side. Omitted for single-dataset projects, which keeps their
   * config fetches at the site root exactly as before.
   */
  variants?: VariantsConfig;
  /**
   * URL prefixes a `?config=` base must sit under for this deployment to honour
   * it. Empty (the default) refuses every `?config=`, which is what keeps a
   * deployment that has not opted in from loading a stranger's config.
   *
   * It is read from THIS origin's built map.json, never from a remote one — see
   * config-source.ts for why that distinction is the whole security model.
   */
  configSources: string[];
  /**
   * Optional id (from layers.json) of a layer that is always loaded and pinned
   * on top of every other layer — including the basemap labels — on both maps.
   */
  studyarea?: string;
  /**
   * Optional id (from layers.json) of a layer added to the left map at startup
   * purely so map clicks have something to hit — it answers the click and is
   * never seen. Used for the startanalyse2026 buurt layer, which makes the whole
   * country clickable without the user adding a layer first.
   *
   * The layer must be invisible through its `style.opacity`, NOT through the
   * legend's hide toggle: hiding sets `visibility: none`, which drops it from
   * `queryRenderedFeatures` and would silently stop the clicks working. Give it
   * `excludeFromLegend` so that toggle is out of reach.
   */
  pickLayer?: string;
  /**
   * Pick layer for the RIGHT map, when it must differ from the left one.
   *
   * Needed only where the two maps show different datasets and the pick layer
   * is one of them — the `2025_2026` variant, whose left map is 2025 and right
   * map 2026. Without this both maps would answer clicks from the same layer,
   * so the right map would display one year and report the other's attributes:
   * wrong, and silent about it.
   *
   * Omitted everywhere else, and then `pickLayer` serves both maps as before.
   */
  pickLayerRight?: string;
  /**
   * Optional bar above the map with a logo and a title. A variant item may
   * replace it (see `VariantItem.titlebar`); read it through `variantTitlebar`.
   */
  titlebar?: TitlebarConfig;
  /**
   * Whether a Google Street View panel opens on map click. Defaults to `false`
   * when omitted; set to `true` in map.json to enable it.
   */
  streetview?: boolean;
  /**
   * Whether the search bar (the "Zoek een kaartlaag…" input) is shown.
   * Defaults to `false` when omitted.
   */
  searchbar: boolean;
  /**
   * Whether the navigation controls (category row + zoom +/- controls) are
   * shown. Defaults to `false` when omitted.
   */
  navigation: boolean;
  /**
   * Id of the basemap a fresh session starts on (see BASEMAPS). Omitted or
   * unknown falls back to DEFAULT_BASEMAP_ID. A stored session choice wins over
   * this; a basemap in a share URL wins over both.
   */
  basemap?: string;
  /**
   * Whether the sidebar's Filter section is available. Only meaningful in
   * sidebar mode when `navigation` is true. Defaults to `true`. Set to `false`
   * to hide the Filter box (and its top-right toggle icon) entirely.
   */
  filterSection: boolean;
  /**
   * Whether the sidebar's Navigatie (Kaartlagen) section is available. Only
   * meaningful in sidebar mode when `navigation` is true. Defaults to `true`.
   * Set to `false` to hide the Navigatie box (and its top-right toggle icon).
   */
  navigationSection: boolean;
  /**
   * Whether the analytics ("Analyse & statistieken") panel is available:
   * clicking a chart-configured layer's name in the legend opens it. Defaults
   * to `true`.
   */
  chartsPanel: boolean;
  /**
   * Whether the "Delen" (share/export) feature is available: the share
   * toolbutton in the top-left toolbar and its dialog (share URL, circular
   * PNG export). Defaults to `true`.
   */
  share: boolean;
  /**
   * Whether the "Over de applicatie" window (Handleiding + Attributie) opens by
   * itself the first time someone loads the app. Defaults to `false`.
   *
   * "First time" is remembered permanently per browser, in localStorage — not
   * per session — so a returning visitor is not greeted again. Any close counts
   * as seen, including opening the window from its own toolbutton: someone who
   * found the guide unaided has still read it.
   *
   * Worth enabling for projects whose audience arrives once from a link and has
   * no reason to hunt for the help button. Such an audience usually needs the
   * subject explained before the controls are: with {@link contextPage} set the
   * window opens on Context rather than Handleiding.
   */
  showHelpOnFirstVisit: boolean;
  /**
   * URL of an HTML page introducing the subject — what this map is about and
   * why it exists — shown as a **Context** tab in the "Over de applicatie"
   * window, left of Handleiding. Omit it and no such tab appears.
   *
   * The page is fetched at runtime and injected as-is, so it must be a
   * *fragment* (no `<html>`/`<body>` wrapper), served with CORS open to this
   * origin.
   *
   * Every URL inside it — images above all — must be **absolute**. Injected
   * HTML resolves relative URLs against the document that receives it, not the
   * URL it was fetched from, so `src="figuur.png"` in a fragment hosted on a
   * data server is requested from the *app's* origin and 404s.
   *
   * Same treatment as a layer's `meta` fragments, and the same reasoning: the
   * text is editorial content that changes on its own schedule, so it lives
   * with the data rather than in a build.
   */
  contextPage?: string;
  /**
   * Whether the guide opens on its **Verschilkaart** tab the first time
   * comparison mode turns on. Defaults to `false`.
   *
   * Remembered permanently per browser, and separately from
   * {@link showHelpOnFirstVisit}: the two answer different questions ("has
   * this person seen the app" vs "has this person used the comparison
   * slider"), and sharing one flag would mean a project that greets visitors on
   * load could never also explain the slider.
   *
   * The point is timing. The Verschilkaart tab explains a draggable divider
   * that does not exist until a layer reaches the right map, so on first load
   * it describes something the user cannot see; on first use it is the answer
   * to what just appeared.
   */
  showVerschilkaartOnFirstUse: boolean;
  /**
   * Whether typed text in the search bar is resolved to a map tool call by the
   * on-device Needle model, instead of always being treated as a place name.
   * Defaults to `false`.
   *
   * The model is NOT downloaded on load: it is fetched lazily the first time
   * the user opens the search popover. Until it is ready — and whenever it
   * fails — typed text falls back to `zoom_to_location`, which is exactly the
   * behaviour this bar has always had.
   */
  textToTool: boolean;
  /**
   * Whether the search bar offers a microphone that transcribes Dutch speech
   * into the command box. Defaults to `false`. Requires {@link textToTool}:
   * transcription only produces text, which still needs a parser.
   *
   * Its model is downloaded only AFTER the Needle one has finished, so the two
   * never compete with each other or with the map.
   */
  speechToText: boolean;
  /**
   * Which tools the command bar may call. Omitted (or empty) means all of them.
   * Unknown names are dropped with a warning.
   */
  tools: ToolName[];
  /**
   * Where the on-device models are hosted, as absolute URLs.
   *
   * Configured rather than bundled: they are tens of megabytes, so they live on
   * the project's data host beside the tiles — the same place layer sources
   * come from — instead of in the repo. The host must answer byte-range
   * requests with CORS, which is what the chunked, idle-gated download needs;
   * `data.woonzorglimburg.nl` already does for its pmtiles.
   *
   * Absent means the feature stays off however the flags are set: without a URL
   * there is nothing to fetch.
   */
  modelUrls: ModelUrls;
  /**
   * Whether changing the area filter (Gemeente/Wijk/Buurt) flies the maps to
   * the selected areas (centroid + fitting zoom). Defaults to `true`.
   */
  filterFlyTo: boolean;
  /**
   * Whether the "Criteria combineren" feature is available: the `masked_transitions_add`
   * toolbutton and its dialog, plus the "Combinaties" theme appended to the
   * navigation tree. Defaults to `false` — only configs whose layers carry
   * `filterRaster` companions can combine anything.
   */
  combinations: boolean;
  /**
   * Which dashboard modes this project offers. Defaults to `"off"`.
   *
   * - `"standalone"` — `?mode=dashboard` boots the map-less dashboard.
   * - `"complementary"` — the map stays live and areas can be compared in it.
   * - `"both"` — either entry point works.
   *
   * Read through {@link standaloneDashboardEnabled} /
   * {@link complementaryDashboardEnabled} rather than compared by hand.
   */
  dashboard: DashboardMode;
  /**
   * Whether the annotation tool is available: the top-right toolbutton that
   * arms circle-drawing (with per-circle title/description + a snapshot of
   * filters/layers/camera) and, combined with `share`, collaborative
   * annotation sessions over the `/collab` WebSocket. Defaults to `false`.
   */
  annotations: boolean;
  /** Visibility of the search-tool / zoom controls. Both default to `true`. */
  mapControls: MapControlsConfig;
  /** Appearance of the on-click marker. Falls back to {@link DEFAULT_CLICK_MARKER}. */
  clickMarker: ClickMarkerConfig;
  /**
   * Pixel size of the UI-chrome toggle/header icons (legend collapse bar,
   * sidebar section toggles, navigation panel, legend header). Defaults to
   * {@link DEFAULT_CHROME_ICON_SIZE}. Read at runtime via {@link chromeIconSize}.
   */
  chromeIconSize: number;
  /**
   * CSS color of the UI-chrome button icons (map controls, plus the "active"
   * brand state of the section-toggle / area-select buttons). Any CSS color
   * string. Defaults to {@link DEFAULT_CHROME_ICON_COLOR}. Read at runtime via
   * {@link chromeIconColor}.
   */
  chromeIconColor: string;
  /**
   * Pixel size of the MAIN-level navigation icons — the sidebar's theme rows
   * and, in `top` mode, the category cards. Branch and leaf rows inside the
   * tree are not affected.
   *
   * `undefined` when the key is absent, which means "leave every call site at
   * its own default" rather than any one number — the two main-level sites
   * disagree (24 sidebar, 32 panel). Read at runtime via {@link navIconSize},
   * which takes that per-site default as its argument.
   *
   * Worth raising for configs whose icons are wide: the value is the icon's
   * height, so a 3:2 asset renders 1.5x as wide as it is tall.
   */
  navIconSize?: number;
  /**
   * When the Navigatie layer rows show an info button, directly left of the
   * on-map toggle, that opens the layer's metainfo dialog. Defaults to `"off"`.
   *
   * - `"off"` — no button.
   * - `"checked"` — only on rows whose layer is on the left or right map.
   * - `"always"` — on every row, so a layer's metainfo can be read before
   *   adding it.
   *
   * Rows whose layer has no `meta` in layers.json, and paired comparison rows,
   * never get one. Read at runtime via {@link layerInfoButton}.
   */
  layerInfoButton: LayerInfoButtonMode;
}

/** The `map.json` `layerInfoButton` states; see {@link MapConfig.layerInfoButton}. */
export type LayerInfoButtonMode = "off" | "checked" | "always";

/** Default pixel size of the UI-chrome toggle/header icons. */
const DEFAULT_CHROME_ICON_SIZE = 20;

/**
 * Module-level cache of the effective chrome icon size, set once by
 * {@link loadMapConfig}. UI-chrome components that don't receive the MapConfig
 * as a prop read it via {@link chromeIconSize}.
 */
let chromeIconSizeValue = DEFAULT_CHROME_ICON_SIZE;

/** Current UI-chrome icon size (px), configurable via `map.json`'s `chromeIconSize`. */
export function chromeIconSize(): number {
  return chromeIconSizeValue;
}

/** Default CSS color of the UI-chrome button icons. */
const DEFAULT_CHROME_ICON_COLOR = "#3E74A7";

/**
 * Module-level cache of the effective chrome icon color, set once by
 * {@link loadMapConfig}. UI-chrome components read it via {@link chromeIconColor}.
 */
let chromeIconColorValue = DEFAULT_CHROME_ICON_COLOR;

/** Current UI-chrome icon color, configurable via `map.json`'s `chromeIconColor`. */
export function chromeIconColor(): string {
  return chromeIconColorValue;
}

/**
 * Module-level cache of `mapControls.searchCountries`, set by
 * {@link loadMapConfig}. Read through {@link searchCountries}.
 *
 * A module read rather than a prop, matching the icon accessors above: the
 * location search uses this internally, so threading it through both
 * `<MapControls>` call sites in App.tsx would add plumbing no caller cares about.
 */
let searchCountriesValue: string[] = [];

/** Countries the location search is limited to; empty means the whole world. */
export function searchCountries(): readonly string[] {
  return searchCountriesValue;
}

/**
 * Module-level cache of `mapControls.searchFilter`, set by
 * {@link loadMapConfig}. Read through {@link searchFilter}.
 *
 * A module read for the same reason as {@link searchCountries} above — the pdok
 * provider reads it directly, and no component is involved.
 */
let searchFilterValue = "";

/** Solr `fq` narrowing the location search; empty means the whole country. */
export function searchFilter(): string {
  return searchFilterValue;
}

/**
 * Module-level cache of `mapControls.searchProvider`, set by
 * {@link loadMapConfig}. Read through {@link searchProvider}.
 *
 * A module read for the same reason as {@link searchCountries} above: the
 * geocoder picks its backend internally, and no component needs to know.
 */
let searchProviderValue: GeocodeProviderId = "nominatim";

/** The geocoding backend the location search uses. */
export function searchProvider(): GeocodeProviderId {
  return searchProviderValue;
}

/**
 * Module-level cache of the configured main-level nav icon size, set by
 * {@link loadMapConfig}. Stays `undefined` when `map.json` omits the key.
 */
let navIconSizeValue: number | undefined;

/**
 * Main-level navigation icon size (px) from `map.json`, or `fallback` when the
 * key is absent.
 *
 * Unlike {@link chromeIconSize} this takes the caller's own default rather than
 * owning one: the sidebar's theme rows use 24 and the top-mode category cards
 * use 32, so a single module-level default could not leave both untouched for
 * configs that never set the key.
 */
export function navIconSize(fallback: number): number {
  return navIconSizeValue ?? fallback;
}

/**
 * Module-level cache of `layerInfoButton`, set by {@link loadMapConfig}. Read
 * through {@link layerInfoButton}.
 *
 * A module read rather than a prop, like the icon accessors above: only the
 * sidebar's layer rows use it, and threading it through App.tsx would add
 * plumbing no caller in between cares about.
 */
let layerInfoButtonValue: LayerInfoButtonMode = "off";

/** When the Navigatie layer rows show their metainfo button. */
export function layerInfoButton(): LayerInfoButtonMode {
  return layerInfoButtonValue;
}

/** Default map controls: both search and zoom visible. */
export const DEFAULT_MAP_CONTROLS: MapControlsConfig = {
  search: true,
  zoom: true,
  // Unrestricted by default, so a project that says nothing keeps searching the
  // whole world exactly as before.
  searchCountries: [],
  // Likewise: no filter unless a project asks for one, so the pdok provider
  // keeps searching the whole country by default.
  searchFilter: "",
  // Same reasoning: the worldwide geocoder stays the default, and a project
  // opts in to the Dutch one. Both shipped configs do.
  searchProvider: "nominatim",
};

/** Default on-click marker: a purple pin at 40px, no offset. */
export const DEFAULT_CLICK_MARKER: ClickMarkerConfig = {
  enabled: true,
  icon: "/click-marker.svg",
  size: 40,
  color: [134, 59, 255, 255],
  offsetX: 0,
  offsetY: 0,
};

/** Fallback view, matching the hardcoded INITIAL_VIEW_STATE in MapView.tsx. */
const MAP_CONFIG_FILE = "map.json";

const DEFAULT_MAP_CONFIG: MapConfig = {
  center: [5.0, 52.0],
  zoom: 7,
  configSources: [],
  streetview: false,
  searchbar: false,
  navigation: false,
  filterSection: true,
  navigationSection: true,
  chartsPanel: true,
  share: true,
  showHelpOnFirstVisit: false,
  showVerschilkaartOnFirstUse: false,
  textToTool: false,
  speechToText: false,
  tools: [...TOOL_NAMES],
  modelUrls: {},
  filterFlyTo: true,
  combinations: false,
  dashboard: "off",
  annotations: false,
  mapControls: DEFAULT_MAP_CONTROLS,
  clickMarker: DEFAULT_CLICK_MARKER,
  chromeIconSize: DEFAULT_CHROME_ICON_SIZE,
  chromeIconColor: DEFAULT_CHROME_ICON_COLOR,
  layerInfoButton: "off",
};

const MIN_LAT = -85.05112878;
const MAX_LAT = 85.05112878;

function validateCenter(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const lng = Number(value[0]);
  const lat = Number(value[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < -180 || lng > 180 || lat < MIN_LAT || lat > MAX_LAT) return null;
  return [lng, lat];
}

function validateZoom(value: unknown): number | null {
  const z = Number(value);
  if (!Number.isFinite(z)) return null;
  return Math.max(0, Math.min(22, z));
}

/**
 * Validate `configSources`: the URL prefixes a `?config=` base may sit under.
 *
 * Entries are kept as written and canonicalised at match time
 * (config-source.ts), so an unusable one is reported where it is used rather
 * than silently dropped here — an operator who mistyped a prefix needs to see
 * that their allowlist did not take effect.
 *
 * Defaults to empty, which refuses every `?config=`. That default is the point:
 * remote configs are opt-in per deployment, because one can execute script on
 * this origin.
 */
export function validateConfigSources(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    console.warn(`map.json: invalid "configSources" ${JSON.stringify(value)}; ignoring`);
    return [];
  }
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw === "string" && raw.trim().length > 0) {
      const entry = raw.trim();
      if (!out.includes(entry)) out.push(entry);
    } else {
      console.warn(`map.json: invalid "configSources" entry ${JSON.stringify(raw)}; ignoring`);
    }
  }
  return out;
}

/**
 * Validate the optional `variants` block. Returns null (variants disabled) for
 * anything malformed, so a typo degrades to the single-dataset behaviour that
 * every project had before rather than breaking the boot.
 *
 * Ids become URL path segments, so they are restricted to characters that are
 * safe unescaped and cannot walk out of the project directory.
 */
const VARIANT_ID_RE = /^[A-Za-z0-9_-]+$/;

function validateVariants(value: unknown): VariantsConfig | null {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    console.warn(`map.json: invalid "variants" ${JSON.stringify(value)}; ignoring`);
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.items)) {
    console.warn('map.json: "variants" needs an "items" array; ignoring');
    return null;
  }

  const items: VariantItem[] = [];
  for (const entry of raw.items) {
    if (typeof entry !== "object" || entry === null) continue;
    const { id, label } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !VARIANT_ID_RE.test(id)) {
      console.warn(`map.json: invalid variant id ${JSON.stringify(id)}; skipping`);
      continue;
    }
    if (items.some((i) => i.id === id)) {
      console.warn(`map.json: duplicate variant id "${id}"; skipping`);
      continue;
    }
    const item: VariantItem = { id, label: typeof label === "string" && label ? label : id };
    const overrides = entry as Record<string, unknown>;
    const textToTool = variantFlag(overrides.text_to_tool, id, "text_to_tool");
    const speechToText = variantFlag(overrides.speech_to_text, id, "speech_to_text");
    if (textToTool !== undefined) item.textToTool = textToTool;
    if (speechToText !== undefined) item.speechToText = speechToText;
    const hosts = variantHosts(overrides.hosts, id, items);
    if (hosts.length > 0) item.hosts = hosts;
    const studyarea = variantLayerId(overrides.studyarea, id, "studyarea");
    if (studyarea !== undefined) item.studyarea = studyarea;
    const pickLayer = variantLayerId(overrides.pickLayer, id, "pickLayer");
    if (pickLayer !== undefined) item.pickLayer = pickLayer;
    if (overrides.center !== undefined) {
      const center = validateCenter(overrides.center);
      if (center) item.center = center;
      else console.warn(`map.json: variant "${id}" has invalid "center" ${JSON.stringify(overrides.center)}; ignoring`);
    }
    if (overrides.zoom !== undefined) {
      const zoom = validateZoom(overrides.zoom);
      if (zoom !== null) item.zoom = zoom;
      else console.warn(`map.json: variant "${id}" has invalid "zoom" ${JSON.stringify(overrides.zoom)}; ignoring`);
    }
    const titlebar = validateTitlebar(overrides.titlebar, `variant "${id}"`);
    if (titlebar) item.titlebar = titlebar;
    items.push(item);
  }

  if (items.length === 0) {
    console.warn('map.json: "variants" has no usable items; ignoring');
    return null;
  }

  let def = items[0].id;
  if (typeof raw.default === "string") {
    if (items.some((i) => i.id === raw.default)) {
      def = raw.default;
    } else {
      console.warn(
        `map.json: variants.default "${raw.default}" is not in items; using "${def}"`,
      );
    }
  }

  return { default: def, items };
}

const HOSTNAME_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * One variant's `hosts`: valid hostnames, lowercased. An entry another variant
 * already claimed is dropped with a warning — first one wins, so a hostname can
 * never be ambiguous about which variant it opens.
 */
function variantHosts(value: unknown, id: string, earlier: readonly VariantItem[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    console.warn(`map.json: variant "${id}" has invalid "hosts" ${JSON.stringify(value)}; ignoring`);
    return [];
  }
  const out: string[] = [];
  for (const raw of value) {
    const host = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!HOSTNAME_RE.test(host)) {
      console.warn(`map.json: variant "${id}" has invalid host ${JSON.stringify(raw)}; skipping`);
      continue;
    }
    const owner = earlier.find((item) => item.hosts?.includes(host));
    if (owner) {
      console.warn(`map.json: host "${host}" already opens variant "${owner.id}"; skipping`);
      continue;
    }
    if (!out.includes(host)) out.push(host);
  }
  return out;
}

/**
 * One variant's override of a boot flag: the boolean, or undefined when absent.
 * A non-boolean is warned about and ignored — the root value then applies,
 * which is the same degrade-don't-break rule as the rest of map.json.
 */
function variantFlag(value: unknown, id: string, key: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value;
  console.warn(`map.json: variant "${id}" has invalid "${key}" ${JSON.stringify(value)}; ignoring`);
  return undefined;
}

/**
 * One variant's override of a layer id (`studyarea`, `pickLayer`): a non-empty
 * string, or undefined when absent. Anything else is warned about and ignored.
 */
function variantLayerId(value: unknown, id: string, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && value.length > 0) return value;
  console.warn(`map.json: variant "${id}" has invalid "${key}" ${JSON.stringify(value)}; ignoring`);
  return undefined;
}

/**
 * A `titlebar` object (root or variant): `active` boolean (default false),
 * optional non-empty `title` / `logo` strings. A bad key is warned about and
 * dropped; a value that is not an object at all is ignored entirely.
 * `where` names the owner in warnings ("root", `variant "x"`).
 */
export function validateTitlebar(value: unknown, where: string): TitlebarConfig | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    console.warn(`map.json: ${where} has invalid "titlebar" ${JSON.stringify(value)}; ignoring`);
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const out: TitlebarConfig = { active: false };
  if (typeof raw.active === "boolean") out.active = raw.active;
  else if (raw.active !== undefined) {
    console.warn(`map.json: ${where} has invalid "titlebar.active" ${JSON.stringify(raw.active)}; using false`);
  }
  for (const key of ["title", "logo"] as const) {
    const v = raw[key];
    if (typeof v === "string" && v.trim().length > 0) out[key] = v.trim();
    else if (v !== undefined) {
      console.warn(`map.json: ${where} has invalid "titlebar.${key}" ${JSON.stringify(v)}; ignoring`);
    }
  }
  return out;
}

/** Coerce an [r,g,b] or [r,g,b,a] array of 0–255 ints into a color tuple. */
function validateColor(value: unknown): [number, number, number, number] | null {
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4)) return null;
  const ch = value.map((v) => Number(v));
  if (ch.some((v) => !Number.isFinite(v) || v < 0 || v > 255)) return null;
  const [r, g, b, a = 255] = ch;
  return [r, g, b, a];
}

/**
 * Validate the optional `clickMarker` block, falling back per-field to
 * {@link DEFAULT_CLICK_MARKER}. Never returns null — a missing/invalid block
 * yields the default so the marker always renders.
 */
function validateClickMarker(value: unknown): ClickMarkerConfig {
  if (value === undefined) return DEFAULT_CLICK_MARKER;
  // Shorthand: `"clickMarker": false` disables the marker entirely.
  if (value === false) return { ...DEFAULT_CLICK_MARKER, enabled: false };
  if (typeof value !== "object" || value === null) {
    console.warn(`map.json: invalid "clickMarker" ${JSON.stringify(value)}; using default`);
    return DEFAULT_CLICK_MARKER;
  }

  const obj = value as Record<string, unknown>;

  let enabled = DEFAULT_CLICK_MARKER.enabled;
  if (typeof obj.enabled === "boolean") {
    enabled = obj.enabled;
  } else if (obj.enabled !== undefined) {
    console.warn(`map.json: invalid clickMarker.enabled ${JSON.stringify(obj.enabled)}; using default`);
  }

  let icon = DEFAULT_CLICK_MARKER.icon;
  if (typeof obj.icon === "string" && obj.icon.length > 0) {
    icon = obj.icon;
  } else if (obj.icon !== undefined) {
    console.warn(`map.json: invalid clickMarker.icon ${JSON.stringify(obj.icon)}; using default`);
  }

  let size = DEFAULT_CLICK_MARKER.size;
  const s = Number(obj.size);
  if (Number.isFinite(s) && s > 0) {
    size = s;
  } else if (obj.size !== undefined) {
    console.warn(`map.json: invalid clickMarker.size ${JSON.stringify(obj.size)}; using default`);
  }

  let color = DEFAULT_CLICK_MARKER.color;
  const c = validateColor(obj.color);
  if (c) {
    color = c;
  } else if (obj.color !== undefined) {
    console.warn(`map.json: invalid clickMarker.color ${JSON.stringify(obj.color)}; using default`);
  }

  // Pixel offsets — any finite number (negative allowed); default 0.
  const validateOffset = (raw: unknown, key: string, fallback: number): number => {
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
    console.warn(`map.json: invalid clickMarker.${key} ${JSON.stringify(raw)}; using default`);
    return fallback;
  };
  const offsetX = validateOffset(obj.offsetX, "offsetX", DEFAULT_CLICK_MARKER.offsetX);
  const offsetY = validateOffset(obj.offsetY, "offsetY", DEFAULT_CLICK_MARKER.offsetY);

  return { enabled, icon, size, color, offsetX, offsetY };
}

/**
 * Validate the optional `mapControls` block, falling back per-field to
 * {@link DEFAULT_MAP_CONTROLS}. Never returns null — a missing/invalid block
 * yields the default so the controls always render.
 */
function validateMapControls(value: unknown): MapControlsConfig {
  if (value === undefined) return DEFAULT_MAP_CONTROLS;
  if (typeof value !== "object" || value === null) {
    console.warn(`map.json: invalid "mapControls" ${JSON.stringify(value)}; using default`);
    return DEFAULT_MAP_CONTROLS;
  }

  const obj = value as Record<string, unknown>;

  const validateFlag = (raw: unknown, key: string, fallback: boolean): boolean => {
    if (typeof raw === "boolean") return raw;
    if (raw !== undefined) {
      console.warn(`map.json: invalid mapControls.${key} ${JSON.stringify(raw)}; using default`);
    }
    return fallback;
  };

  return {
    search: validateFlag(obj.search, "search", DEFAULT_MAP_CONTROLS.search),
    zoom: validateFlag(obj.zoom, "zoom", DEFAULT_MAP_CONTROLS.zoom),
    searchCountries: validateSearchCountries(obj.searchCountries),
    searchFilter: validateSearchFilter(obj.searchFilter),
    searchProvider: validateSearchProvider(obj.searchProvider),
  };
}

/**
 * How many tools Needle 2 will accept.
 *
 * Measured against the real model: with six tools `needle_init` returns 1 and
 * the model never answers a command — no throw, no console error, the command
 * bar simply falls back to a location search forever.
 *
 * It is a COUNT limit, not a token budget, so terser descriptions do not buy a
 * sixth slot: five tools whose descriptions cost 1098 prompt tokens initialise
 * fine, while six tools costing 123 do not. Raising this is not a config
 * decision — it needs a model that accepts more.
 */
export const MAX_TOOLS = 5;

/**
 * Validate `tools` — which map tools the command bar may call.
 *
 * Absent means all of them, so a project that says nothing gets the full set
 * rather than a bar that can do nothing. An unknown name is dropped with a
 * warning rather than failing the boot: it is almost always a typo, and losing
 * one tool is better than losing the map.
 *
 * Exported for its own tests: only four tool names exist today, so no `map.json`
 * can reach the {@link MAX_TOOLS} cap through `loadMapConfig`, and testing the
 * clamp through that path silently proves nothing.
 */
export function validateTools(value: unknown): ToolName[] {
  if (value === undefined) return [...TOOL_NAMES];
  if (!Array.isArray(value)) {
    console.warn(`map.json: invalid "tools" ${JSON.stringify(value)}; using all tools`);
    return [...TOOL_NAMES];
  }

  const out: ToolName[] = [];
  for (const raw of value) {
    if (typeof raw === "string" && isToolName(raw)) {
      if (!out.includes(raw)) out.push(raw);
    } else {
      console.warn(`map.json: unknown tool ${JSON.stringify(raw)} in "tools"; ignoring`);
    }
  }

  // Dropping the surplus beats shipping a config that answers nothing: past the
  // cap the model is inert, so keeping the first MAX_TOOLS degrades the feature
  // rather than removing it, the same trade `validateSearchCountries` makes.
  if (out.length > MAX_TOOLS) {
    const dropped = out.slice(MAX_TOOLS);
    console.warn(
      `map.json: "tools" lists ${out.length} tools but the model accepts at most ` +
        `${MAX_TOOLS}; ignoring ${dropped.map((t) => JSON.stringify(t)).join(", ")}`,
    );
    return out.slice(0, MAX_TOOLS);
  }
  return out;
}

/**
 * Module-level caches for the command-bar settings, set by {@link loadMapConfig}
 * and read through the accessors below — the same treatment
 * {@link chromeIconSize} gets, and for the same reason: the command bar is deep
 * in the control tree and threading these through every caller would add
 * plumbing nothing else wants.
 */
let textToToolValue = false;
let speechToTextValue = false;
let toolsValue: ToolName[] = [...TOOL_NAMES];
let modelUrlsValue: ModelUrls = {};

/** Where the on-device models are hosted. */
export function modelUrls(): Readonly<ModelUrls> {
  return modelUrlsValue;
}

/**
 * Validate `modelUrls`. Each entry must be an absolute http(s) URL: these are
 * fetched cross-origin from the data host, and a relative path would silently
 * resolve against the app's own origin and 404.
 */
function validateModelUrls(value: unknown): ModelUrls {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null) {
    console.warn(`map.json: invalid "modelUrls" ${JSON.stringify(value)}; ignoring`);
    return {};
  }

  const obj = value as Record<string, unknown>;
  const out: ModelUrls = {};
  const keys = ["needleWeights", "needleWasm", "needleGlue", "voskModel"] as const;

  for (const key of keys) {
    const raw = obj[key];
    if (raw === undefined) continue;
    if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) {
      console.warn(
        `map.json: modelUrls.${key} must be an absolute http(s) URL; ignoring ${JSON.stringify(raw)}`,
      );
      continue;
    }
    out[key] = raw;
  }
  return out;
}

/** Whether typed text is parsed into a tool call. */
export function textToToolEnabled(): boolean {
  return textToToolValue;
}

/** Whether the command bar offers speech input. Implies {@link textToToolEnabled}. */
export function speechToTextEnabled(): boolean {
  return speechToTextValue;
}

/** The tools the command bar may call. */
export function enabledTools(): readonly ToolName[] {
  return toolsValue;
}

/**
 * The geocoding backend, falling back to the default on anything unknown.
 *
 * A bad value must not disable the search — it falls back to a working
 * provider, so a typo costs the chosen backend, never the feature.
 */
function validateSearchProvider(value: unknown): GeocodeProviderId {
  if (value === undefined) return DEFAULT_MAP_CONTROLS.searchProvider;
  if (value === "pdok" || value === "nominatim") return value;
  console.warn(
    `map.json: invalid mapControls.searchProvider ${JSON.stringify(value)}; ` +
      `using "${DEFAULT_MAP_CONTROLS.searchProvider}"`,
  );
  return DEFAULT_MAP_CONTROLS.searchProvider;
}

/** `layerInfoButton`, falling back to `"off"` on anything unknown. */
function validateLayerInfoButton(value: unknown): LayerInfoButtonMode {
  if (value === undefined) return DEFAULT_MAP_CONFIG.layerInfoButton;
  if (value === "off" || value === "checked" || value === "always") return value;
  console.warn(
    `map.json: invalid "layerInfoButton" ${JSON.stringify(value)}; ` +
      `using "${DEFAULT_MAP_CONFIG.layerInfoButton}"`,
  );
  return DEFAULT_MAP_CONFIG.layerInfoButton;
}

/** A well-formed ISO 3166-1 alpha-2 code, once lowercased and trimmed. */
const COUNTRY_CODE_RE = /^[a-z]{2}$/;

/**
 * `mapControls.searchCountries` — the countries the location search is limited
 * to. Anything invalid is dropped with a warning rather than passed through:
 * Nominatim answers an unknown code with an empty result set, so a typo like
 * "NLD" or "Netherlands" would silently return nothing on every search and read
 * as a broken search box.
 */
function validateSearchCountries(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    console.warn(
      `map.json: invalid mapControls.searchCountries ${JSON.stringify(value)}; ignoring`,
    );
    return [];
  }

  const codes: string[] = [];
  for (const raw of value) {
    const code = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (COUNTRY_CODE_RE.test(code)) {
      if (!codes.includes(code)) codes.push(code);
    } else {
      console.warn(
        `map.json: invalid country code ${JSON.stringify(raw)} in ` +
          `mapControls.searchCountries; expected an ISO 3166-1 alpha-2 code`,
      );
    }
  }
  return codes;
}

/**
 * `mapControls.searchFilter` — the Solr filter query narrowing the pdok search.
 *
 * Only the TYPE is checked. Unlike {@link validateSearchCountries}, there is no
 * list to check the content against: the string names an arbitrary Locatieserver
 * field and value, and PDOK answers an unknown field or an unmatched value with
 * an empty result set rather than an error. A malformed filter therefore reaches
 * the user as a search box that finds nothing, and no validation here can
 * prevent that — the trade the config surface makes for filtering on any field.
 * `configs/README.md` says how to check one against the API.
 */
function validateSearchFilter(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string") {
    console.warn(
      `map.json: invalid mapControls.searchFilter ${JSON.stringify(value)}; ignoring`,
    );
    return "";
  }
  // A blank string is the same as saying nothing. Sending it as an `fq` would
  // not be: it replaces PDOK's default type filter with nothing (see
  // DEFAULT_TYPES in tools/geocode/pdok.ts), quietly widening the search.
  return value.trim();
}

/**
 * Load `public/map.json` and produce a MapConfig. Never throws: on a missing
 * file, network error, or invalid/partial fields, the offending value falls
 * back to {@link DEFAULT_MAP_CONFIG} so an embedded map always loads.
 */
export async function loadMapConfig(): Promise<MapConfig> {
  // Not memoized, unlike the other eight: this runs once at boot, before the
  // variant system is initialised (it is map.json that declares the variants),
  // and re-reading it is how a test drives a different config.
  clearConfigCache(MAP_CONFIG_FILE);
  return loadConfig({
    name: MAP_CONFIG_FILE,
    onError: () => DEFAULT_MAP_CONFIG,
    parse: (raw) => buildMapConfig(raw as Record<string, unknown>),
  });
}

/** Validate and default every field of a parsed map.json. */
function buildMapConfig(data: Record<string, unknown>): MapConfig {
  const center = validateCenter(data.center);
  if (data.center !== undefined && center === null) {
    console.warn(`map.json: invalid "center" ${JSON.stringify(data.center)}; using default`);
  }
  const zoom = validateZoom(data.zoom);
  if (data.zoom !== undefined && zoom === null) {
    console.warn(`map.json: invalid "zoom" ${JSON.stringify(data.zoom)}; using default`);
  }

  let studyarea: string | undefined;
  if (typeof data.studyarea === "string" && data.studyarea.length > 0) {
    studyarea = data.studyarea;
  } else if (data.studyarea !== undefined) {
    console.warn(`map.json: invalid "studyarea" ${JSON.stringify(data.studyarea)}; ignoring`);
  }

  let pickLayer: string | undefined;
  if (typeof data.pickLayer === "string" && data.pickLayer.length > 0) {
    pickLayer = data.pickLayer;
  } else if (data.pickLayer !== undefined) {
    console.warn(`map.json: invalid "pickLayer" ${JSON.stringify(data.pickLayer)}; ignoring`);
  }

  const titlebar = validateTitlebar(data.titlebar, "root");

  let contextPage: string | undefined;
  if (typeof data.contextPage === "string" && data.contextPage.length > 0) {
    contextPage = data.contextPage;
  } else if (data.contextPage !== undefined) {
    console.warn(`map.json: invalid "contextPage" ${JSON.stringify(data.contextPage)}; ignoring`);
  }

  let pickLayerRight: string | undefined;
  if (typeof data.pickLayerRight === "string" && data.pickLayerRight.length > 0) {
    pickLayerRight = data.pickLayerRight;
  } else if (data.pickLayerRight !== undefined) {
    console.warn(
      `map.json: invalid "pickLayerRight" ${JSON.stringify(data.pickLayerRight)}; ignoring`,
    );
  }

  const validateBool = (raw: unknown, key: string, fallback: boolean): boolean => {
    if (typeof raw === "boolean") return raw;
    if (raw !== undefined) {
      console.warn(`map.json: invalid "${key}" ${JSON.stringify(raw)}; using default`);
    }
    return fallback;
  };

  const streetview = validateBool(data.streetview, "streetview", DEFAULT_MAP_CONFIG.streetview!);
  const searchbar = validateBool(data.searchbar, "searchbar", DEFAULT_MAP_CONFIG.searchbar);
  const navigation = validateBool(data.navigation, "navigation", DEFAULT_MAP_CONFIG.navigation);
  const filterSection = validateBool(data.filterSection, "filterSection", DEFAULT_MAP_CONFIG.filterSection);
  const navigationSection = validateBool(
    data.navigationSection,
    "navigationSection",
    DEFAULT_MAP_CONFIG.navigationSection,
  );
  const chartsPanel = validateBool(data.chartsPanel, "chartsPanel", DEFAULT_MAP_CONFIG.chartsPanel);
  const share = validateBool(data.share, "share", DEFAULT_MAP_CONFIG.share);
  const showHelpOnFirstVisit = validateBool(
    data.showHelpOnFirstVisit,
    "showHelpOnFirstVisit",
    DEFAULT_MAP_CONFIG.showHelpOnFirstVisit,
  );
  const showVerschilkaartOnFirstUse = validateBool(
    data.showVerschilkaartOnFirstUse,
    "showVerschilkaartOnFirstUse",
    DEFAULT_MAP_CONFIG.showVerschilkaartOnFirstUse,
  );
  // A variant may override the two boot flags — the one the page opens in, via
  // the same resolution initVariants uses. Applied here, BEFORE the dependency
  // checks below, so an override is held to the same rules as the root value.
  const configSources = validateConfigSources(data.configSources);
  const variants = validateVariants(data.variants);
  const bootVariant = variants
    ? variants.items.find((item) => item.id === bootVariantId(variants))
    : undefined;
  const textToTool =
    bootVariant?.textToTool ??
    validateBool(data.text_to_tool, "text_to_tool", DEFAULT_MAP_CONFIG.textToTool);
  // Speech only produces text, which still needs the parser — so it cannot be
  // on by itself. A config asking for it without `text_to_tool` gets a warning
  // rather than a mic button that silently does nothing.
  const speechRequested =
    bootVariant?.speechToText ??
    validateBool(data.speech_to_text, "speech_to_text", DEFAULT_MAP_CONFIG.speechToText);
  if (speechRequested && !textToTool) {
    console.warn('map.json: "speech_to_text" needs "text_to_tool"; ignoring it');
  }
  const speechToText = speechRequested && textToTool;
  const tools = validateTools(data.tools);
  const urls = validateModelUrls(data.modelUrls);
  // Without weights there is nothing to load, so the flag cannot be honoured
  // however it is set — better to be off than to render a bar whose model
  // never arrives.
  if (textToTool && !urls.needleWeights) {
    console.warn('map.json: "text_to_tool" needs modelUrls.needleWeights; disabling it');
  }
  const textToToolUsable = textToTool && Boolean(urls.needleWeights);
  if (speechToText && textToToolUsable && !urls.voskModel) {
    console.warn('map.json: "speech_to_text" needs modelUrls.voskModel; disabling it');
  }
  const speechUsable = speechToText && textToToolUsable && Boolean(urls.voskModel);

  textToToolValue = textToToolUsable;
  speechToTextValue = speechUsable;
  toolsValue = tools;
  modelUrlsValue = urls;
  const filterFlyTo = validateBool(data.filterFlyTo, "filterFlyTo", DEFAULT_MAP_CONFIG.filterFlyTo);
  const combinations = validateBool(data.combinations, "combinations", DEFAULT_MAP_CONFIG.combinations);
  const annotations = validateBool(data.annotations, "annotations", DEFAULT_MAP_CONFIG.annotations);

  let dashboard = DEFAULT_MAP_CONFIG.dashboard;
  if (
    data.dashboard === "off" ||
    data.dashboard === "standalone" ||
    data.dashboard === "complementary" ||
    data.dashboard === "both"
  ) {
    dashboard = data.dashboard;
  } else if (data.dashboard !== undefined) {
    console.warn(
      `map.json: invalid "dashboard" ${JSON.stringify(data.dashboard)}; using "off"`,
    );
  }

  let basemap: string | undefined;
  if (typeof data.basemap === "string" && isBasemapId(data.basemap)) {
    basemap = data.basemap;
  } else if (data.basemap !== undefined) {
    console.warn(
      `map.json: unknown "basemap" ${JSON.stringify(data.basemap)}; using the default basemap`,
    );
  }

  const mapControls = validateMapControls(data.mapControls);
  searchCountriesValue = mapControls.searchCountries;
  searchFilterValue = mapControls.searchFilter;
  searchProviderValue = mapControls.searchProvider;
  const clickMarker = validateClickMarker(data.clickMarker);

  let chromeIcon = DEFAULT_CHROME_ICON_SIZE;
  const ci = Number(data.chromeIconSize);
  if (Number.isFinite(ci) && ci > 0) {
    chromeIcon = ci;
  } else if (data.chromeIconSize !== undefined) {
    console.warn(
      `map.json: invalid "chromeIconSize" ${JSON.stringify(data.chromeIconSize)}; using default`,
    );
  }
  chromeIconSizeValue = chromeIcon;

  let chromeColor = DEFAULT_CHROME_ICON_COLOR;
  if (typeof data.chromeIconColor === "string" && data.chromeIconColor.length > 0) {
    chromeColor = data.chromeIconColor;
  } else if (data.chromeIconColor !== undefined) {
    console.warn(
      `map.json: invalid "chromeIconColor" ${JSON.stringify(data.chromeIconColor)}; using default`,
    );
  }
  chromeIconColorValue = chromeColor;

  // Publish the chrome colour to CSS as well as to JS callers.
  //
  // Static stylesheets cannot call `chromeIconColor()`, but they can read a
  // custom property, so this is the one bridge between the per-project runtime
  // value and rules that have to live in index.css. The keyboard focus ring
  // (`:focus-visible`) is the current consumer: it must match the project's
  // accent rather than a hardcoded blue, and there is no Tailwind utility that
  // can carry a runtime value.
  //
  // Guarded for the non-DOM contexts this module is also parsed in (tests,
  // the dashboard's node-side render).
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty("--chrome-icon-color", chromeColor);
  }

  // Absent stays undefined (each call site keeps its own default); a bad value
  // warns and does the same, rather than substituting a number nobody asked for.
  let navIcon: number | undefined;
  const ni = Number(data.navIconSize);
  if (Number.isFinite(ni) && ni > 0) {
    navIcon = ni;
  } else if (data.navIconSize !== undefined) {
    console.warn(
      `map.json: invalid "navIconSize" ${JSON.stringify(data.navIconSize)}; using default`,
    );
  }
  navIconSizeValue = navIcon;

  const infoButton = validateLayerInfoButton(data.layerInfoButton);
  layerInfoButtonValue = infoButton;

  return {
    // The opening variant's view, if it names one (see VariantItem.center).
    center: bootVariant?.center ?? center ?? DEFAULT_MAP_CONFIG.center,
    zoom: bootVariant?.zoom ?? zoom ?? DEFAULT_MAP_CONFIG.zoom,
    variants: variants ?? undefined,
    configSources,
    studyarea,
    pickLayer,
    pickLayerRight,
    titlebar,
    streetview,
    searchbar,
    navigation,
    basemap,
    filterSection,
    navigationSection,
    chartsPanel,
    share,
    showHelpOnFirstVisit,
    contextPage,
    showVerschilkaartOnFirstUse,
    textToTool: textToToolUsable,
    speechToText: speechUsable,
    tools,
    modelUrls: urls,
    filterFlyTo,
    combinations,
    dashboard,
    annotations,
    mapControls,
    clickMarker,
    chromeIconSize: chromeIcon,
    chromeIconColor: chromeColor,
    navIconSize: navIcon,
    layerInfoButton: infoButton,
  };
}

/** Convert a MapConfig into the deck.gl/MapLibre view-state shape. */
export function toInitialViewState(cfg: MapConfig): ViewState {
  return {
    longitude: cfg.center[0],
    latitude: cfg.center[1],
    zoom: cfg.zoom,
    pitch: 0,
    bearing: 0,
  };
}
