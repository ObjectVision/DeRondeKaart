import { Match, Show, Switch, createEffect, createSignal, onCleanup, onMount, type JSX } from "solid-js";

import { Dynamic } from "solid-js/web";

import { Button } from "@/components/ui/button";
import { DashboardGrid } from "@/components/dashboard/DashboardGrid";
import { PrintLayout } from "@/components/dashboard/PrintLayout";
import { loadChartsConfig } from "@/layers/charts";
import { parameters, selection } from "@/dashboard/dashboard-state";
import type { DashboardSpec } from "@/dashboard/dashboard-spec";
import {
  loadExportLayout,
  loadStandaloneDocument,
  loadStandaloneLayout,
  type DashboardExportLayout,
  type DashboardLayout,
  type StandaloneDocument,
} from "@/dashboard/layout-config";
import { useDashboardBridge } from "@/dashboard/postmessage-bridge";
import type { QueryFilter } from "@/dashboard/query-builder";
import { resolveWidgets, type ResolvedWidget } from "@/dashboard/resolve-widgets";
import {
  loadSemanticModel,
  withTableUrls,
  type SemanticModel,
} from "@/dashboard/semantic-model";
import type { DuckDbEngine } from "@/dashboard/duckdb-engine";
import type { MosaicRuntime } from "@/dashboard/mosaic/runtime";

/**
 * The page wrapper scrolls itself. The document cannot: `html`/`body` are
 * `overflow: hidden` and `#root` is `position: fixed` for the full-viewport map
 * (src/index.css), so a dashboard taller than the window — zoomed in, a small
 * window, a phone — would otherwise be cut off. `h-full` resolves against the
 * fixed `#root`, i.e. the viewport. Print undoes this via `html.dashboard-mode`
 * in index.css, so a long dashboard prints across pages.
 */
const PAGE_CLASS = "dashboard-page h-full overflow-y-auto overscroll-contain bg-gray-50";

/**
 * The widget dashboard: the flat `widgets[]` grid of `dashboard_standalone.json`,
 * resolved query by query through `resolve-widgets.ts`.
 */
function WidgetDashboardApp(): JSX.Element {
  const [layout, setLayout] = createSignal<DashboardLayout | null>(null);
  const [exportLayout, setExportLayout] = createSignal<DashboardExportLayout | null>(null);
  const [widgets, setWidgets] = createSignal<ResolvedWidget[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);

  // Held across re-queries: the engine is expensive to build and the model is
  // what `dashboard-reload` rewrites.
  let engine: DuckDbEngine | null = null;
  let model: SemanticModel | null = null;
  let reloadEpoch = 0;
  const [epoch, setEpoch] = createSignal(0);

  /**
   * Load everything the page needs and answer every widget.
   *
   * Re-runs whenever the host changes the selection or parameters, and whenever
   * a reload re-points the tables; the engine and the parsed configs are reused
   * across runs because only the filters changed.
   */
  createEffect(() => {
    // Read the reactive inputs first, so this effect subscribes to all of them
    // even on the run that bails out early.
    const currentSelection = selection();
    const currentParameters = parameters();
    epoch();

    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });

    void (async () => {
      setLoading(true);
      try {
        const [loadedModel, screenLayout, printLayout, charts] = await Promise.all([
          model ? Promise.resolve(model) : loadSemanticModel(),
          loadStandaloneLayout(),
          loadExportLayout(),
          loadChartsConfig(),
        ]);
        if (cancelled) return;
        const firstRun = model === null;
        model = loadedModel;
        setLayout(screenLayout);
        setExportLayout(printLayout);

        if (!engine || firstRun) {
          // The one place DuckDB enters the graph.
          const duckdb = await import("@/dashboard/duckdb-engine");
          if (cancelled) return;
          engine ??= await duckdb.ensureDuckDb();
          await duckdb.registerTables(engine, loadedModel);
        }
        if (cancelled || !engine) return;

        const filters: QueryFilter[] = [];
        if (currentSelection) {
          filters.push({
            kind: "area",
            column: currentSelection.column,
            codes: currentSelection.codes,
          });
        }
        for (const [column, value] of Object.entries(currentParameters)) {
          filters.push({ kind: "value", column, values: [value] });
        }

        const resolved = await resolveWidgets(screenLayout.widgets, {
          engine,
          model: loadedModel,
          charts,
          filters,
        });
        if (cancelled) return;
        setWidgets(resolved);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        // Surfaced rather than only logged: a dashboard that silently shows
        // nothing is indistinguishable from one that has no data.
        console.error("Kon het dashboard niet laden", err);
        setError("Kon het dashboard niet laden.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
  });

  useDashboardBridge({
    ready: () => !loading(),
    onReloadTables: (urls) => {
      if (!model) return;
      model = withTableUrls(model, urls);
      // Re-registering the views is part of the next run's setup.
      engine = null;
      reloadEpoch += 1;
      setEpoch(reloadEpoch);
    },
  });

  return (
    <div class={`${PAGE_CLASS} p-4`}>
      <div class="dashboard-screen mx-auto max-w-6xl">
        <DashboardHeader title={layout()?.title} subtitle={layout()?.subtitle} />

        <Show
          when={!loading()}
          fallback={<p class="text-sm text-gray-500">Gegevens worden geladen…</p>}
        >
          <Show
            when={!error()}
            fallback={<p class="text-sm text-red-600">{error()}</p>}
          >
            <Show
              when={widgets().length > 0}
              fallback={
                <p class="text-sm text-gray-500">
                  Dit dashboard heeft nog geen weergaven. Vul dashboard_standalone.json.
                </p>
              }
            >
              <DashboardGrid columns={layout()?.columns ?? 2} widgets={widgets()} />
            </Show>
          </Show>
        </Show>
      </div>

      <Show when={exportLayout()}>
        {(print) => <PrintLayout layout={print()} widgets={widgets()} />}
      </Show>
    </div>
  );
}

interface DashboardHeaderProps {
  title?: string;
  subtitle?: string;
}

function DashboardHeader(props: DashboardHeaderProps): JSX.Element {
  return (
    <div class="mb-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <Show when={props.title}>
          {(title) => <h1 class="text-xl font-bold text-gray-900">{title()}</h1>}
        </Show>
        <Show when={props.subtitle}>
          {(subtitle) => <p class="text-sm text-gray-600">{subtitle()}</p>}
        </Show>
      </div>
      <Button
        variant="ghost"
        class="shrink-0"
        onClick={() => window.print()}
        title="Exporteren als PDF"
      >
        Exporteren
      </Button>
    </div>
  );
}

interface ComponentDashboardAppProps {
  spec: DashboardSpec;
}

interface LoadedComponentDashboard {
  runtime: MosaicRuntime;
  model: SemanticModel;
  View: typeof import("@/components/dashboard/mosaic/MosaicDashboard").MosaicDashboard;
}

/**
 * The component dashboard: `components` + `layout` rendered by Mosaic on the
 * shared DuckDB engine. Components filter themselves through their selections,
 * so unlike the widget dashboard nothing here re-runs on a host selection — the
 * bridge turns it into a selection clause instead (`MosaicDashboard`).
 *
 * The runtime and the views are imported dynamically: Mosaic, like DuckDB, must
 * never reach the map application's bundle (plans/dashboard-capabilities.md §4).
 */
function ComponentDashboardApp(props: ComponentDashboardAppProps): JSX.Element {
  const [loaded, setLoaded] = createSignal<LoadedComponentDashboard | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  let model: SemanticModel | null = null;

  onMount(() => {
    const spec = props.spec;
    void (async () => {
      try {
        const [loadedModel, runtimeModule, viewModule] = await Promise.all([
          loadSemanticModel(),
          import("@/dashboard/mosaic/runtime"),
          import("@/components/dashboard/mosaic/MosaicDashboard"),
        ]);
        model = loadedModel;
        const runtime = await runtimeModule.createMosaicRuntime(spec, loadedModel);
        setLoaded({ runtime, model: loadedModel, View: viewModule.MosaicDashboard });
      } catch (err) {
        console.error("Kon het dashboard niet laden", err);
        setError("Kon het dashboard niet laden.");
      }
    })();
  });

  useDashboardBridge({
    ready: () => loaded() !== null,
    onReloadTables: (urls) => {
      const current = loaded();
      if (!current || !model) return;
      model = withTableUrls(model, urls);
      // The views keep their clients; only the data under them moves.
      void current.runtime.reload(model).catch((err: unknown) => {
        console.error("Kon het dashboard niet herladen", err);
      });
    },
  });

  return (
    <div class={`${PAGE_CLASS} p-2 sm:p-4`}>
      <div class="mx-auto max-w-7xl">
        <DashboardHeader title={props.spec.title} subtitle={props.spec.subtitle} />
        <Show when={!error()} fallback={<p class="text-sm text-red-600">{error()}</p>}>
          <Show
            when={loaded()}
            fallback={<p class="text-sm text-gray-500">Gegevens worden geladen…</p>}
          >
            {(current) => (
              <Show
                when={props.spec.layout.length > 0}
                fallback={
                  <p class="text-sm text-gray-500">
                    Dit dashboard heeft nog geen weergaven. Vul dashboard_standalone.json.
                  </p>
                }
              >
                <Dynamic
                  component={current().View}
                  spec={props.spec}
                  model={current().model}
                  runtime={current().runtime}
                />
              </Show>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}

/** The spec of a component document, for `<Match>` narrowing; undefined otherwise. */
function componentSpec(document: StandaloneDocument): DashboardSpec | undefined {
  return document.kind === "components" ? document.spec : undefined;
}

/**
 * The standalone dashboard: `?mode=dashboard` on a project whose map.json
 * allows it. No MapView is mounted, so MapLibre and the tile stack never load.
 *
 * Dispatches on the format of dashboard_standalone.json: a component document
 * renders through Mosaic, a `widgets[]` grid through the widget path.
 *
 * DuckDB (and Mosaic) are pulled in with `await import()` from here — this module is itself
 * only imported dynamically by `main.tsx`, so a map-only visitor downloads
 * neither. See plans/dashboard-capabilities.md §4 for the rules that keep it
 * that way.
 */
export function DashboardApp(): JSX.Element {
  const [document, setDocument] = createSignal<StandaloneDocument | null>(null);

  onMount(() => {
    void loadStandaloneDocument().then(setDocument);
  });

  return (
    <Show
      when={document()}
      fallback={
        <div class={`${PAGE_CLASS} p-4`}>
          <p class="text-sm text-gray-500">Gegevens worden geladen…</p>
        </div>
      }
    >
      {(current) => (
        <Switch>
          <Match when={componentSpec(current())}>
            {(spec) => <ComponentDashboardApp spec={spec()} />}
          </Match>
          <Match when={current().kind === "widgets"}>
            <WidgetDashboardApp />
          </Match>
        </Switch>
      )}
    </Show>
  );
}
