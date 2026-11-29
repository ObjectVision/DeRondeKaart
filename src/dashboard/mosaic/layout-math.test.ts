import { describe, expect, it } from "vitest";

import { effectiveColumns, plotWidth } from "@/dashboard/mosaic/layout-math";

describe("effectiveColumns", () => {
  it("uses the requested columns before the row is measured", () => {
    expect(effectiveColumns(null, 4, 170)).toBe(4);
    expect(effectiveColumns(0, 4, 170)).toBe(4);
  });

  it("keeps every column on a wide row", () => {
    expect(effectiveColumns(1300, 4, 170)).toBe(4);
  });

  it("fits as many columns as the minimum width allows", () => {
    // 4 × 170 + 3 × 12 = 716 fits exactly; one pixel less does not.
    expect(effectiveColumns(716, 4, 170, 12)).toBe(4);
    expect(effectiveColumns(715, 4, 170, 12)).toBe(3);
    expect(effectiveColumns(360, 4, 170, 12)).toBe(2);
  });

  it("never drops below one column", () => {
    expect(effectiveColumns(120, 3, 200)).toBe(1);
  });
});

describe("plotWidth", () => {
  it("fills the container when the spec names no width", () => {
    expect(plotWidth(330.6, undefined)).toBe(330);
  });

  it("treats the spec width as a maximum", () => {
    expect(plotWidth(1200, 900)).toBe(900);
    expect(plotWidth(330, 900)).toBe(330);
  });

  it("falls back to the spec width before measuring", () => {
    expect(plotWidth(null, 900)).toBe(900);
    expect(plotWidth(null, undefined)).toBeNull();
  });
});
