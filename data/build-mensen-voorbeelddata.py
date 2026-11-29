#!/usr/bin/env python3
"""Build the *synthetic* sample data behind the "Mensen" example dashboard of
``configs/woonzorglimburg_ontwikkel``.

The real source, the In.Fact micro-prognose in the Power BI model
``data/powerbi_port/Micro Data Semantiche Model (2).pbix``, is not published as
parquet. These files have the same shape and the same Limburg totals as that
report's "Mensen - Samenvatting" page, so the dashboard can be built and tested
before the real data is available. **The numbers per area are invented.**

| File | Holds |
|---|---|
| ``mensen_bevolking_synthetisch.parquet`` | area columns, ``jaar``, ``leeftijdsgroep``, ``inwoners`` |
| ``mensen_huishoudens_synthetisch.parquet`` | area columns, ``jaar``, ``categorie``, ``huishoudens`` |

The area columns (``gm_code, gm_naam, wk_code, wk_naam, bu_code, bu_naam``) are
repeated in both tables, so one dashboard selection on a name or code filters
both without a join.

**Calibration.** Limburg totals per group for 2026 and 2040 are read off the
Power BI page; the years in between are interpolated linearly. Each group-year
total is spread over the buurten with fixed random weights (a buurt size times
a per-buurt age profile), then rounded with largest-remainder so every total
adds up exactly.

**Areas** come from the CBS 2026 code tables on data.woonzorglimburg.nl.

The output is deterministic (fixed seed), so a rerun writes identical files.

Usage:
    python data/build-mensen-voorbeelddata.py
"""

from __future__ import annotations

import io
import struct
import urllib.request
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

HERE = Path(__file__).resolve().parent
OUT_DIR = HERE.parent / "configs" / "woonzorglimburg_ontwikkel" / "data"
AREA_URL = "https://data.woonzorglimburg.nl/parquet/cbs{level}2026.parquet"
SEED = 20261129

FIRST_YEAR = 2026
LAST_YEAR = 2040

# Limburg totals per group, read off "Mensen - Samenvatting" (Power BI).
INWONERS = {
    "00-17": (145_463, 144_587),
    "18-29": (130_764, 110_201),
    "30-44": (158_082, 155_757),
    "45-66": (281_570, 230_976),
    "67-74": (98_672, 94_325),
    "75-plus": (108_426, 158_310),
}
HUISHOUDENS = {
    "alleenstaand": (189_411, 180_410),
    "meerpersoons zonder kinderen": (141_183, 127_983),
    "meerpersoons met kinderen": (125_647, 124_564),
}


def read_parquet_url(url: str) -> pa.Table:
    with urllib.request.urlopen(url) as response:
        return pq.read_table(io.BytesIO(response.read()))


def load_areas() -> list[dict[str, str]]:
    """One dict per buurt with its wijk and gemeente codes and names."""
    gemeenten = read_parquet_url(AREA_URL.format(level="gemeente")).to_pylist()
    wijken = read_parquet_url(AREA_URL.format(level="wijk")).to_pylist()
    buurten = read_parquet_url(AREA_URL.format(level="buurt")).to_pylist()
    gm_naam = {row["gm_code"]: row["statnaam"] for row in gemeenten}
    wk_naam = {row["wk_code"]: row["statnaam"] for row in wijken}
    areas = [
        {
            "gm_code": row["gm_code"],
            "gm_naam": gm_naam.get(row["gm_code"], row["gm_code"]),
            "wk_code": row["wk_code"],
            "wk_naam": wk_naam.get(row["wk_code"], row["wk_code"]),
            "bu_code": row["bu_code"],
            "bu_naam": row["statnaam"],
        }
        for row in buurten
    ]
    areas.sort(key=lambda area: area["bu_code"])
    return areas


def spread(total: int, weights: np.ndarray) -> np.ndarray:
    """Split an integer total over weights so the parts sum to it exactly."""
    exact = weights / weights.sum() * total
    parts = np.floor(exact).astype(np.int64)
    remainder = total - int(parts.sum())
    if remainder > 0:
        order = np.argsort(-(exact - parts), kind="stable")
        parts[order[:remainder]] += 1
    return parts


def build_table(
    areas: list[dict[str, str]],
    totals: dict[str, tuple[int, int]],
    group_column: str,
    value_column: str,
    rng: np.random.Generator,
) -> pa.Table:
    size = rng.lognormal(mean=0.0, sigma=0.8, size=len(areas))
    # A per-buurt profile per group, drifting a little between first and last year.
    profile_start = {group: rng.uniform(0.6, 1.4, size=len(areas)) for group in totals}
    profile_end = {
        group: profile_start[group] * rng.uniform(0.85, 1.15, size=len(areas)) for group in totals
    }

    columns: dict[str, list] = {key: [] for key in areas[0]}
    columns.update({"jaar": [], group_column: [], value_column: []})
    years = range(FIRST_YEAR, LAST_YEAR + 1)
    for year in years:
        t = (year - FIRST_YEAR) / (LAST_YEAR - FIRST_YEAR)
        for group, (start, end) in totals.items():
            total = round(start + (end - start) * t)
            profile = profile_start[group] * (1 - t) + profile_end[group] * t
            parts = spread(total, size * profile)
            for area, value in zip(areas, parts):
                for key, text in area.items():
                    columns[key].append(text)
                columns["jaar"].append(year)
                columns[group_column].append(group)
                columns[value_column].append(int(value))

    schema = pa.schema(
        [(key, pa.string()) for key in areas[0]]
        + [("jaar", pa.int16()), (group_column, pa.string()), (value_column, pa.int32())]
    )
    return pa.table(columns, schema=schema)


def main() -> None:
    areas = load_areas()
    rng = np.random.default_rng(SEED)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    outputs = {
        "mensen_bevolking_synthetisch.parquet": build_table(
            areas, INWONERS, "leeftijdsgroep", "inwoners", rng
        ),
        "mensen_huishoudens_synthetisch.parquet": build_table(
            areas, HUISHOUDENS, "categorie", "huishoudens", rng
        ),
    }
    for name, table in outputs.items():
        path = OUT_DIR / name
        pq.write_table(table, path, compression="zstd", row_group_size=50_000)
        print(f"{path.relative_to(HERE.parent)}: {table.num_rows} rows, {path.stat().st_size} bytes")
    print(f"{len(areas)} buurten in {len({a['gm_code'] for a in areas})} gemeenten")


if __name__ == "__main__":
    main()
