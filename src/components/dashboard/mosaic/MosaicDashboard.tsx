/**
 * Renders a component document (`dashboard-spec.ts`): walks the layout tree —
 * rows as CSS grids, sections as titled cards — and hands each leaf to the view
 * for its component kind.
 *
 * Also binds the host bridge: the selection a host sets over postMessage
 * (`dashboard-state.ts`) becomes a clause on the selection named by `bridge`.
 *
 * Reached only through `await import()` (see `src/dashboard/mosaic/runtime.ts`).
 */
import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  type JSX,
} from "solid-js";

import {
  ChartView,
  InputView,
  PlotView,
  StatisticView,
  TableView,
  TextView,
  UnavailableTile,
} from "@/components/dashboard/mosaic/MosaicViews";
import type {
  DashboardComponent,
  DashboardSpec,
  LayoutNode,
  RowNode,
  SectionNode,
} from "@/dashboard/dashboard-spec";
import { selection } from "@/dashboard/dashboard-state";
import { bridgeClause, createBridgeSource } from "@/dashboard/mosaic/bridge";
import { ROW_GAP, effectiveColumns } from "@/dashboard/mosaic/layout-math";
import type { MosaicRuntime } from "@/dashboard/mosaic/runtime";
import type { SemanticModel } from "@/dashboard/semantic-model";

interface MosaicDashboardProps {
  spec: DashboardSpec;
  model: SemanticModel;
  runtime: MosaicRuntime;
}

type ComponentOf<K extends DashboardComponent["kind"]> = Extract<DashboardComponent, { kind: K }>;
type NodeOf<K extends LayoutNode["type"]> = Extract<LayoutNode, { type: K }>;

/**
 * Narrowing helpers: `<Match when={…}>` passes its truthy value on as an
 * accessor, so returning the item itself (or undefined) gives the child a typed
 * member of the union without a cast at the call site.
 */
function asKind<K extends DashboardComponent["kind"]>(
  component: DashboardComponent | undefined,
  kind: K,
): ComponentOf<K> | undefined {
  return component?.kind === kind ? (component as ComponentOf<K>) : undefined;
}

function asType<K extends LayoutNode["type"]>(node: LayoutNode, type: K): NodeOf<K> | undefined {
  return node.type === type ? (node as NodeOf<K>) : undefined;
}

interface LeafViewProps extends MosaicDashboardProps {
  id: string;
}

function LeafView(props: LeafViewProps): JSX.Element {
  const component = (): DashboardComponent | undefined => props.spec.components.get(props.id);
  return (
    <Switch fallback={<UnavailableTile />}>
      <Match when={asKind(component(), "statistic")}>
        {(c) => <StatisticView component={c()} runtime={props.runtime} model={props.model} />}
      </Match>
      <Match when={asKind(component(), "chart")}>
        {(c) => <ChartView component={c()} runtime={props.runtime} model={props.model} />}
      </Match>
      <Match when={asKind(component(), "table")}>
        {(c) => <TableView component={c()} runtime={props.runtime} model={props.model} />}
      </Match>
      <Match when={asKind(component(), "plot")}>
        {(c) => <PlotView component={c()} runtime={props.runtime} />}
      </Match>
      <Match when={asKind(component(), "input")}>
        {(c) => <InputView component={c()} runtime={props.runtime} />}
      </Match>
      <Match when={asKind(component(), "text")}>
        {(c) => <TextView component={c()} />}
      </Match>
    </Switch>
  );
}

interface NodeViewProps extends MosaicDashboardProps {
  node: LayoutNode;
}

function NodeView(props: NodeViewProps): JSX.Element {
  return (
    <Switch>
      <Match when={asType(props.node, "component")}>
        {(node) => (
          <LeafView spec={props.spec} model={props.model} runtime={props.runtime} id={node().ref} />
        )}
      </Match>
      <Match when={asType(props.node, "row")}>
        {(node) => (
          <RowView spec={props.spec} model={props.model} runtime={props.runtime} node={node()} />
        )}
      </Match>
      <Match when={asType(props.node, "section")}>
        {(node) => (
          <SectionView spec={props.spec} model={props.model} runtime={props.runtime} node={node()} />
        )}
      </Match>
    </Switch>
  );
}

interface RowViewProps extends MosaicDashboardProps {
  node: RowNode;
}

/**
 * A grid of child nodes that reflows to its own width: as many of the row's
 * `columns` as fit at `minWidth` each, so a four-tile row becomes 2×2 and then
 * a single column on a phone. Each child spans `min(span, columns shown)`.
 *
 * Measured with a ResizeObserver rather than CSS: `auto-fit` ignores per-child
 * spans, and container-query breakpoints would have to be spelled out for
 * every column count.
 */
function RowView(props: RowViewProps): JSX.Element {
  const [width, setWidth] = createSignal<number | null>(null);
  let element: HTMLDivElement | undefined;

  onMount(() => {
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[0]?.contentRect.width ?? null);
    });
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  });

  const columns = (): number =>
    effectiveColumns(width(), props.node.columns, props.node.minWidth, ROW_GAP);

  return (
    <div
      ref={element}
      class="grid gap-3"
      style={{ "grid-template-columns": `repeat(${columns()}, minmax(0, 1fr))` }}
    >
      <For each={props.node.children}>
        {(child) => (
          <div class="min-w-0" style={{ "grid-column": `span ${Math.min(child.span, columns())}` }}>
            <NodeView spec={props.spec} model={props.model} runtime={props.runtime} node={child} />
          </div>
        )}
      </For>
    </div>
  );
}

interface SectionViewProps extends MosaicDashboardProps {
  node: SectionNode;
}

/** A titled group; children stack vertically, each usually a row. */
function SectionView(props: SectionViewProps): JSX.Element {
  return (
    <section
      class={props.node.card ? "rounded-xl border border-gray-200 bg-white p-3 sm:p-4" : ""}
    >
      <Show when={props.node.title}>
        {(title) => <h2 class="mb-3 text-base font-semibold text-gray-900">{title()}</h2>}
      </Show>
      <div class="flex flex-col gap-3">
        <For each={props.node.children}>
          {(child) => (
            <NodeView spec={props.spec} model={props.model} runtime={props.runtime} node={child} />
          )}
        </For>
      </div>
    </section>
  );
}

/** The whole document: top-level nodes stacked vertically, plus the host bridge. */
export function MosaicDashboard(props: MosaicDashboardProps): JSX.Element {
  const bridgeSource = createBridgeSource();

  createEffect(() => {
    // Read the reactive input first, so the effect stays subscribed even on a
    // run that returns early.
    const hostSelection = selection();
    const name = props.spec.bridge;
    if (!name) return;
    const target = props.runtime.selections.get(name);
    if (!target) return;
    const clause = bridgeClause(bridgeSource, hostSelection);
    if (clause) {
      target.update(clause);
    } else {
      target.remove(bridgeSource);
    }
  });

  return (
    <div class="flex flex-col gap-4">
      <For each={props.spec.layout}>
        {(node) => (
          <NodeView spec={props.spec} model={props.model} runtime={props.runtime} node={node} />
        )}
      </For>
    </div>
  );
}
