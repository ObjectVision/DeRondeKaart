/**
 * One view per dashboard component kind (`src/dashboard/dashboard-spec.ts`).
 *
 * - `statistic`, `chart`, `table` query through a `RowsClient` and render with
 *   the app's own components (`StatCard`, `ChartCard`) and styles.
 * - `plot` is a Mosaic spec fragment instantiated by mosaic-spec; `input` is a
 *   vgplot input. Both are Mosaic DOM elements appended into a ref.
 *
 * Every view connects its Mosaic client(s) on mount and disconnects on cleanup.
 * A view that cannot be built — unknown measure, invalid spec — shows the same
 * dashed "niet beschikbaar" tile as the widget dashboard, and warns why.
 *
 * Reached only through `await import()` (see runtime.ts).
 */
import { For, Show, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import type { Param } from "@uwdata/mosaic-core";
import { astToDOM, parseSpec } from "@uwdata/mosaic-spec";

import { ChartCard } from "@/components/charts/ChartCard";
import { StatCard } from "@/components/charts/StatCard";
import type {
  ChartComponent,
  InputComponent,
  PlotComponent,
  StatisticComponent,
  TableComponent,
  TextComponent,
} from "@/dashboard/dashboard-spec";
import { RowsClient } from "@/dashboard/mosaic/clients";
import { groupQuery, statisticQuery, tableQuery } from "@/dashboard/mosaic/queries";
import { plotWidth } from "@/dashboard/mosaic/layout-math";
import { chartFromRows, statFromRows, toNumber, type Row } from "@/dashboard/mosaic/results";
import type { MosaicRuntime } from "@/dashboard/mosaic/runtime";
import type { ModelMeasure, SemanticModel } from "@/dashboard/semantic-model";
import { formatValue } from "@/lib/format";

/** Plot defaults every plot spec starts from; a spec's own attributes win. */
const PLOT_DEFAULTS = {
  style: { fontFamily: "'Geist Variable', sans-serif", fontSize: "11px" },
};

const CARD = "rounded-xl border border-gray-200 bg-white p-2.5";

/** Label of a menu's "no filter" option. */
const ALL_LABEL = "Alle";

export function UnavailableTile(): JSX.Element {
  return (
    <div class="flex h-24 items-center justify-center rounded-xl border border-dashed border-gray-200 px-2 text-center text-xs text-gray-500">
      Deze weergave is niet beschikbaar
    </div>
  );
}

function CardTitle(props: { title?: string }): JSX.Element {
  return (
    <Show when={props.title}>
      {(title) => <h4 class="mb-2 text-xs font-semibold text-gray-700">{title()}</h4>}
    </Show>
  );
}

interface ClientViewProps<C> {
  component: C;
  runtime: MosaicRuntime;
  model: SemanticModel;
}

function lookupMeasure(model: SemanticModel, id: string): ModelMeasure | null {
  const measure = model.measures.get(id);
  if (!measure) console.warn(`dashboard: unknown measure "${id}"; component unavailable`);
  return measure ?? null;
}

/** What a client-backed view queries: its selection and its query builder. */
interface ClientSetup {
  filterBy: string | undefined;
  build: ConstructorParameters<typeof RowsClient>[1];
}

/**
 * Connect one `RowsClient` for the view's lifetime. `setup` runs once on mount
 * — a component's config is fixed for the page's life — and returns null when
 * the component cannot be queried, which marks the view failed.
 */
function useRows(
  runtime: () => MosaicRuntime,
  setup: () => ClientSetup | null,
): { rows: () => Row[] | null; failed: () => boolean } {
  const [rows, setRows] = createSignal<Row[] | null>(null);
  const [failed, setFailed] = createSignal(false);
  let client: RowsClient | null = null;

  onMount(() => {
    const config = setup();
    if (!config) {
      setFailed(true);
      return;
    }
    const current = runtime();
    const selection = config.filterBy ? current.selections.get(config.filterBy) : undefined;
    client = new RowsClient(selection, config.build, setRows, () => setFailed(true));
    current.coordinator.connect(client);
  });
  onCleanup(() => {
    if (client) runtime().coordinator.disconnect(client);
  });
  return { rows, failed };
}

/** The measures of a table component, or null unless all exist on one table. */
function tableMeasures(model: SemanticModel, component: TableComponent): ModelMeasure[] | null {
  const measures = component.measures
    .map((id) => lookupMeasure(model, id))
    .filter((measure): measure is ModelMeasure => measure !== null);
  const usable =
    measures.length === component.measures.length &&
    measures.every((measure) => measure.table === measures[0].table);
  if (!usable) {
    console.warn("dashboard: a table's measures must all exist and share one table; component unavailable");
    return null;
  }
  return measures;
}

export function StatisticView(props: ClientViewProps<StatisticComponent>): JSX.Element {
  const measure = (): ModelMeasure | undefined => props.model.measures.get(props.component.measure);
  const { rows, failed } = useRows(
    () => props.runtime,
    () => {
      const found = lookupMeasure(props.model, props.component.measure);
      if (!found) return null;
      const where = props.component.where;
      return {
        filterBy: props.component.filterBy,
        build: (filter) => statisticQuery(found, where, filter),
      };
    },
  );
  return (
    <Show when={!failed() && measure()} fallback={<UnavailableTile />}>
      {(found) => <StatCard stat={statFromRows(rows(), props.component, found())} />}
    </Show>
  );
}

export function ChartView(props: ClientViewProps<ChartComponent>): JSX.Element {
  const measure = (): ModelMeasure | undefined => props.model.measures.get(props.component.measure);
  const { rows, failed } = useRows(
    () => props.runtime,
    () => {
      const found = lookupMeasure(props.model, props.component.measure);
      if (!found) return null;
      const component = props.component;
      return {
        filterBy: component.filterBy,
        build: (filter) => groupQuery(found, component.groupBy, component.where, filter),
      };
    },
  );
  return (
    <Show when={!failed() && measure()} fallback={<UnavailableTile />}>
      {(found) => <ChartCard chart={chartFromRows(rows() ?? [], props.component, found())} />}
    </Show>
  );
}

export function TableView(props: ClientViewProps<TableComponent>): JSX.Element {
  const measures = (): ModelMeasure[] =>
    props.component.measures
      .map((id) => props.model.measures.get(id))
      .filter((measure): measure is ModelMeasure => measure !== undefined);
  const { rows, failed } = useRows(
    () => props.runtime,
    () => {
      const found = tableMeasures(props.model, props.component);
      if (!found) return null;
      const component = props.component;
      return {
        filterBy: component.filterBy,
        build: (filter) =>
          tableQuery(found, component.groupBy, component.where, component.orderBy, filter),
      };
    },
  );
  const label = (key: string): string => props.component.labels?.[key] ?? key;

  return (
    <Show when={!failed()} fallback={<UnavailableTile />}>
      <div class={CARD}>
        <CardTitle title={props.component.title} />
        <div class="overflow-auto" style={{ "max-height": `${props.component.height ?? 320}px` }}>
          <table class="w-full text-left text-xs">
            <thead class="sticky top-0 bg-white text-gray-500">
              <tr>
                <For each={props.component.groupBy}>
                  {(name) => <th class="px-2 py-1 font-medium">{label(name)}</th>}
                </For>
                <For each={measures()}>
                  {(measure) => (
                    <th class="px-2 py-1 text-right font-medium">{label(measure.id)}</th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody class="text-gray-800">
              <For each={rows() ?? []}>
                {(row) => (
                  <tr class="border-t border-gray-100">
                    <For each={props.component.groupBy}>
                      {(name) => <td class="px-2 py-1">{String(row[name] ?? "")}</td>}
                    </For>
                    <For each={measures()}>
                      {(measure) => (
                        <td class="px-2 py-1 text-right tabular-nums">
                          {formatValue(toNumber(row[measure.id]), measure.format)}
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    </Show>
  );
}

interface ElementViewProps<C> {
  component: C;
  runtime: MosaicRuntime;
}

/** The bit of a vgplot `Plot` instance the resize path uses. */
interface ResizablePlot {
  setAttribute: (name: string, value: unknown) => boolean;
  render: () => Promise<void>;
}

/** Smallest width change, px, worth a redraw. */
const RESIZE_THRESHOLD = 8;

/**
 * Redraw every plot inside a Mosaic element at a new width. A vgplot plot
 * element exposes its `Plot` as `element.value`; setting `width` and rendering
 * reuses the data already loaded, so a resize never re-queries DuckDB.
 */
function resizePlots(root: Element, width: number): void {
  const elements = root.matches(".plot") ? [root] : [...root.querySelectorAll(".plot")];
  for (const element of elements) {
    const plot = (element as Element & { value?: ResizablePlot }).value;
    if (!plot || typeof plot.setAttribute !== "function") continue;
    if (plot.setAttribute("width", width)) void plot.render();
  }
}

/**
 * A Mosaic spec fragment, drawn at its container's width. A `width` in the spec
 * is a maximum: on a narrower screen the plot shrinks to fit rather than
 * scrolling sideways. Plots in an `hconcat` each get the full width, so those
 * still scroll inside the card.
 */
export function PlotView(props: ElementViewProps<PlotComponent>): JSX.Element {
  const [failed, setFailed] = createSignal(false);
  let host: HTMLDivElement | undefined;
  let disposed = false;
  let observer: ResizeObserver | null = null;
  let frame = 0;

  onMount(() => {
    const raw = props.component.spec;
    const specWidth = typeof raw.width === "number" ? raw.width : undefined;
    const initial = plotWidth(host?.clientWidth ?? null, specWidth);
    const spec = {
      ...raw,
      ...(initial ? { width: initial } : {}),
      plotDefaults: PLOT_DEFAULTS,
    };
    void (async () => {
      try {
        const ast = parseSpec(spec as Parameters<typeof parseSpec>[0]);
        const { element } = await astToDOM(ast, {
          api: props.runtime.api,
          // A Selection is a Param; mosaic-core's typings disagree on the
          // variance of one callback, hence the cast.
          params: props.runtime.selections as unknown as Map<string, Param<unknown>>,
        });
        if (disposed || !host) return;
        host.appendChild(element);

        let current = initial;
        observer = new ResizeObserver((entries) => {
          const next = plotWidth(entries[0]?.contentRect.width ?? null, specWidth);
          if (!next || (current !== null && Math.abs(next - current) < RESIZE_THRESHOLD)) return;
          current = next;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => resizePlots(element, next));
        });
        observer.observe(host);
      } catch (err) {
        // mosaic-spec throws on a spec it cannot parse; one bad component must
        // not take the page down, so it becomes the unavailable tile.
        console.warn("dashboard: invalid plot spec; component unavailable", err);
        setFailed(true);
      }
    })();
  });
  onCleanup(() => {
    disposed = true;
    observer?.disconnect();
    cancelAnimationFrame(frame);
  });

  return (
    <Show when={!failed()} fallback={<UnavailableTile />}>
      <div class={CARD}>
        <CardTitle title={props.component.title} />
        {/* Mosaic sets display:flex on a plot; wrapping puts the legend under a full-width chart. */}
        <div ref={host} class="overflow-x-auto [&_.plot]:flex-wrap [&_.plot]:gap-2" />
      </div>
    </Show>
  );
}

type InputOptions = Parameters<MosaicRuntime["api"]["menu"]>[0];

function createInput(
  api: MosaicRuntime["api"],
  kind: InputComponent["input"],
  options: InputOptions,
): HTMLElement {
  switch (kind) {
    case "search":
      return api.search(options);
    case "slider":
      return api.slider(options);
    default:
      return api.menu(options);
  }
}

export function InputView(props: ElementViewProps<InputComponent>): JSX.Element {
  let host: HTMLDivElement | undefined;

  onMount(() => {
    const component = props.component;
    const api = props.runtime.api;
    const options = {
      from: component.from,
      column: component.column,
      label: component.label ?? component.column,
      as: props.runtime.selections.get(component.as),
      filterBy: component.filterBy ? props.runtime.selections.get(component.filterBy) : undefined,
    };
    const element = createInput(api, component.input, options);
    host?.appendChild(element);

    // Mosaic's menu labels its "no filter" option "All", hard-coded, and
    // rebuilds the options on every query result; relabel it each time.
    const relabel = (): void => {
      const all = element.querySelector<HTMLOptionElement>('option[value=""]');
      if (all && all.textContent !== ALL_LABEL) all.textContent = ALL_LABEL;
    };
    relabel();
    const observer = new MutationObserver(relabel);
    observer.observe(element, { childList: true, subtree: true });
    onCleanup(() => observer.disconnect());
  });

  return (
    <div
      ref={host}
      class="text-xs text-gray-700 [&_.input]:flex [&_.input]:flex-col [&_.input]:gap-1 [&_label]:font-medium [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:border-gray-300 [&_select]:bg-white [&_select]:px-2 [&_select]:py-1.5 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-gray-300 [&_input]:px-2 [&_input]:py-1.5"
    />
  );
}

export function TextView(props: { component: TextComponent }): JSX.Element {
  return (
    <div class={CARD}>
      <CardTitle title={props.component.title} />
      <p class="text-sm text-gray-600">{props.component.body}</p>
    </div>
  );
}
