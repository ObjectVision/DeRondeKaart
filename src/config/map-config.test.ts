import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_TOOLS,
  complementaryDashboardEnabled,
  layerInfoButton,
  loadMapConfig,
  searchProvider,
  standaloneDashboardEnabled,
} from "@/config/map-config";
import { TOOL_NAMES } from "@/tools/tool-names";

/**
 * `loadMapConfig` fetches `/map.json` and writes module-level caches for the
 * icon accessors. Each test stubs fetch with its own body; nothing here reads
 * those caches, so the writes are harmless.
 */
function stubMapJson(body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      statusText: "OK",
      json: async () => body,
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("map.json dashboard capability", () => {
  it("defaults to off when the key is absent", async () => {
    stubMapJson({ center: [5, 52], zoom: 7 });
    const config = await loadMapConfig();
    expect(config.dashboard).toBe("off");
  });

  it.each(["off", "standalone", "complementary", "both"] as const)(
    "accepts %s",
    async (value) => {
      stubMapJson({ dashboard: value });
      const config = await loadMapConfig();
      expect(config.dashboard).toBe(value);
    },
  );

  it("warns and falls back to off on an unknown value", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ dashboard: "dashboards-please" });
    const config = await loadMapConfig();
    expect(config.dashboard).toBe("off");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid "dashboard"'));
  });

  it("maps each mode to the two entry points", () => {
    expect(standaloneDashboardEnabled("off")).toBe(false);
    expect(standaloneDashboardEnabled("standalone")).toBe(true);
    expect(standaloneDashboardEnabled("complementary")).toBe(false);
    expect(standaloneDashboardEnabled("both")).toBe(true);

    expect(complementaryDashboardEnabled("off")).toBe(false);
    expect(complementaryDashboardEnabled("standalone")).toBe(false);
    expect(complementaryDashboardEnabled("complementary")).toBe(true);
    expect(complementaryDashboardEnabled("both")).toBe(true);
  });
});

describe('map.json variants', () => {
  it("is undefined when the key is absent, leaving the project single-dataset", async () => {
    stubMapJson({ center: [5, 52], zoom: 7 });
    const config = await loadMapConfig();
    expect(config.variants).toBeUndefined();
  });

  it("accepts a well-formed block and defaults to the declared default", async () => {
    stubMapJson({
      variants: {
        default: "2026",
        items: [
          { id: "2025", label: "Startanalyse 2025" },
          { id: "2026", label: "Startanalyse 2026" },
        ],
      },
    });
    const config = await loadMapConfig();
    expect(config.variants?.default).toBe("2026");
    expect(config.variants?.items.map((i) => i.id)).toEqual(["2025", "2026"]);
  });

  it("falls back to the first item when default names an unknown id", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({
      variants: { default: "1999", items: [{ id: "2025", label: "A" }] },
    });
    const config = await loadMapConfig();
    expect(config.variants?.default).toBe("2025");
  });

  it("labels a variant by its id when no label is given", async () => {
    stubMapJson({ variants: { items: [{ id: "2025" }] } });
    const config = await loadMapConfig();
    expect(config.variants?.items[0].label).toBe("2025");
  });

  // Ids become URL path segments, so a traversal attempt must not survive
  // validation and reach configPath().
  it.each([" ", "..", "../secret", "a/b", ""])(
    "rejects the unsafe id %j",
    async (id) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      stubMapJson({ variants: { items: [{ id, label: "x" }] } });
      const config = await loadMapConfig();
      expect(config.variants).toBeUndefined();
    },
  );

  it("drops a duplicate id rather than shadowing the first", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({
      variants: {
        items: [
          { id: "2025", label: "First" },
          { id: "2025", label: "Second" },
        ],
      },
    });
    const config = await loadMapConfig();
    expect(config.variants?.items).toHaveLength(1);
    expect(config.variants?.items[0].label).toBe("First");
  });

  it("keeps valid hosts lowercased and drops invalid ones and repeats", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({
      variants: {
        items: [
          { id: "a", hosts: ["Kaart.Example.NL", "not a host", 42, "kaart.example.nl"] },
          { id: "b", hosts: ["kaart.example.nl", "b.example.nl"] },
          { id: "c", hosts: "c.example.nl" },
        ],
      },
    });
    const config = await loadMapConfig();
    const [a, b, c] = config.variants!.items;
    expect(a.hosts).toEqual(["kaart.example.nl"]);
    // Already claimed by "a": first one wins, so the host stays unambiguous.
    expect(b.hosts).toEqual(["b.example.nl"]);
    expect(c.hosts).toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
  });

  it.each([null, 42, "2026", [], { items: "no" }, { items: [] }])(
    "ignores the malformed block %j",
    async (variants) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      stubMapJson({ variants });
      const config = await loadMapConfig();
      expect(config.variants).toBeUndefined();
    },
  );
});

/**
 * A variant may override the boot flags `text_to_tool` / `speech_to_text` —
 * woonzorglimburg's `ontwikkel` turns on the text and speech tooling that
 * `publiek` keeps off. The override follows the variant the page OPENS in.
 */
describe("map.json per-variant boot flags", () => {
  const MODELS = {
    needleWeights: "https://example.test/needle.cact",
    voskModel: "https://example.test/vosk.tar.gz",
  };

  function projectWith(ontwikkel: Record<string, unknown>) {
    return {
      text_to_tool: false,
      speech_to_text: false,
      modelUrls: MODELS,
      variants: {
        default: "publiek",
        items: [{ id: "publiek" }, { id: "ontwikkel", ...ontwikkel }],
      },
    };
  }

  /** Open the page as if at `?variant=<id>`; restored after each test. */
  function openAs(id: string) {
    window.history.replaceState({}, "", `/?variant=${id}`);
  }

  afterEach(() => window.history.replaceState({}, "", "/"));

  it("applies the opened variant's overrides", async () => {
    stubMapJson(projectWith({ text_to_tool: true, speech_to_text: true }));
    openAs("ontwikkel");
    const config = await loadMapConfig();
    expect(config.textToTool).toBe(true);
    expect(config.speechToText).toBe(true);
    expect(config.variants?.items[1]).toMatchObject({ textToTool: true, speechToText: true });
  });

  it("keeps the root values for a variant without overrides", async () => {
    stubMapJson(projectWith({ text_to_tool: true, speech_to_text: true }));
    openAs("publiek");
    const config = await loadMapConfig();
    expect(config.textToTool).toBe(false);
    expect(config.speechToText).toBe(false);
  });

  it("uses the default variant's overrides when the URL names none", async () => {
    stubMapJson({
      ...projectWith({}),
      variants: { default: "ontwikkel", items: [{ id: "publiek" }, { id: "ontwikkel", text_to_tool: true }] },
    });
    const config = await loadMapConfig();
    expect(config.textToTool).toBe(true);
  });

  it("still holds an override to the speech-needs-text rule", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson(projectWith({ speech_to_text: true }));
    openAs("ontwikkel");
    const config = await loadMapConfig();
    expect(config.speechToText).toBe(false);
  });

  it("still disables an override that has no model to load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ ...projectWith({ text_to_tool: true }), modelUrls: {} });
    openAs("ontwikkel");
    const config = await loadMapConfig();
    expect(config.textToTool).toBe(false);
  });

  it("warns about and ignores a non-boolean override", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson(projectWith({ text_to_tool: "yes" }));
    openAs("ontwikkel");
    const config = await loadMapConfig();
    expect(config.textToTool).toBe(false);
    expect(config.variants?.items[1]).not.toHaveProperty("textToTool");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid "text_to_tool"'));
  });
});

/**
 * `mapControls.searchCountries` limits the location search to given countries.
 *
 * Validated rather than passed through because Nominatim answers an unknown
 * code with an empty result set: a typo like "NLD" would return nothing on
 * every search and read as a broken search box, with nothing to explain it.
 */
describe("map.json mapControls.searchCountries", () => {
  it("is empty when the key is absent, searching the whole world", async () => {
    stubMapJson({ mapControls: { search: true, zoom: false } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchCountries).toEqual([]);
  });

  it("keeps the configured codes", async () => {
    stubMapJson({ mapControls: { searchCountries: ["nl"] } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchCountries).toEqual(["nl"]);
  });

  it("normalises case and surrounding space", async () => {
    stubMapJson({ mapControls: { searchCountries: ["NL", " De "] } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchCountries).toEqual(["nl", "de"]);
  });

  it("drops duplicates", async () => {
    stubMapJson({ mapControls: { searchCountries: ["nl", "NL"] } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchCountries).toEqual(["nl"]);
  });

  it("drops malformed codes and keeps the good ones", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ mapControls: { searchCountries: ["nl", "NLD", "Netherlands", 42] } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchCountries).toEqual(["nl"]);
    expect(warn).toHaveBeenCalled();
  });

  it.each([null, 42, "nl", { nl: true }])(
    "ignores the non-array value %j",
    async (searchCountries) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      stubMapJson({ mapControls: { searchCountries } });
      const config = await loadMapConfig();
      expect(config.mapControls.searchCountries).toEqual([]);
    },
  );
});

/**
 * `mapControls.searchFilter` — the pdok provider's counterpart to
 * searchCountries.
 *
 * Only the type is validated. The content is a Solr filter query naming an
 * arbitrary field, and PDOK answers an unknown field or value with an empty
 * result set rather than an error, so nothing here can tell a good filter from
 * a broken one. These cases pin the parts that CAN be checked.
 */
describe("map.json mapControls.searchFilter", () => {
  it("is empty when the key is absent, searching the whole country", async () => {
    stubMapJson({ mapControls: { searchProvider: "pdok" } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchFilter).toBe("");
  });

  // Verbatim: quoting and syntax belong to the author, and rewriting any of it
  // would be a second Solr dialect to keep in step with PDOK's.
  it("keeps the configured filter exactly as written", async () => {
    stubMapJson({ mapControls: { searchFilter: 'gemeentenaam:("Venlo" OR "Roermond")' } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchFilter).toBe('gemeentenaam:("Venlo" OR "Roermond")');
  });

  /**
   * A blank or whitespace-only value means "no filter", not "filter on
   * nothing" — sending it as an `fq` would replace PDOK's default type filter
   * with nothing and quietly widen the search.
   */
  it.each(["", "   "])("treats the blank value %j as no filter", async (searchFilter) => {
    stubMapJson({ mapControls: { searchFilter } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchFilter).toBe("");
  });

  it.each([null, 42, ["Limburg"], { provincienaam: "Limburg" }])(
    "ignores the non-string value %j",
    async (searchFilter) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      stubMapJson({ mapControls: { searchFilter } });
      const config = await loadMapConfig();
      expect(config.mapControls.searchFilter).toBe("");
      expect(warn).toHaveBeenCalled();
    },
  );
});

/**
 * The five-tool ceiling.
 *
 * Measured against the real model: with six tools `needle_init` returns 1 and
 * the command bar silently answers nothing ever again, falling back to a
 * location search with no error anywhere. A config is the one place that number
 * can be exceeded, so it is the place to clamp it.
 */
describe("map.json tools", () => {
  it("defaults to every tool", async () => {
    stubMapJson({});
    const config = await loadMapConfig();
    expect(config.tools).toEqual([...TOOL_NAMES]);
  });

  it("keeps a configured subset", async () => {
    stubMapJson({ tools: ["open_layer", "close_layer"] });
    const config = await loadMapConfig();
    expect(config.tools).toEqual(["open_layer", "close_layer"]);
  });

  it("drops unknown names with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ tools: ["open_layer", "delete_everything"] });
    const config = await loadMapConfig();
    expect(config.tools).toEqual(["open_layer"]);
    expect(warn).toHaveBeenCalled();
  });

  it("drops duplicates", async () => {
    stubMapJson({ tools: ["open_layer", "open_layer"] });
    const config = await loadMapConfig();
    expect(config.tools).toEqual(["open_layer"]);
  });

  /**
   * The whole catalogue must stay shippable: the day a fifth and sixth tool are
   * added, `tools: undefined` would hand the model more than it accepts.
   */
  it("never lets the default exceed what the model accepts", () => {
    expect(TOOL_NAMES.length).toBeLessThanOrEqual(MAX_TOOLS);
  });

  it("leaves a full, legitimate set alone", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ tools: [...TOOL_NAMES] });
    const config = await loadMapConfig();

    expect(config.tools).toEqual([...TOOL_NAMES]);
    expect(warn).not.toHaveBeenCalled();
  });
});

/**
 * The clamp itself, against `validateTools` rather than `loadMapConfig`.
 *
 * Four tool names exist, so no `map.json` can carry six valid ones and the cap
 * is unreachable through the config path — a test written there passes whether
 * the clamp is present or deleted. Driving the validator directly, with the
 * name list stubbed to a longer one, is what actually exercises it.
 */
describe("the tool ceiling", () => {
  it("keeps the default catalogue within the model's limit", () => {
    expect(TOOL_NAMES.length).toBeLessThanOrEqual(MAX_TOOLS);
  });

  it("clamps an over-long list and says what it dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Six distinct names, as a future catalogue would have.
    const many = [
      "zoom_to_location",
      "open_layer",
      "close_layer",
      "search_layers",
      "set_basemap",
      "download_data",
    ];
    vi.doMock("@/tools/tool-names", () => ({
      TOOL_NAMES: many,
      isToolName: (v: string) => many.includes(v),
    }));
    vi.resetModules();
    const { validateTools, MAX_TOOLS: cap } = await import("@/config/map-config");

    const kept = validateTools(many);

    expect(kept).toHaveLength(cap);
    expect(kept).toEqual(many.slice(0, cap));
    // The surplus must be named, or a config author has no way to know which
    // tools stopped working.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("download_data"));
    vi.doUnmock("@/tools/tool-names");
    vi.resetModules();
  });
});

/**
 * `mapControls.searchProvider` picks the geocoding backend.
 *
 * The default is load-bearing: it must stay `"nominatim"`, because a project
 * that says nothing about a provider is entitled to the search it already had.
 * A default flipping to `"pdok"` would silently make every non-Dutch project's
 * search Netherlands-only.
 */
describe("map.json mapControls.searchProvider", () => {
  it("defaults to nominatim, preserving the search a silent config already had", async () => {
    stubMapJson({ mapControls: { search: true } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchProvider).toBe("nominatim");
    expect(searchProvider()).toBe("nominatim");
  });

  it("accepts pdok and publishes it through the accessor", async () => {
    stubMapJson({ mapControls: { searchProvider: "pdok" } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchProvider).toBe("pdok");
    expect(searchProvider()).toBe("pdok");
  });

  it.each(["google", "", 42, null, true])(
    "warns and falls back for the invalid value %j",
    async (value) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      stubMapJson({ mapControls: { searchProvider: value } });
      const config = await loadMapConfig();
      expect(config.mapControls.searchProvider).toBe("nominatim");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("searchProvider"));
    },
  );

  /**
   * The two keys are independent. `searchCountries` means nothing to PDOK, but
   * it must survive so a project can switch back without re-entering it.
   */
  it("keeps searchCountries intact alongside pdok", async () => {
    stubMapJson({ mapControls: { searchProvider: "pdok", searchCountries: ["nl"] } });
    const config = await loadMapConfig();
    expect(config.mapControls.searchProvider).toBe("pdok");
    expect(config.mapControls.searchCountries).toEqual(["nl"]);
  });
});

/**
 * `layerInfoButton` decides when the Navigatie layer rows show a metainfo
 * button. The default must stay `"off"`: a project that says nothing keeps the
 * rows it already had.
 */
describe("map.json layerInfoButton", () => {
  it("defaults to off", async () => {
    stubMapJson({});
    const config = await loadMapConfig();
    expect(config.layerInfoButton).toBe("off");
    expect(layerInfoButton()).toBe("off");
  });

  it.each(["off", "checked", "always"] as const)(
    "accepts %j and publishes it through the accessor",
    async (value) => {
      stubMapJson({ layerInfoButton: value });
      const config = await loadMapConfig();
      expect(config.layerInfoButton).toBe(value);
      expect(layerInfoButton()).toBe(value);
    },
  );

  it.each(["yes", "", true, 1, null])("warns and falls back to off for %j", async (value) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ layerInfoButton: value });
    const config = await loadMapConfig();
    expect(config.layerInfoButton).toBe("off");
    expect(layerInfoButton()).toBe("off");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("layerInfoButton"));
  });
});

/**
 * `filterSection: false` hides the gebiedsfilter controls in the sidebar.
 *
 * Purely visual: `useAreaFilter` and `useHostFilter` are created
 * unconditionally in App, so the postMessage/URL route still sets the filter
 * with the UI hidden. That is the whole point of the flag for woonzorglimburg,
 * and a default flipping to `false` would silently hide a working control for
 * every other project.
 */
describe("map.json filterSection", () => {
  it("defaults to true", async () => {
    stubMapJson({});
    expect((await loadMapConfig()).filterSection).toBe(true);
  });

  it("can be turned off", async () => {
    stubMapJson({ filterSection: false });
    expect((await loadMapConfig()).filterSection).toBe(false);
  });

  it("falls back to the default for a non-boolean", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ filterSection: "nee" });
    expect((await loadMapConfig()).filterSection).toBe(true);
  });
});

/**
 * A variant may name its own `studyarea` — objectvision's variants each have
 * their own layers.json, so one root id cannot fit all of them. Parsed onto the
 * variant item; `variantStudyArea` picks it for the active variant at runtime.
 */
describe("map.json per-variant studyarea", () => {
  function projectWith(item: Record<string, unknown>) {
    return {
      studyarea: "root_area",
      variants: { default: "a", items: [{ id: "a" }, { id: "b", ...item }] },
    };
  }

  it("keeps a variant's studyarea override on its item", async () => {
    stubMapJson(projectWith({ studyarea: "b_area" }));
    const config = await loadMapConfig();
    expect(config.studyarea).toBe("root_area");
    expect(config.variants?.items[1]).toMatchObject({ studyarea: "b_area" });
    expect(config.variants?.items[0]).not.toHaveProperty("studyarea");
  });

  it("warns about and ignores an invalid override", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson(projectWith({ studyarea: "" }));
    const config = await loadMapConfig();
    expect(config.variants?.items[1]).not.toHaveProperty("studyarea");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid "studyarea"'));
  });
});

/**
 * Likewise `pickLayer`: objectvision's root map.json has none, and only the
 * wonenenzorgopdekaart variant has a layer that answers clicks.
 */
describe("map.json per-variant pickLayer", () => {
  function projectWith(item: Record<string, unknown>) {
    return {
      pickLayer: "root_pick",
      variants: { default: "a", items: [{ id: "a" }, { id: "b", ...item }] },
    };
  }

  it("keeps a variant's pickLayer override on its item", async () => {
    stubMapJson(projectWith({ pickLayer: "b_pick" }));
    const config = await loadMapConfig();
    expect(config.pickLayer).toBe("root_pick");
    expect(config.variants?.items[1]).toMatchObject({ pickLayer: "b_pick" });
    expect(config.variants?.items[0]).not.toHaveProperty("pickLayer");
  });

  it("warns about and ignores an invalid override", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson(projectWith({ pickLayer: 42 }));
    const config = await loadMapConfig();
    expect(config.variants?.items[1]).not.toHaveProperty("pickLayer");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid "pickLayer"'));
  });
});

/**
 * `titlebar`: objectvision's map.json is shared by every variant, so only the
 * wonenenzorgopdekaart item carries one. A variant's value replaces the root's.
 */
describe("map.json titlebar", () => {
  const BAR = { active: true, title: "Kennemerland & IJmond", logo: "https://example.test/logo.png" };

  it("parses a root titlebar", async () => {
    stubMapJson({ titlebar: BAR });
    expect((await loadMapConfig()).titlebar).toEqual(BAR);
  });

  it("defaults active to false and leaves the bar off when absent", async () => {
    stubMapJson({ titlebar: { title: "X" } });
    expect((await loadMapConfig()).titlebar).toEqual({ active: false, title: "X" });
    stubMapJson({});
    expect((await loadMapConfig()).titlebar).toBeUndefined();
  });

  it("keeps a variant's titlebar on its item only", async () => {
    stubMapJson({ variants: { default: "a", items: [{ id: "a" }, { id: "b", titlebar: BAR }] } });
    const config = await loadMapConfig();
    expect(config.titlebar).toBeUndefined();
    expect(config.variants?.items[1].titlebar).toEqual(BAR);
    expect(config.variants?.items[0]).not.toHaveProperty("titlebar");
  });

  it("warns about and drops bad keys", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ titlebar: { active: "yes", title: 3, logo: "/l.png" } });
    expect((await loadMapConfig()).titlebar).toEqual({ active: false, logo: "/l.png" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"titlebar.active"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"titlebar.title"'));
  });

  it("ignores a titlebar that is not an object", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubMapJson({ titlebar: true });
    expect((await loadMapConfig()).titlebar).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid "titlebar"'));
  });
});

describe("map.json per-variant initial view", () => {
  function projectWith(item: Record<string, unknown>) {
    return {
      center: [5.6, 52.35],
      zoom: 7,
      variants: { default: "a", items: [{ id: "a" }, { id: "b", ...item }] },
    };
  }

  afterEach(() => window.history.replaceState({}, "", "/"));

  it("opens on the boot variant's center and zoom", async () => {
    window.history.replaceState({}, "", "/?variant=b");
    stubMapJson(projectWith({ center: [4.61479, 52.41961], zoom: 11.05 }));
    const config = await loadMapConfig();
    expect(config.center).toEqual([4.61479, 52.41961]);
    expect(config.zoom).toBe(11.05);
  });

  it("keeps the root view when another variant opens", async () => {
    stubMapJson(projectWith({ center: [4.61479, 52.41961], zoom: 11.05 }));
    const config = await loadMapConfig();
    expect(config.center).toEqual([5.6, 52.35]);
    expect(config.zoom).toBe(7);
  });

  it("overrides zoom alone, leaving the root center", async () => {
    window.history.replaceState({}, "", "/?variant=b");
    stubMapJson(projectWith({ zoom: 10 }));
    const config = await loadMapConfig();
    expect(config.center).toEqual([5.6, 52.35]);
    expect(config.zoom).toBe(10);
  });

  it("warns about and ignores an invalid center", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    window.history.replaceState({}, "", "/?variant=b");
    stubMapJson(projectWith({ center: [400, 52] }));
    const config = await loadMapConfig();
    expect(config.center).toEqual([5.6, 52.35]);
    expect(config.variants?.items[1]).not.toHaveProperty("center");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid "center"'));
  });
});
