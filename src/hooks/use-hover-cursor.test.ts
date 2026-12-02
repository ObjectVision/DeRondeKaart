import { describe, expect, it, vi } from "vitest";
import { createRoot } from "solid-js";

import { useHoverCursor } from "@/hooks/use-hover-cursor";
import type { MapViewHandle } from "@/components/map/map-view-config";

/** Minimal MapLibre stand-in: records listeners and owns a canvas. */
function fakeMap(drawMode = false) {
  const listeners = new Map<string, Set<() => void>>();
  const canvas = document.createElement("canvas");
  const map = {
    on: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(fn);
    },
    off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    getCanvas: () => canvas,
    getLayer: () => undefined,
    queryRenderedFeatures: () => [],
  };
  const handle = {
    map: () => map,
    drawMode: () => drawMode,
    setDrawMode: () => {},
  } as unknown as MapViewHandle;
  return {
    canvas,
    mapView: () => handle,
    fire: (type: string) => listeners.get(type)?.forEach((fn) => fn()),
    count: (type: string) => listeners.get(type)?.size ?? 0,
  };
}

/** Mount the hook; effects run once createRoot returns, so assert after it. */
function mount(m: ReturnType<typeof fakeMap>, onHover?: () => void) {
  return createRoot((dispose) => {
    useHoverCursor(() => [], m.mapView, onHover);
    return dispose;
  });
}

describe("useHoverCursor: leaving the map", () => {
  it("clears the hover outline and the cursor on mouseout", () => {
    const m = fakeMap();
    const onHover = vi.fn();
    const dispose = mount(m, onHover);
    m.canvas.style.cursor = "pointer";
    m.fire("mouseout");
    expect(onHover).toHaveBeenCalledWith(null, null);
    expect(m.canvas.style.cursor).toBe("");
    dispose();
  });

  it("leaves an armed draw tool's cursor alone but still clears the hover", () => {
    const m = fakeMap(true);
    const onHover = vi.fn();
    const dispose = mount(m, onHover);
    m.canvas.style.cursor = "crosshair";
    m.fire("mouseout");
    expect(onHover).toHaveBeenCalledWith(null, null);
    expect(m.canvas.style.cursor).toBe("crosshair");
    dispose();
  });

  it("removes the listener when disposed", () => {
    const m = fakeMap();
    const dispose = mount(m);
    expect(m.count("mouseout")).toBe(1);
    dispose();
    expect(m.count("mouseout")).toBe(0);
  });
});
