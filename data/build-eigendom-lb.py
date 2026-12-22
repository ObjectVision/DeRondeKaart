#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# ///
"""Build the four "eigendom" timeseries layers of WoonZorgLimburg (woonzorglimburg_ontwikkel).

Source: per year a folder of classified 5 m rasters (EPSG:28992, Byte, 255 = nodata)

    C:\\LocalData\\woonzorgwijzer_clientside_rendering\\web\\intensief\\<year>\\
        aandeel_koop_m5.tif               0 = 0%, 1 = 0-10% ... 10 = 90-100%
        aandeel_particuliere_huur_m5.tif  idem
        aandeel_corporatie_huur_m5.tif    idem
        eigendom_m5.tif                   0-6, the dominant tenure (see CLASSES)

Output: one PMTiles archive per indicator, one source layer ``<year>_<key>`` per
year, so the layers.json ``timeseries`` block can swap years via
``"sourceLayer": "%YEAR%_<key>"``:

    eigendom_koop_lb_2020_2024.pmtiles              2020_koop ... 2024_koop
    eigendom_particuliere_huur_lb_2020_2024.pmtiles 2020_particuliere_huur ...
    eigendom_corporatie_huur_lb_2020_2024.pmtiles   2020_corporatie_huur ...
    eigendom_combinatie_lb_2020_2024.pmtiles        2020_combinatie ...

Pipeline per raster:

    1. reclassify   the three share rasters go from 11 classes to 5 of 20% each
                    ({0,1,2} -> 1, {3,4} -> 2, {5,6} -> 3, {7,8} -> 4, {9,10} -> 5);
                    eigendom_m5 keeps its 7 classes 0-6
    2. vectorise    convert-tif-to-geojson.py (polygons with property ``class``)
    3. label        adds ``klasse``, the class text, for the featureinfo popup
    4. archive      convert-geojson-to-pmtiles.py, one --layer per year

Labels and colours of the legend live in layers.json; ``CLASSES`` below must stay
in step with its rules.

Interpreter handling comes from ``build-years-pmtiles.py`` (vectorising needs
geopandas, the archive needs the GDAL bindings), log/run/upload from
``build-veerkracht-2026.py``. Upload keeps the replaced file as ``.prev``.

Usage:
    python build-eigendom-lb.py                         # build all four archives
    python build-eigendom-lb.py --upload                # ... and upload them
    python build-eigendom-lb.py --only koop,combinatie
    python build-eigendom-lb.py --skip-existing         # reuse vectorised GeoJSONs
    python build-eigendom-lb.py --no-build --upload     # upload the last build
    python build-eigendom-lb.py --years 2022,2023,2024
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


vkr = _load("build_veerkracht_2026", "build-veerkracht-2026.py")
years_mod = _load("build_years_pmtiles", "build-years-pmtiles.py")

SOURCE_ROOT = Path(r"C:\LocalData\woonzorgwijzer_clientside_rendering\web\intensief")
WORK_DIR = HERE / "eigendom_lb"
DEFAULT_YEARS = ("2020", "2021", "2022", "2023", "2024")
NODATA = 255

SHARE_CLASSES = {1: "0-20%", 2: "20-40%", 3: "40-60%", 4: "60-80%", 5: "80-100%"}
# source value (0 = 0%, 1 = 0-10%, ... 10 = 90-100%) -> class above
SHARE_RECLASS = {0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 3, 7: 4, 8: 4, 9: 5, 10: 5}

# key -> (source raster stem, reclass table or None, class labels, archive description)
INDICATORS: dict[str, tuple[str, dict[int, int] | None, dict[int, str], str]] = {
    "koop": ("aandeel_koop_m5", SHARE_RECLASS, SHARE_CLASSES,
             "Aandeel koopwoningen Limburg"),
    "particuliere_huur": ("aandeel_particuliere_huur_m5", SHARE_RECLASS, SHARE_CLASSES,
                          "Aandeel particuliere huurwoningen Limburg"),
    "corporatie_huur": ("aandeel_corporatie_huur_m5", SHARE_RECLASS, SHARE_CLASSES,
                        "Aandeel corporatiehuurwoningen Limburg"),
    "combinatie": ("eigendom_m5", None, {
        0: "koop",
        1: "corporatie huur",
        2: "particuliere huur",
        3: "gemengd: koop en corporatie huur",
        4: "gemengd: particuliere huur en corporatie huur",
        5: "gemengd: koop, particuliere huur en corporatie huur",
        6: "gemengd: koop en particuliere huur",
    }, "Eigendomssituatie (combinatie) Limburg"),
}


def archive_path(key: str, years: list[str]) -> Path:
    return WORK_DIR / f"eigendom_{key}_lb_{years[0]}_{years[-1]}.pmtiles"


def reclassify(source: Path, target: Path, table: dict[int, int] | None) -> None:
    """Write ``source`` to ``target`` with every value mapped through ``table``.

    Values outside the table (nodata included) stay as they are; without a table
    the raster is copied unchanged, so every input goes through the same path.
    """
    import numpy as np
    from osgeo import gdal

    gdal.UseExceptions()
    src = gdal.Open(str(source))
    data = src.GetRasterBand(1).ReadAsArray()
    if table:
        lut = np.arange(256, dtype=np.uint8)
        for old, new in table.items():
            lut[old] = new
        data = lut[data]
    target.parent.mkdir(parents=True, exist_ok=True)
    out = gdal.GetDriverByName("GTiff").Create(
        str(target), src.RasterXSize, src.RasterYSize, 1, gdal.GDT_Byte,
        options=["COMPRESS=DEFLATE", "TILED=YES"])
    out.SetGeoTransform(src.GetGeoTransform())
    out.SetProjection(src.GetProjection())
    band = out.GetRasterBand(1)
    band.WriteArray(data)
    band.SetNoDataValue(NODATA)
    out.FlushCache()
    values, counts = np.unique(data, return_counts=True)
    vkr.log("    cells: " + ", ".join(f"{v}: {c:,}" for v, c in zip(values.tolist(), counts.tolist()) if v != NODATA))


def vectorise(py: list[str], tif: Path, geojson: Path) -> None:
    geojson.unlink(missing_ok=True)
    vkr.run(py + [str(years_mod.TIF_TO_GEOJSON), str(tif), str(geojson), "--nodata", str(NODATA)],
            f"vectorise {tif.parent.name}/{tif.name}")


def label(geojson: Path, labels: dict[int, str]) -> None:
    """Add ``klasse`` (the class text) to every feature, for the featureinfo popup."""
    data = json.loads(geojson.read_text(encoding="utf-8"))
    unknown = set()
    for feature in data["features"]:
        props = feature.setdefault("properties", {})
        k = props.get("class")
        if k not in labels:
            unknown.add(k)
        props["klasse"] = labels.get(k, "")
    if unknown:
        raise SystemExit(f"error: {geojson.name} has classes without a label: {sorted(unknown, key=str)}")
    geojson.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    vkr.log(f"    labelled {len(data['features']):,} features")


def build(keys: list[str], years: list[str], skip_existing: bool) -> list[Path]:
    vector_py, pmtiles_py = years_mod.resolve_interpreters(need_pmtiles=True)
    built = []
    for key in keys:
        stem, table, labels, description = INDICATORS[key]
        layers: list[tuple[str, Path]] = []
        for year in years:
            source = SOURCE_ROOT / year / f"{stem}.tif"
            if not source.is_file():
                raise SystemExit(f"error: input not found: {source}")
            tif = WORK_DIR / year / f"{key}.tif"
            geojson = tif.with_suffix(".geojson")
            vkr.log(f"\n[{key} {year}]")
            if skip_existing and geojson.is_file():
                vkr.log(f"    reusing {geojson.name} ({geojson.stat().st_size:,} bytes)")
            else:
                reclassify(source, tif, table)
                vectorise(vector_py, tif, geojson)
                label(geojson, labels)
            layers.append((f"{year}_{key}", geojson))

        archive = archive_path(key, years)
        command = pmtiles_py + [str(vkr.GEOJSON_TO_PMTILES), "-o", str(archive),
                                "--minzoom", str(vkr.ZOOM[0]), "--maxzoom", str(vkr.ZOOM[1]),
                                "--max-size", str(vkr.MAX_SIZE), "--max-features", str(vkr.MAX_FEATURES),
                                "--name", archive.stem,
                                "--description", f"{description} {years[0]}-{years[-1]}"]
        for name, geojson in layers:
            command += ["--layer", f"{name}={geojson}"]
        vkr.run(command, f"build {archive.name}")
        built.append(archive)
    return built


def parse_list(value: str, allowed: set[str] | None = None) -> list[str]:
    items = [part.strip() for part in value.split(",") if part.strip()]
    if not items:
        raise argparse.ArgumentTypeError("empty list")
    if allowed is not None and (bad := [i for i in items if i not in allowed]):
        raise argparse.ArgumentTypeError(f"unknown: {', '.join(bad)} (choose from {', '.join(sorted(allowed))})")
    return items


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--years", type=parse_list, default=list(DEFAULT_YEARS),
                        help=f"Comma-separated years (default: {','.join(DEFAULT_YEARS)})")
    parser.add_argument("--only", type=lambda v: parse_list(v, set(INDICATORS)), default=list(INDICATORS),
                        help=f"Comma-separated indicators (default: all of {','.join(INDICATORS)})")
    parser.add_argument("--skip-existing", action="store_true", help="Reuse vectorised GeoJSONs from an earlier run")
    parser.add_argument("--no-build", action="store_true", help="Skip building; upload the last build")
    parser.add_argument("--upload", action="store_true", help=f"Copy the archives to {vkr.HOST}:{vkr.PMTILES_REMOTE}")
    args = parser.parse_args(argv[1:])

    years = sorted(args.years)
    started = time.time()
    if args.no_build:
        files = [archive_path(key, years) for key in args.only]
        missing = [f for f in files if not f.is_file()]
        if missing:
            raise SystemExit("error: nothing built yet: " + ", ".join(str(f) for f in missing))
    else:
        files = build(args.only, years, args.skip_existing)

    vkr.log("\nArchives:")
    for f in files:
        vkr.log(f"  {f.name}  {f.stat().st_size:,} bytes")
    if args.upload:
        vkr.upload(files)
    vkr.log(f"\nDone in {time.time() - started:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
