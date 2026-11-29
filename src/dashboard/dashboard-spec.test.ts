import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildDashboardSpec,
  isComponentDocument,
  paramRefs,
  type ComponentNode,
  type RowNode,
  type SectionNode,
} from "@/dashboard/dashboard-spec";

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

const BASE = {
  selections: { gebied: { select: "crossfilter" } },
  components: {
    inwoners: { kind: "statistic", measure: "inwoners", label: "Inwoners", filterBy: "gebied" },
    leeftijd: {
      kind: "chart",
      type: "donut",
      title: "Leeftijd",
      measure: "inwoners",
      groupBy: "leeftijdsgroep",
    },
  },
  layout: [{ type: "row", children: ["inwoners", { ref: "leeftijd", span: 2 }] }],
};

describe("isComponentDocument", () => {
  it("tells a component document from a widgets grid", () => {
    expect(isComponentDocument(BASE)).toBe(true);
    expect(isComponentDocument({ columns: 2, widgets: [] })).toBe(false);
    expect(isComponentDocument(null)).toBe(false);
  });
});

describe("buildDashboardSpec", () => {
  it("keeps valid selections, components and layout", () => {
    const spec = buildDashboardSpec(BASE, "test.json");
    expect(spec.selections.get("gebied")).toBe("crossfilter");
    expect(spec.components.get("inwoners")).toMatchObject({ kind: "statistic", icon: "insights" });
    const row = spec.layout[0] as RowNode;
    expect(row.type).toBe("row");
    expect(row.columns).toBe(3);
    expect(row.minWidth).toBe(220);
    expect(row.children.map((child) => (child as ComponentNode).span)).toEqual([1, 2]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("drops an unknown component kind and the layout references to it", () => {
    const spec = buildDashboardSpec(
      {
        ...BASE,
        components: { ...BASE.components, kaart: { kind: "map" } },
        layout: [{ type: "section", title: "X", children: ["kaart", "inwoners"] }],
      },
      "test.json",
    );
    expect(spec.components.has("kaart")).toBe(false);
    const section = spec.layout[0] as SectionNode;
    expect(section.children).toHaveLength(1);
    expect(section.card).toBe(true);
  });

  it("drops a component that uses an undeclared selection", () => {
    const spec = buildDashboardSpec(
      {
        ...BASE,
        components: {
          typo: { kind: "statistic", measure: "inwoners", label: "X", filterBy: "gebeid" },
          plot: {
            kind: "plot",
            spec: { plot: [{ mark: "dot", data: { from: "t", filterBy: "$onbekend" } }] },
          },
        },
        layout: [],
      },
      "test.json",
    );
    expect(spec.components.size).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("gebeid"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("onbekend"));
  });

  it("strips data, params and config from a plot spec", () => {
    const spec = buildDashboardSpec(
      {
        ...BASE,
        components: {
          plot: {
            kind: "plot",
            spec: {
              data: { t: { file: "https://elders.test/x.parquet" } },
              params: { p: 1 },
              plot: [{ mark: "dot", data: { from: "bevolking", filterBy: "$gebied" } }],
            },
          },
        },
        layout: ["plot"],
      },
      "test.json",
    );
    const plot = spec.components.get("plot");
    expect(plot?.kind).toBe("plot");
    expect(plot && "spec" in plot ? Object.keys(plot.spec) : []).toEqual(["plot"]);
  });

  it("keeps a valid row minWidth and defaults an invalid one", () => {
    const rows = buildDashboardSpec(
      {
        ...BASE,
        layout: [
          { type: "row", minWidth: 300, children: ["inwoners"] },
          { type: "row", minWidth: -5, children: ["inwoners"] },
        ],
      },
      "test.json",
    ).layout as RowNode[];
    expect(rows.map((row) => row.minWidth)).toEqual([300, 220]);
  });

  it("drops a layout node with no usable children and an unknown node type", () => {
    const spec = buildDashboardSpec(
      { ...BASE, layout: [{ type: "row", children: ["nope"] }, { type: "grid", children: ["inwoners"] }] },
      "test.json",
    );
    expect(spec.layout).toEqual([]);
  });

  it("keeps a declared bridge selection and ignores an undeclared one", () => {
    expect(buildDashboardSpec({ ...BASE, bridge: { selection: "gebied" } }, "t").bridge).toBe("gebied");
    expect(buildDashboardSpec({ ...BASE, bridge: { selection: "x" } }, "t").bridge).toBeUndefined();
  });
});

describe("paramRefs", () => {
  it("finds whole-string $names only", () => {
    const refs = paramRefs({ a: "$one", b: ["$two", "not $three"], c: { d: "$$four" } });
    expect([...refs].sort()).toEqual(["one", "two"]);
  });
});
