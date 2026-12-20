import { describe, expect, it } from "vitest";
import { createEffect, createRoot } from "solid-js";

import { nativeLayerIdsByBand, useMapLayers, type UseMapLayersResult } from "@/hooks/use-map-layers";
import type { MapAccessor } from "@/components/map/map-view-config";
import type { LayerConfig } from "@/layers";

/**
 * `useMapLayers` carried six ref mirrors under React, purely so the composite
 * host (driven by a MapLibre `moveend` listener, outside React) could read the
 * current stack synchronously. These tests pin the two properties that let all
 * six be deleted: a write is visible to the very next synchronous read, and
 * observers re-run without being told.
 *
 * The map accessor yields null throughout — the native add/remove helpers no-op
 * without a map, which is the same path the export preview takes before its
 * MapLibre instance exists.
 */
const noMap: MapAccessor = () => null;

/**
 * A map whose object exists but whose style has not arrived — the state a
 * freshly mounted MapView is in for one synchronous tick. Every mutator throws,
 * exactly as MapLibre does ("Style is not done loading").
 */
function unloadedMap() {
  const throwUnloaded = () => {
    throw new Error("Style is not done loading");
  };
  return {
    style: { _loaded: false },
    getSource: () => undefined,
    getLayer: () => undefined,
    addSource: throwUnloaded,
    addLayer: throwUnloaded,
    removeLayer: throwUnloaded,
    removeSource: throwUnloaded,
    moveLayer: throwUnloaded,
    setPaintProperty: throwUnloaded,
    setLayoutProperty: throwUnloaded,
    setFilter: throwUnloaded,
  } as unknown as NonNullable<ReturnType<MapAccessor>>;
}

function config(id: string, over: Partial<LayerConfig> = {}): LayerConfig {
  return {
    id,
    name: id,
    source: `https://example.invalid/${id}.pmtiles`,
    format: "pmtiles",
    sourceLayer: id,
    style: { color: "#000000" },
    ...over,
  } as LayerConfig;
}

/**
 * Run `body` inside a reactive root and dispose it afterwards. The stack binds
 * its map at construction, so the fake goes in here rather than at every call.
 */
async function withLayers(
  body: (layers: UseMapLayersResult) => Promise<void>,
  getMap: MapAccessor = noMap,
) {
  let dispose = () => {};
  const layers = createRoot((d) => {
    dispose = d;
    return useMapLayers(getMap);
  });
  try {
    await body(layers);
  } finally {
    dispose();
  }
}

describe("useMapLayers", () => {
  it("commits an entry before awaiting the data load", async () => {
    await withLayers(async (layers) => {
      const pending = layers.addLayer(config("a"));
      // Not awaited yet: the entry is already there. This is what lets the
      // export preview's reconcile loop use layerEntries() as its own
      // "already added?" check within one synchronous pass.
      expect(layers.layerEntries().map((e) => e.config.id)).toEqual(["a"]);
      await pending;
      expect(layers.layerEntries()).toHaveLength(1);
    });
  });

  it("is idempotent for an id already present", async () => {
    await withLayers(async (layers) => {
      await layers.addLayer(config("a"));
      await layers.addLayer(config("a"));
      expect(layers.layerEntries()).toHaveLength(1);
    });
  });

  it("re-runs an observer on every stack change, with no mirror to update", async () => {
    await withLayers(async (layers) => {
      const seen: string[][] = [];
      createEffect(() => seen.push(layers.layerEntries().map((e) => e.config.id)));

      await layers.addLayer(config("a"));
      await layers.addLayer(config("b"));
      layers.removeLayer("a");

      // Solid batches effects, so assert the settled value rather than each step.
      await Promise.resolve();
      expect(layers.layerEntries().map((e) => e.config.id)).toEqual(["b"]);
      expect(seen.length).toBeGreaterThan(0);
    });
  });

  it("toggles visibility and reports it on the next synchronous read", async () => {
    await withLayers(async (layers) => {
      await layers.addLayer(config("a"));
      expect(layers.hiddenIds().has("a")).toBe(false);

      layers.toggleLayer("a");
      // No await: the signal write landed, which is exactly what removed the
      // "run the map side effect inside the state updater" workaround.
      expect(layers.hiddenIds().has("a")).toBe(true);

      layers.toggleLayer("a");
      expect(layers.hiddenIds().has("a")).toBe(false);
    });
  });

  it("clears a removed layer's hidden, rule and timeseries state", async () => {
    await withLayers(async (layers) => {
      await layers.addLayer(config("a"));
      layers.hideLayer("a");
      layers.toggleDim("a");
      expect(layers.hiddenIds().has("a")).toBe(true);
      expect(layers.dimmedIds().has("a")).toBe(true);

      layers.removeLayer("a");
      expect(layers.layerEntries()).toHaveLength(0);
      expect(layers.hiddenIds().has("a")).toBe(false);
      expect(layers.hiddenRules().has("a")).toBe(false);
      // `dimmedIds` is deliberately NOT cleared — pinning the asymmetry so a
      // future change to removeLayer has to be a decision, not a slip. Re-adding
      // the layer therefore brings it back dimmed.
      expect(layers.dimmedIds().has("a")).toBe(true);
    });
  });

  it("plays a timeseries on from its initial step, looping back to start", async () => {
    // The Leefbaarometer opens on its latest year (2024 of 2015-2024): the first
    // play press must step from there, not from 2015 as if never configured.
    await withLayers(async (layers) => {
      await layers.addLayer(
        config("lbm", {
          sourceLayer: "Y%YEAR%",
          timeseries: { placeholder: "%YEAR%", start: 2015, end: 2024, step: 1, intervalMs: 1000, initial: 2023 },
        }),
      );
      layers.advanceStep("lbm");
      expect(layers.layerSteps().get("lbm")).toBe(2024);
      layers.advanceStep("lbm");
      expect(layers.layerSteps().get("lbm")).toBe(2015);
    });
  });

  it("steps a COG timeseries by swapping its source file in its own slot", async () => {
    // A COG has no source layers: each step is its own file, so the raster
    // source is replaced. The swap must keep the layer where it sat in the stack.
    const sources = new Map<string, { url?: string }>();
    const order: string[] = ["below", "above"];
    const map = {
      style: { _loaded: true },
      getStyle: () => ({ layers: order.map((id) => ({ id })) }),
      getSource: (id: string) => sources.get(id),
      getLayer: (id: string) => (order.includes(id) ? { id } : undefined),
      addSource: (id: string, spec: { url?: string }) => sources.set(id, spec),
      removeSource: (id: string) => sources.delete(id),
      addLayer: (spec: { id: string }, before?: string) => {
        const at = before ? order.indexOf(before) : -1;
        order.splice(at >= 0 ? at : order.length, 0, spec.id);
      },
      removeLayer: (id: string) => order.splice(order.indexOf(id), 1),
      moveLayer: () => {},
      setLayoutProperty: () => {},
      setPaintProperty: () => {},
      setFilter: () => {},
    } as unknown as NonNullable<ReturnType<MapAccessor>>;

    await withLayers(
      async (layers) => {
        await layers.addLayer(
          config("reeks", {
            format: "cog",
            source: "https://example.invalid/reeks/bau1_%YEAR%.cog.tif",
            sourceLayer: undefined,
            style: { opacity: 0.8 },
            timeseries: { placeholder: "%YEAR%", start: 2040, end: 2120, step: 10, intervalMs: 1000 },
          }),
        );
        const sourceUrl = () => sources.get("cog-source-reeks")?.url;
        expect(sourceUrl()).toBe("cog://https://example.invalid/reeks/bau1_2040.cog.tif");

        // Put it between two other layers, then step: it must stay there.
        order.splice(order.indexOf("cog-layer-reeks"), 1);
        order.splice(1, 0, "cog-layer-reeks");
        layers.setLayerStep("reeks", 2070);
        expect(sourceUrl()).toBe("cog://https://example.invalid/reeks/bau1_2070.cog.tif");
        expect(order).toEqual(["below", "cog-layer-reeks", "above"]);
        expect(layers.layerSteps().get("reeks")).toBe(2070);
      },
      () => map,
    );
  });

  it("keeps the entry when the map has mounted but its style has not", async () => {
    // Regression: moving a layer to the right map mounts that MapView
    // synchronously, so the accessor yields a live-but-unloaded map. Without a
    // styleReady guard addSource throws, addLayer rolls the entry back, and the
    // right map unmounts again — the layer just disappears.
    await withLayers(
      async (layers) => {
        await layers.addLayer(config("a"));
        expect(layers.layerEntries().map((e) => e.config.id)).toEqual(["a"]);
      },
      () => unloadedMap(),
    );
  });

  it("appends verbatim with atEnd, preserving a caller's ordering", async () => {
    await withLayers(async (layers) => {
      await layers.addLayer(config("bottom"), { atEnd: true });
      await layers.addLayer(config("top"), { atEnd: true });
      expect(layers.layerEntries().map((e) => e.config.id)).toEqual(["bottom", "top"]);
    });
  });

  describe("replaceLayer", () => {
    /**
     * A loaded-style map holding COG layers, with an `idle` event the test fires
     * by hand — standing in for "every tile in view loaded, fades finished".
     */
    function idleMap() {
      const sources = new Map<string, unknown>();
      const order: string[] = [];
      let idleListeners: Array<() => void> = [];
      const map = {
        style: { _loaded: true },
        getStyle: () => ({ layers: order.map((id) => ({ id })) }),
        getSource: (id: string) => sources.get(id),
        getLayer: (id: string) => (order.includes(id) ? { id } : undefined),
        addSource: (id: string, spec: unknown) => sources.set(id, spec),
        removeSource: (id: string) => sources.delete(id),
        addLayer: (spec: { id: string }) => order.push(spec.id),
        removeLayer: (id: string) => order.splice(order.indexOf(id), 1),
        moveLayer: () => {},
        setLayoutProperty: () => {},
        setPaintProperty: () => {},
        setFilter: () => {},
        once: (event: string, fn: () => void) => {
          if (event === "idle") idleListeners.push(fn);
        },
        off: (event: string, fn: () => void) => {
          if (event === "idle") idleListeners = idleListeners.filter((l) => l !== fn);
        },
      } as unknown as NonNullable<ReturnType<MapAccessor>>;
      const emitIdle = async () => {
        const listeners = idleListeners;
        idleListeners = [];
        for (const l of listeners) l();
        // Let the awaiting replaceLayer calls run their continuation.
        await new Promise((r) => setTimeout(r, 0));
      };
      return { map, order, emitIdle };
    }

    const cog = (id: string) =>
      config(id, { format: "cog", source: `https://example.invalid/${id}.cog.tif`, sourceLayer: undefined });
    const ids = (layers: UseMapLayersResult) => layers.layerEntries().map((e) => e.config.id);

    it("takes the old layer's place and retires it at once without a map", async () => {
      await withLayers(async (layers) => {
        await layers.addLayer(config("below"), { atEnd: true });
        await layers.addLayer(config("old"), { atEnd: true });
        await layers.addLayer(config("above"), { atEnd: true });
        await layers.replaceLayer("old", config("new"));
        expect(ids(layers)).toEqual(["below", "new", "above"]);
      });
    });

    it("adds plainly when the layer to replace is not there", async () => {
      await withLayers(async (layers) => {
        await layers.replaceLayer("missing", config("new"));
        expect(ids(layers)).toEqual(["new"]);
      });
    });

    it("keeps the old layer underneath until the map is idle", async () => {
      const { map, order, emitIdle } = idleMap();
      await withLayers(async (layers) => {
        await layers.addLayer(cog("old"), { atEnd: true });
        const done = layers.replaceLayer("old", cog("new"));

        // Both drawn: the new one on top, the old one still showing through.
        expect(ids(layers)).toEqual(["old", "new"]);
        expect(order).toEqual(["cog-layer-old", "cog-layer-new"]);

        await emitIdle();
        await done;
        expect(ids(layers)).toEqual(["new"]);
        expect(order).toEqual(["cog-layer-new"]);
      }, () => map);
    });

    it("retires a whole chain of quick replaces once the last one is drawn", async () => {
      const { map, emitIdle } = idleMap();
      await withLayers(async (layers) => {
        await layers.addLayer(cog("a"), { atEnd: true });
        void layers.replaceLayer("a", cog("b"));
        void layers.replaceLayer("b", cog("c"));
        expect(ids(layers)).toEqual(["a", "b", "c"]);

        await emitIdle();
        expect(ids(layers)).toEqual(["c"]);
      }, () => map);
    });

    it("removing a pending replacement also removes what it was replacing", async () => {
      const { map } = idleMap();
      await withLayers(async (layers) => {
        await layers.addLayer(cog("old"), { atEnd: true });
        void layers.replaceLayer("old", cog("new"));
        layers.removeLayer("new");
        expect(ids(layers)).toEqual([]);
      }, () => map);
    });
  });

  it("keeps two instances independent, as the two map panes require", async () => {
    await withLayers(async (left) => {
      await withLayers(async (right) => {
        await left.addLayer(config("a"));
        expect(left.layerEntries()).toHaveLength(1);
        expect(right.layerEntries()).toHaveLength(0);
      });
    });
  });
});

describe("nativeLayerIdsByBand", () => {
  // The reliëf composite: terrain fill below the basemap labels/roads, road
  // lines above them. A restack judged per entry sent both below, so the
  // basemap's road overlay drew over the road gradients.
  it("bands each composite child by its own beforeid", () => {
    const relief = config("relief", {
      format: "composite",
      layers: [
        config("relief__c0", { geometryType: "polygon" }),
        config("relief__c1", { geometryType: "line", beforeid: "foreground-layers" }),
      ],
    });
    const bands = nativeLayerIdsByBand(relief);
    expect(bands.below.length).toBeGreaterThan(0);
    expect(bands.foreground.length).toBeGreaterThan(0);
    expect(bands.below.every((id) => id.includes("relief__c0"))).toBe(true);
    expect(bands.foreground.every((id) => id.includes("relief__c1"))).toBe(true);
  });

  it("keeps a plain entry in its own band", () => {
    expect(nativeLayerIdsByBand(config("a")).foreground).toEqual([]);
    const fg = nativeLayerIdsByBand(config("b", { beforeid: "foreground-layers" }));
    expect(fg.below).toEqual([]);
    expect(fg.foreground.length).toBeGreaterThan(0);
  });
});
