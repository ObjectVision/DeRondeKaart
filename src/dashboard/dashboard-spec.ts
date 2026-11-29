/**
 * The JSON dashboard document: a dashboard composed from config, the way the
 * map is composed from `layers.json` and `navigation.json`.
 *
 * - `components` is the library: each component by id, with its kind and setup
 *   (the dashboard counterpart of a layer).
 * - `layout` is the tree: rows and sections whose leaves reference component
 *   ids (the counterpart of a navigation group).
 * - `selections` are the named cross-filters components share, referenced as
 *   `"gebied"` in our own keys and as `"$gebied"` inside a Mosaic plot spec.
 * - `bridge` names the selection the host's postMessage selection feeds.
 *
 * Parquet URLs never appear here: every `from` / `measure` names a table or
 * measure of `dashboard_semantic_model.json`, which stays the single place that
 * knows where data lives.
 *
 * Pure validation, no Mosaic import — `layout-config.ts` (reached statically
 * from the map app) uses it to tell this format from the older `widgets[]` one.
 * Same stance as every config module: never throws, invalid parts are dropped
 * with a `console.warn`.
 */
import { DEFAULT_MIN_COLUMN_WIDTH } from "@/dashboard/mosaic/layout-math";
import type { ChartType } from "@/layers/charts";
import type { ChartValueFormat } from "@/layers/types";

export type SelectionKind = "crossfilter" | "intersect" | "single" | "union";

export interface StatisticComponent {
  kind: "statistic";
  /** Semantic-model measure id. */
  measure: string;
  /** Extra SQL condition, e.g. `jaar = 2026`. Trusted config, inserted as authored. */
  where?: string;
  label: string;
  icon: string;
  color?: string;
  filterBy?: string;
}

export interface ChartComponent {
  kind: "chart";
  type: ChartType;
  title: string;
  /** Semantic-model measure id; its table is the one queried. */
  measure: string;
  /** Column of the measure's table to group by. */
  groupBy: string;
  where?: string;
  /** Display order of the group values; groups not listed follow, in result order. */
  order?: string[];
  /** Colour per group value; unlisted groups take the default palette. */
  colors?: Record<string, string>;
  format?: ChartValueFormat;
  filterBy?: string;
}

export interface TableComponent {
  kind: "table";
  title?: string;
  /** Columns of the measures' table to group by, shown first. */
  groupBy: string[];
  /** Semantic-model measure ids, all of the same table. */
  measures: string[];
  where?: string;
  /** Header text per column or measure id. */
  labels?: Record<string, string>;
  /** Column or measure id to sort on, descending when prefixed with `-`. */
  orderBy?: string;
  /** Table body height in px; rows scroll beyond it. */
  height?: number;
  filterBy?: string;
}

export interface PlotComponent {
  kind: "plot";
  title?: string;
  /** A Mosaic spec fragment (one component: `plot`, `vconcat`, `hconcat`, …). */
  spec: Record<string, unknown>;
}

export type InputType = "menu" | "search" | "slider";

export interface InputComponent {
  kind: "input";
  input: InputType;
  /** Semantic-model table name. */
  from: string;
  column: string;
  label?: string;
  /** Selection the input writes to. */
  as: string;
  /** Selection that narrows the input's own options; usually the same as `as`. */
  filterBy?: string;
}

export interface TextComponent {
  kind: "text";
  title?: string;
  body: string;
}

export type DashboardComponent =
  | StatisticComponent
  | ChartComponent
  | TableComponent
  | PlotComponent
  | InputComponent
  | TextComponent;

export interface ComponentNode {
  type: "component";
  ref: string;
  span: number;
}

export interface RowNode {
  type: "row";
  /** Grid columns at full width; defaults to the total span of the children. */
  columns: number;
  /**
   * Narrowest a column may get, px. A narrower row shows fewer columns, down to
   * one, so the dashboard reflows on small screens.
   */
  minWidth: number;
  span: number;
  children: LayoutNode[];
}

export interface SectionNode {
  type: "section";
  title?: string;
  /** Draw the section as a white card. Defaults to true. */
  card: boolean;
  span: number;
  children: LayoutNode[];
}

export type LayoutNode = ComponentNode | RowNode | SectionNode;

export interface DashboardSpec {
  title?: string;
  subtitle?: string;
  selections: Map<string, SelectionKind>;
  /** Selection fed by the host's postMessage selection, if any. */
  bridge?: string;
  components: Map<string, DashboardComponent>;
  layout: LayoutNode[];
}

const SELECTION_KINDS: SelectionKind[] = ["crossfilter", "intersect", "single", "union"];
const CHART_TYPES: ChartType[] = ["donut", "bar", "line"];
const INPUT_TYPES: InputType[] = ["menu", "search", "slider"];
const FORMATS: ChartValueFormat[] = ["number", "percent", "currency"];
const MAX_COLUMNS = 12;
const MAX_MIN_WIDTH = 2000;
const DEFAULT_ICON = "insights";

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function strList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry !== "");
}

function strRecord(value: unknown): Record<string, string> | undefined {
  if (!isObj(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}

/** A Mosaic param reference: the whole string is `$name`. */
const PARAM_REF = /^\$([A-Za-z_][A-Za-z0-9_]*)$/;

/** Every `$name` a Mosaic spec fragment references. Exported for tests. */
export function paramRefs(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    const match = PARAM_REF.exec(value);
    if (match) out.add(match[1]);
  } else if (Array.isArray(value)) {
    for (const entry of value) paramRefs(entry, out);
  } else if (isObj(value)) {
    for (const entry of Object.values(value)) paramRefs(entry, out);
  }
  return out;
}

/** Undeclared selection names a component refers to; empty when all are declared. */
function undeclaredSelections(
  component: DashboardComponent,
  selections: Map<string, SelectionKind>,
): string[] {
  const names = new Set<string>();
  if (component.kind === "plot") {
    paramRefs(component.spec, names);
  } else if (component.kind === "input") {
    names.add(component.as);
    if (component.filterBy) names.add(component.filterBy);
  } else if (component.kind !== "text" && component.filterBy) {
    names.add(component.filterBy);
  }
  return [...names].filter((name) => !selections.has(name));
}

function validateComponent(raw: unknown): DashboardComponent | null {
  if (!isObj(raw)) return null;
  const filterBy = str(raw.filterBy);
  const where = str(raw.where);
  const format = FORMATS.includes(raw.format as ChartValueFormat)
    ? (raw.format as ChartValueFormat)
    : undefined;

  switch (raw.kind) {
    case "statistic": {
      const measure = str(raw.measure);
      const label = str(raw.label);
      if (!measure || !label) return null;
      return {
        kind: "statistic",
        measure,
        where,
        label,
        icon: str(raw.icon) ?? DEFAULT_ICON,
        color: str(raw.color),
        filterBy,
      };
    }
    case "chart": {
      const measure = str(raw.measure);
      const groupBy = str(raw.groupBy);
      const title = str(raw.title);
      if (!measure || !groupBy || !title) return null;
      if (!CHART_TYPES.includes(raw.type as ChartType)) return null;
      return {
        kind: "chart",
        type: raw.type as ChartType,
        title,
        measure,
        groupBy,
        where,
        order: Array.isArray(raw.order) ? strList(raw.order) : undefined,
        colors: strRecord(raw.colors),
        format,
        filterBy,
      };
    }
    case "table": {
      const groupBy = strList(raw.groupBy);
      const measures = strList(raw.measures);
      if (measures.length === 0) return null;
      return {
        kind: "table",
        title: str(raw.title),
        groupBy,
        measures,
        where,
        labels: strRecord(raw.labels),
        orderBy: str(raw.orderBy),
        height: raw.height === undefined ? undefined : positiveInt(raw.height, 320, 4000),
        filterBy,
      };
    }
    case "plot": {
      if (!isObj(raw.spec)) return null;
      const spec = { ...raw.spec };
      // Data comes from the semantic model's registered views; a spec that
      // declared its own files or tables would bypass that single source.
      for (const key of ["data", "params", "meta", "config"]) {
        if (key in spec) {
          console.warn(`dashboard: plot spec key "${key}" is not allowed here; ignoring it`);
          delete spec[key];
        }
      }
      return { kind: "plot", title: str(raw.title), spec };
    }
    case "input": {
      const from = str(raw.from);
      const column = str(raw.column);
      const as = str(raw.as);
      if (!from || !column || !as) return null;
      if (!INPUT_TYPES.includes(raw.input as InputType)) return null;
      return {
        kind: "input",
        input: raw.input as InputType,
        from,
        column,
        label: str(raw.label),
        as,
        filterBy,
      };
    }
    case "text": {
      const body = str(raw.body);
      if (!body) return null;
      return { kind: "text", title: str(raw.title), body };
    }
    default:
      return null;
  }
}

function validateNode(
  raw: unknown,
  components: Map<string, DashboardComponent>,
  file: string,
): LayoutNode | null {
  if (typeof raw === "string") {
    if (!components.has(raw)) {
      console.warn(`${file}: layout references unknown component "${raw}"; dropped`);
      return null;
    }
    return { type: "component", ref: raw, span: 1 };
  }
  if (!isObj(raw)) return null;
  const span = positiveInt(raw.span, 1, MAX_COLUMNS);

  if (typeof raw.ref === "string") {
    if (!components.has(raw.ref)) {
      console.warn(`${file}: layout references unknown component "${raw.ref}"; dropped`);
      return null;
    }
    return { type: "component", ref: raw.ref, span };
  }

  const children: LayoutNode[] = [];
  for (const child of Array.isArray(raw.children) ? raw.children : []) {
    const node = validateNode(child, components, file);
    if (node) children.push(node);
  }
  if (children.length === 0) {
    console.warn(`${file}: layout node without usable children; dropped`);
    return null;
  }

  if (raw.type === "row") {
    const width = children.reduce((sum, child) => sum + child.span, 0);
    return {
      type: "row",
      columns: positiveInt(raw.columns, Math.min(width, MAX_COLUMNS), MAX_COLUMNS),
      minWidth: positiveInt(raw.minWidth, DEFAULT_MIN_COLUMN_WIDTH, MAX_MIN_WIDTH),
      span,
      children,
    };
  }
  if (raw.type === "section") {
    return {
      type: "section",
      title: str(raw.title),
      card: raw.card !== false,
      span,
      children,
    };
  }
  console.warn(`${file}: unknown layout node type ${JSON.stringify(raw.type)}; dropped`);
  return null;
}

/** True when parsed JSON is a component/layout document rather than a `widgets[]` one. */
export function isComponentDocument(data: unknown): boolean {
  return isObj(data) && isObj(data.components) && Array.isArray(data.layout);
}

/** Build a dashboard spec from already-parsed JSON. Exported for tests. */
export function buildDashboardSpec(data: unknown, file: string): DashboardSpec {
  const obj = isObj(data) ? data : {};

  const selections = new Map<string, SelectionKind>();
  if (isObj(obj.selections)) {
    for (const [name, raw] of Object.entries(obj.selections)) {
      const kind = isObj(raw) ? raw.select : undefined;
      if (!SELECTION_KINDS.includes(kind as SelectionKind)) {
        console.warn(`${file}: selection "${name}" needs "select": one of ${SELECTION_KINDS.join(", ")}; dropped`);
        continue;
      }
      selections.set(name, kind as SelectionKind);
    }
  }

  const components = new Map<string, DashboardComponent>();
  if (isObj(obj.components)) {
    for (const [id, raw] of Object.entries(obj.components)) {
      const component = validateComponent(raw);
      if (!component) {
        console.warn(`${file}: dropping invalid component "${id}" ${JSON.stringify(raw)}`);
        continue;
      }
      // An undeclared `$name` would silently become a fresh, unlinked selection
      // inside Mosaic — a typo that breaks filtering without any error.
      const undeclared = undeclaredSelections(component, selections);
      if (undeclared.length > 0) {
        console.warn(`${file}: component "${id}" uses undeclared selection(s) ${undeclared.join(", ")}; dropped`);
        continue;
      }
      components.set(id, component);
    }
  }

  const layout: LayoutNode[] = [];
  for (const raw of Array.isArray(obj.layout) ? obj.layout : []) {
    const node = validateNode(raw, components, file);
    if (node) layout.push(node);
  }

  let bridge: string | undefined;
  const bridgeName = isObj(obj.bridge) ? str(obj.bridge.selection) : undefined;
  if (bridgeName && selections.has(bridgeName)) {
    bridge = bridgeName;
  } else if (bridgeName) {
    console.warn(`${file}: bridge selection "${bridgeName}" is not declared; ignored`);
  }

  return {
    title: str(obj.title),
    subtitle: str(obj.subtitle),
    selections,
    bridge,
    components,
    layout,
  };
}
