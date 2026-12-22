#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# ///
"""Build the "WOZ-waarde" timeseries layer of WoonZorgLimburg (woonzorglimburg_ontwikkel).

Source: per year a classified 5 m raster (EPSG:28992, Byte, 255 = nodata),
written by GeoDMS (rekenschemas/cbs_vierkant_woz_naar_patroon.dms):

    C:\\LocalData\\woonzorgwijzer_clientside_rendering\\web\\intensief\\<year>\\woz_m5.tif
        0 = < 150k, 1 = 150k - 300k, 2 = 300k - 500k, 3 = 500k - 750k, 4 = >= 750k

The values are the average WOZ value of homes from the CBS 100 m
vierkantstatistieken, spread over the BAG homes as a pattern. CBS publishes no
WOZ in cbs_vk100_2024, so 2024 is 2023 times the Limburg growth (289 / 288).

Output: one PMTiles archive with one source layer ``<year>_woz`` per year, so the
layers.json ``timeseries`` block can swap years via ``"sourceLayer": "%YEAR%_woz"``:

    woz_lb_2020_2024.pmtiles    2020_woz ... 2024_woz

Pipeline per raster, all of it borrowed from ``build-eigendom-lb.py``:

    1. copy         the classes are used as they are (nodata set to 255)
    2. vectorise    convert-tif-to-geojson.py (polygons with property ``class``)
    3. label        adds ``klasse``, the class text, for the featureinfo popup
    4. archive      convert-geojson-to-pmtiles.py, one --layer per year

Labels and colours of the legend live in layers.json; ``CLASSES`` below must stay
in step with its rules.

Usage:
    python build-woz-lb.py                      # build the archive
    python build-woz-lb.py --upload             # ... and upload it
    python build-woz-lb.py --skip-existing      # reuse vectorised GeoJSONs
    python build-woz-lb.py --no-build --upload  # upload the last build
    python build-woz-lb.py --years 2022,2023,2024
"""
from __future__ import annotations

import argparse
import importlib.util
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


eig = _load("build_eigendom_lb", "build-eigendom-lb.py")
vkr = eig.vkr
years_mod = eig.years_mod

SOURCE_ROOT = eig.SOURCE_ROOT
WORK_DIR = HERE / "woz_lb"
DEFAULT_YEARS = eig.DEFAULT_YEARS
STEM = "woz_m5"
KEY = "woz"
DESCRIPTION = "Gemiddelde WOZ-waarde woningen Limburg"
CLASSES = {0: "< 150k", 1: "150k - 300k", 2: "300k - 500k", 3: "500k - 750k", 4: ">= 750k"}


def archive_path(years: list[str]) -> Path:
    return WORK_DIR / f"{KEY}_lb_{years[0]}_{years[-1]}.pmtiles"


def build(years: list[str], skip_existing: bool) -> Path:
    vector_py, pmtiles_py = years_mod.resolve_interpreters(need_pmtiles=True)
    layers: list[tuple[str, Path]] = []
    for year in years:
        source = SOURCE_ROOT / year / f"{STEM}.tif"
        if not source.is_file():
            raise SystemExit(f"error: input not found: {source}")
        tif = WORK_DIR / year / f"{KEY}.tif"
        geojson = tif.with_suffix(".geojson")
        vkr.log(f"\n[{KEY} {year}]")
        if skip_existing and geojson.is_file():
            vkr.log(f"    reusing {geojson.name} ({geojson.stat().st_size:,} bytes)")
        else:
            eig.reclassify(source, tif, None)
            eig.vectorise(vector_py, tif, geojson)
            eig.label(geojson, CLASSES)
        layers.append((f"{year}_{KEY}", geojson))

    archive = archive_path(years)
    command = pmtiles_py + [str(vkr.GEOJSON_TO_PMTILES), "-o", str(archive),
                            "--minzoom", str(vkr.ZOOM[0]), "--maxzoom", str(vkr.ZOOM[1]),
                            "--max-size", str(vkr.MAX_SIZE), "--max-features", str(vkr.MAX_FEATURES),
                            "--name", archive.stem,
                            "--description", f"{DESCRIPTION} {years[0]}-{years[-1]}"]
    for name, geojson in layers:
        command += ["--layer", f"{name}={geojson}"]
    vkr.run(command, f"build {archive.name}")
    return archive


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--years", type=eig.parse_list, default=list(DEFAULT_YEARS),
                        help=f"Comma-separated years (default: {','.join(DEFAULT_YEARS)})")
    parser.add_argument("--skip-existing", action="store_true", help="Reuse vectorised GeoJSONs from an earlier run")
    parser.add_argument("--no-build", action="store_true", help="Skip building; upload the last build")
    parser.add_argument("--upload", action="store_true", help=f"Copy the archive to {vkr.HOST}:{vkr.PMTILES_REMOTE}")
    args = parser.parse_args(argv[1:])

    years = sorted(args.years)
    started = time.time()
    if args.no_build:
        archive = archive_path(years)
        if not archive.is_file():
            raise SystemExit(f"error: nothing built yet: {archive}")
    else:
        archive = build(years, args.skip_existing)

    vkr.log(f"\nArchive: {archive.name}  {archive.stat().st_size:,} bytes")
    if args.upload:
        vkr.upload([archive])
    vkr.log(f"\nDone in {time.time() - started:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
