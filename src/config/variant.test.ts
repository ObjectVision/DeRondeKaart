import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  configPath,
  initVariants,
  isVariantId,
  setVariant,
  variantCacheKey,
  variantId,
  variantsConfig,
  variantPickLayer,
  variantStudyArea,
  variantTitlebar,
} from "./variant";
import type { VariantsConfig } from "./map-config";

const TWO: VariantsConfig = {
  default: "2025",
  items: [
    { id: "2025", label: "Startanalyse 2025" },
    { id: "2026", label: "Startanalyse 2026" },
  ],
};

/** Point window.location.search at `query` for the duration of one test. */
function withSearch(query: string) {
  window.history.replaceState({}, "", query ? `/?${query}` : "/");
}

describe("config variants", () => {
  beforeEach(() => {
    withSearch("");
    initVariants(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("a project with no variants", () => {
    it("has no active variant", () => {
      expect(variantId()).toBeNull();
      expect(variantsConfig()).toBeNull();
    });

    // The regression guard for every existing project: their config fetches
    // must stay at the site root, byte-identical to before this feature.
    it("resolves config paths at the site root", () => {
      expect(configPath("layers.json")).toBe("/layers.json");
      expect(configPath("navigation.json")).toBe("/navigation.json");
      expect(configPath("map.json")).toBe("/map.json");
    });

    it("shares one cache key across every file", () => {
      expect(variantCacheKey("layers.json")).toBe("");
      expect(variantCacheKey("map.json")).toBe("");
    });

    it("refuses to switch", () => {
      expect(setVariant("2026")).toBe(false);
      expect(variantId()).toBeNull();
    });
  });

  describe("initial selection", () => {
    it("uses variants.default when the URL names none", () => {
      initVariants(TWO);
      expect(variantId()).toBe("2025");
    });

    it("uses the URL parameter when it names a declared variant", () => {
      withSearch("variant=2026");
      initVariants(TWO);
      expect(variantId()).toBe("2026");
    });

    it("falls back to the default for an unknown URL variant", () => {
      withSearch("variant=1999");
      initVariants(TWO);
      expect(variantId()).toBe("2025");
      expect(console.warn).toHaveBeenCalled();
    });

    it("falls back to the first item when no default is declared", () => {
      initVariants({ items: TWO.items });
      expect(variantId()).toBe("2025");
    });

    // jsdom serves the page from "localhost", so that is the host under test.
    const BY_HOST: VariantsConfig = {
      default: "2025",
      items: [TWO.items[0], { ...TWO.items[1], hosts: ["localhost"] }],
    };

    it("opens the variant whose hosts list this hostname", () => {
      initVariants(BY_HOST);
      expect(variantId()).toBe("2026");
    });

    it("lets the URL parameter beat the hostname", () => {
      withSearch("variant=2025");
      initVariants(BY_HOST);
      expect(variantId()).toBe("2025");
    });

    it("uses the default when no variant lists this hostname", () => {
      initVariants({
        default: "2025",
        items: [TWO.items[0], { ...TWO.items[1], hosts: ["elders.example.nl"] }],
      });
      expect(variantId()).toBe("2025");
    });

    it("treats an empty items list as no variants at all", () => {
      initVariants({ items: [] });
      expect(variantId()).toBeNull();
    });
  });

  describe("with variants active", () => {
    beforeEach(() => initVariants(TWO));

    it("prefixes only the per-variant files", () => {
      expect(configPath("layers.json")).toBe("/2025/layers.json");
      expect(configPath("navigation.json")).toBe("/2025/navigation.json");
      // Shared across variants — must stay at the root or every project's
      // map.json/filter.json/charts.json would 404 under a variant.
      expect(configPath("map.json")).toBe("/map.json");
      expect(configPath("filter.json")).toBe("/filter.json");
      expect(configPath("charts.json")).toBe("/charts.json");
    });

    it("re-resolves paths after a switch", () => {
      expect(setVariant("2026")).toBe(true);
      expect(variantId()).toBe("2026");
      expect(configPath("layers.json")).toBe("/2026/layers.json");
      expect(configPath("map.json")).toBe("/map.json");
    });

    it("keys per-variant files by variant and shared files by nothing", () => {
      expect(variantCacheKey("layers.json")).toBe("2025");
      expect(variantCacheKey("map.json")).toBe("");
      setVariant("2026");
      expect(variantCacheKey("layers.json")).toBe("2026");
      expect(variantCacheKey("map.json")).toBe("");
    });

    it("rejects an unknown id without changing the active variant", () => {
      expect(setVariant("1999")).toBe(false);
      expect(variantId()).toBe("2025");
      expect(console.warn).toHaveBeenCalled();
    });

    it("reports no-change when asked for the variant already active", () => {
      expect(setVariant("2025")).toBe(false);
      expect(variantId()).toBe("2025");
    });

    it("recognises declared ids", () => {
      expect(isVariantId("2025")).toBe(true);
      expect(isVariantId("2026")).toBe(true);
      expect(isVariantId("2027")).toBe(false);
    });
  });
});

describe("variantStudyArea", () => {
  const WITH_OVERRIDE: VariantsConfig = {
    default: "a",
    items: [
      { id: "a", label: "A" },
      { id: "b", label: "B", studyarea: "b_area" },
    ],
  };

  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    initVariants(undefined);
    vi.restoreAllMocks();
  });

  it("returns the root id for a project without variants", () => {
    initVariants(undefined);
    expect(variantStudyArea("root_area")).toBe("root_area");
  });

  it("falls back to the root id for a variant without an override", () => {
    initVariants(WITH_OVERRIDE);
    expect(variantStudyArea("root_area")).toBe("root_area");
  });

  it("follows the active variant across a switch", () => {
    initVariants(WITH_OVERRIDE);
    setVariant("b");
    expect(variantStudyArea("root_area")).toBe("b_area");
    setVariant("a");
    expect(variantStudyArea("root_area")).toBe("root_area");
  });

  it("gives an override even when the root names none", () => {
    initVariants(WITH_OVERRIDE);
    setVariant("b");
    expect(variantStudyArea(undefined)).toBe("b_area");
  });
});

describe("variantPickLayer", () => {
  const WITH_OVERRIDE: VariantsConfig = {
    default: "a",
    items: [
      { id: "a", label: "A" },
      { id: "b", label: "B", pickLayer: "b_pick" },
    ],
  };

  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    initVariants(undefined);
    vi.restoreAllMocks();
  });

  it("returns the root id for a project without variants", () => {
    initVariants(undefined);
    expect(variantPickLayer("root_pick")).toBe("root_pick");
  });

  it("follows the active variant across a switch", () => {
    initVariants(WITH_OVERRIDE);
    expect(variantPickLayer(undefined)).toBeUndefined();
    setVariant("b");
    expect(variantPickLayer(undefined)).toBe("b_pick");
    setVariant("a");
    expect(variantPickLayer("root_pick")).toBe("root_pick");
  });
});

describe("variantTitlebar", () => {
  const ROOT = { active: true, title: "Root" };
  const OWN = { active: true, title: "Kennemerland & IJmond" };
  const WITH_OVERRIDE: VariantsConfig = {
    default: "a",
    items: [
      { id: "a", label: "A" },
      { id: "b", label: "B", titlebar: OWN },
    ],
  };

  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    initVariants(undefined);
    vi.restoreAllMocks();
  });

  it("returns the root bar for a project without variants", () => {
    initVariants(undefined);
    expect(variantTitlebar(ROOT)).toBe(ROOT);
  });

  it("follows the active variant across a switch", () => {
    initVariants(WITH_OVERRIDE);
    expect(variantTitlebar(undefined)).toBeUndefined();
    expect(variantTitlebar(ROOT)).toBe(ROOT);
    setVariant("b");
    expect(variantTitlebar(ROOT)).toBe(OWN);
  });
});
