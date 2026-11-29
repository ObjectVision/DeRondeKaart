import { describe, expect, it } from "vitest";
import { column, eq, literal } from "@uwdata/mosaic-sql";

import type { ChartComponent, StatisticComponent } from "@/dashboard/dashboard-spec";
import { bridgeClause, createBridgeSource } from "@/dashboard/mosaic/bridge";
import { groupQuery, statisticQuery, tableQuery } from "@/dashboard/mosaic/queries";
import { chartFromRows, statFromRows } from "@/dashboard/mosaic/results";
import { resolveTableUrl, type ModelMeasure } from "@/dashboard/semantic-model";

const INWONERS: ModelMeasure = {
  id: "inwoners",
  table: "bevolking",
  expression: "inwoners",
  aggregation: "sum",
  label: "Inwoners",
  format: "number",
};

const GEMEENTE = eq(column("gm_naam"), literal("Venlo"));

describe("statisticQuery", () => {
  it("aggregates the measure under the component's and the selection's conditions", () => {
    const sql = String(statisticQuery(INWONERS, "jaar = 2026", [GEMEENTE]));
    expect(sql).toContain('CAST(SUM(inwoners) AS DOUBLE) AS "value"');
    expect(sql).toContain('FROM "bevolking"');
    expect(sql).toContain("jaar = 2026");
    expect(sql).toContain("\"gm_naam\" = 'Venlo'");
  });

  it("has no WHERE without conditions", () => {
    expect(String(statisticQuery(INWONERS, undefined, null))).not.toContain("WHERE");
  });
});

describe("groupQuery", () => {
  it("groups by the column as label", () => {
    const sql = String(groupQuery(INWONERS, "leeftijdsgroep", undefined, null));
    expect(sql).toContain('"leeftijdsgroep" AS "label"');
    expect(sql).toContain('GROUP BY "leeftijdsgroep"');
  });
});

describe("tableQuery", () => {
  it("sorts descending on a measure with a - prefix", () => {
    const sql = String(tableQuery([INWONERS], ["gm_naam"], "jaar = 2026", "-inwoners", null));
    expect(sql).toContain('GROUP BY "gm_naam"');
    expect(sql).toContain('ORDER BY "inwoners" DESC');
  });
});

describe("results", () => {
  const chart: ChartComponent = {
    kind: "chart",
    type: "donut",
    title: "2026",
    measure: "inwoners",
    groupBy: "leeftijdsgroep",
    order: ["00-17", "18-29"],
    colors: { "18-29": "#0B5D0B" },
  };

  it("orders groups by `order` and colours from `colors`", () => {
    const resolved = chartFromRows(
      [
        { label: "75-plus", value: 5 },
        { label: "18-29", value: 2n },
        { label: "00-17", value: 3 },
      ],
      chart,
      INWONERS,
    );
    expect(resolved.data.map((d) => d.label)).toEqual(["00-17", "18-29", "75-plus"]);
    expect(resolved.data[1].color).toBe("#0B5D0B");
    expect(resolved.total).toBe(10);
  });

  it("shows a statistic as NaN until its first result", () => {
    const stat: StatisticComponent = {
      kind: "statistic",
      measure: "inwoners",
      label: "Inwoners",
      icon: "groups",
    };
    expect(Number.isNaN(statFromRows(null, stat, INWONERS).value)).toBe(true);
    expect(statFromRows([{ value: 922977 }], stat, INWONERS).value).toBe(922977);
  });
});

describe("bridgeClause", () => {
  it("turns a host selection into a code-prefix predicate", () => {
    const source = createBridgeSource();
    const clause = bridgeClause(source, { column: "bu_code", codes: ["GM0882"] });
    expect(clause?.source).toBe(source);
    expect(String(clause?.predicate)).toContain("LIKE '0882%'");
  });

  it("is null without a usable selection", () => {
    const source = createBridgeSource();
    expect(bridgeClause(source, null)).toBeNull();
    expect(bridgeClause(source, { column: "bu_code", codes: ["GM"] })).toBeNull();
  });
});

describe("resolveTableUrl", () => {
  it("resolves a page-relative URL and keeps an absolute one", () => {
    expect(resolveTableUrl("/data/x.parquet", "http://localhost:5173/?mode=dashboard")).toBe(
      "http://localhost:5173/data/x.parquet",
    );
    expect(resolveTableUrl("https://data.test/x.parquet", "http://localhost/")).toBe(
      "https://data.test/x.parquet",
    );
  });
});
