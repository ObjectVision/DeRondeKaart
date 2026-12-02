import { createEffect, createMemo, onCleanup, type Accessor } from "solid-js";
import type { MapLayerMouseEvent, MapViewHandle } from "@/components/map/map-view-config";
import type { LayerEntry } from "./use-map-layers";
import { buildNativeLayerDefs, expandForMapQueries, isNativeVectorFormat, canHighlight } from "@/layers";
import { geojsonLayerIds } from "@/layers/geojson-layer";
import type { LayerConfig } from "@/layers";

/**
 * Drives the map cursor to `pointer` over clickable features: layers with
 * `featureinfo` that are not excluded from picking, plus the dashboard's
 * comparison areas, which are clickable through a different path.
 *
 * The cursor is written straight onto the canvas: a cheap
 * `queryRenderedFeatures` per mousemove decides, and clearing it back to `""`
 * (NOT "grab") hands control to MapLibre's own stylesheet, which is what draws
 * grab/grabbing during a drag-pan. Writing "grab" explicitly would freeze the
 * cursor and break `grabbing`.
 *
 * A crosshair while a draw tool is armed outranks this and is applied by App;
 * `drawMode` is checked here so a hover never overwrites it.
 *
 * Leaving the map canvas (onto the sidebar, titlebar, a panel) clears both the
 * cursor and the hover outline: no further `mousemove` arrives once the pointer
 * is off the canvas, so without this the last hovered feature stays outlined.
 */
export interface UseHoverCursorResult {
  handleMouseMove: (event: MapLayerMouseEvent) => void;
}

export function useHoverCursor(
  layerEntries: Accessor<LayerEntry[]>,
  mapView: Accessor<MapViewHandle | null>,
  /**
   * Called with the highlightable feature under the pointer, or (null, null)
   * when there is none. Optional: the cursor works without a highlight driver.
   */
  onHover?: (config: LayerConfig | null, featureId: string | number | null) => void,
  /**
   * Whether a click here would select a dashboard comparison area. Those layers
   * set `excludeFromPicking` — they open the panel rather than a popup — so the
   * clickable set below does not see them, yet they are just as clickable and
   * must show the same pointer.
   */
  isSelectableAt?: (point: MapLayerMouseEvent["point"]) => boolean,
): UseHoverCursorResult {
  // Highlightable layers, independent of whether they answer clicks.
  const highlightEntries = createMemo(() =>
    expandForMapQueries(layerEntries()).filter((e) => canHighlight(e.config)),
  );

  // Clickable set: same filter as use-feature-pick.ts. Composite entries are
  // expanded to their children (the configs actually on the map), with the
  // parent's featureinfo/excludeFromPicking deciding clickability.
  const clickableEntries = createMemo(() =>
    expandForMapQueries(layerEntries()).filter(
      (e) => e.featureinfo && e.config.format !== "cog" && !e.excludeFromPicking,
    ),
  );

  function handleMouseMove(event: MapLayerMouseEvent) {
    const handle = mapView();
    const map = handle?.map();
    if (!map) return;

    // An armed draw tool owns the cursor; don't fight it.
    if (handle?.drawMode()) return;

    const canvas = map.getCanvas();
    const layerIds: string[] = [];
    for (const entry of clickableEntries()) {
      if (isNativeVectorFormat(entry.config.format)) {
        for (const def of buildNativeLayerDefs(entry.config)) {
          if (map.getLayer(def.id)) layerIds.push(def.id);
        }
      } else if (entry.config.format === "geojson") {
        for (const id of geojsonLayerIds(entry.config)) {
          if (map.getLayer(id)) layerIds.push(id);
        }
      }
    }

    // Highlightable layers are hovered even when they answer no click: the
    // two flags are independent, and an outline that only appeared on
    // clickable layers would look arbitrary.
    const highlightIds: string[] = [];
    for (const entry of highlightEntries()) {
      for (const def of buildNativeLayerDefs(entry.config)) {
        if (map.getLayer(def.id)) highlightIds.push(def.id);
      }
    }

    if (layerIds.length === 0 && highlightIds.length === 0) {
      canvas.style.cursor = isSelectableAt?.(event.point) ? "pointer" : "";
      onHover?.(null, null);
      return;
    }

    // One query covering both sets, then split by which layer answered — the
    // cursor must only respond to clickable layers.
    const queryIds = [...new Set([...layerIds, ...highlightIds])];
    const features = map.queryRenderedFeatures(event.point, { layers: queryIds });

    const clickable = new Set(layerIds);
    const overClickable =
      features.some((f) => clickable.has(f.layer.id)) || Boolean(isSelectableAt?.(event.point));
    canvas.style.cursor = overClickable ? "pointer" : "";

    if (onHover) {
      const hit = features.find((f) => highlightIds.includes(f.layer.id));
      const config = hit
        ? highlightEntries().find((e) =>
            buildNativeLayerDefs(e.config).some((d) => d.id === hit.layer.id),
          )?.config ?? null
        : null;
      onHover(config, hit?.id ?? null);
    }
  }

  // Tracks `mapView()?.map()`, so a map that mounts later (the right pane)
  // gets the listener as soon as it exists.
  createEffect(() => {
    const handle = mapView();
    const map = handle?.map();
    if (!map) return;

    const clearOnLeave = () => {
      if (!handle?.drawMode()) map.getCanvas().style.cursor = "";
      onHover?.(null, null);
    };

    map.on("mouseout", clearOnLeave);
    onCleanup(() => map.off("mouseout", clearOnLeave));
  });

  return { handleMouseMove };
}
