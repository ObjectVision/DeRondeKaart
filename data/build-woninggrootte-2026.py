#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# ///
"""Build the "woninggrootte" layer of WoonZorgLimburg (woonzorglimburg_ontwikkel).

One PMTiles archive and its ``filterRaster`` companion in ``cog/comparison``:

    woninggrootte_lb_2026.pmtiles   one layer ``woninggrootte_lb_2026``, z0-14
        source  pandkenmerken_lb/woninggrootte_lb_2026.geojson (GeoDMS export of
                bouwjaar_lb/vector/woninggrootte_2026, EPSG:28992, one polygon per pand)
        COG     woninggrootte_lb_2026.cog.tif

The source carries per woonpand the average area of its woningen
(``gem_oppervlakte``, m2, rounded; null when no woning has a known area) and
``nr_woningen``. Staging adds the class ``k_opp`` (lower bound included):

    1  < 60 m2     2  60 - < 80     3  80 - < 100     4  100 - < 150     5  >= 150

Panden without an area get ``-9``: no rule matches it and the COG burner skips it.
Labels and colours live in layers.json.

The helpers (interpreter lookup, grid reference, upload with ``.prev`` to
data.woonzorglimburg.nl) come from ``build-veerkracht-2026.py``.

The COG step burns a copy reprojected to EPSG:3857 (the reference grid CRS).

Usage:
    python build-woninggrootte-2026.py                    # build everything
    python build-woninggrootte-2026.py --upload
    python build-woninggrootte-2026.py --no-build --upload   # upload the last build
    python build-woninggrootte-2026.py --skip-cog
    python build-woninggrootte-2026.py --source path/to/woninggrootte_lb_2026.geojson
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent

_spec = importlib.util.spec_from_file_location("build_veerkracht_2026", HERE / "build-veerkracht-2026.py")
vkr = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(vkr)

SOURCE = Path(r"C:\LocalData\woonzorgwijzer_clientside_rendering\cbs100m_grid_data\2026\pandkenmerken_lb\woninggrootte_lb_2026.geojson")
WORK_DIR = HERE / "woninggrootte_2026"
LAYER = "woninggrootte_lb_2026"  # sourceLayer = layers.json id = COG name
STAGED = WORK_DIR / f"{LAYER}.geojson"
ARCHIVE = WORK_DIR / f"{LAYER}.pmtiles"
COG = WORK_DIR / f"{LAYER}.cog.tif"

CLASS_FIELD = "k_opp"
NO_DATA = -9
FIELDS = ["identificatie", "gem_oppervlakte", "nr_woningen", CLASS_FIELD]

# lower bounds (inclusive) of classes 2-5; everything below the first is class 1
BREAKS = [60, 80, 100, 150]


def classify(m2: float | None) -> int:
    if m2 is None or m2 <= 0:
        return NO_DATA
    k = 1
    for lower in BREAKS:
        if m2 >= lower:
            k += 1
    return k


def stage(source: Path) -> None:
    """Lowercase field names, keep FIELDS, add k_opp, drop empty geometry."""
    vkr.log(f"Staging {source.name}")
    data = json.loads(source.read_text(encoding="utf-8"))
    features = data.get("features", [])
    if not features or not any(f.lower() == "gem_oppervlakte" for f in (features[0].get("properties") or {})):
        raise SystemExit(f"error: {source} does not look like a woninggrootte export (no gem_oppervlakte)")
    kept = []
    counts: dict[int, int] = {}
    for feature in features:
        if not feature.get("geometry"):
            continue
        props = {k.lower(): v for k, v in (feature.get("properties") or {}).items()}
        m2 = props.get("gem_oppervlakte")
        k = classify(m2)
        counts[k] = counts.get(k, 0) + 1
        feature["properties"] = {
            "identificatie": props.get("identificatie"),
            "gem_oppervlakte": None if k == NO_DATA else m2,
            "nr_woningen": props.get("nr_woningen"),
            CLASS_FIELD: k,
        }
        kept.append(feature)
    vkr.log(f"  {len(features):,} features, {len(features) - len(kept):,} without geometry dropped; "
            "classes " + ", ".join(f"{k}: {n:,}" for k, n in sorted(counts.items())))
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    out = {"type": "FeatureCollection", "name": LAYER, "crs": data.get("crs"), "features": kept}
    STAGED.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build(py: list[str], source: Path, with_cog: bool, reference: Path | None) -> list[Path]:
    if not source.is_file():
        raise SystemExit(f"error: input not found: {source}")
    stage(source)
    vkr.run(py + [str(vkr.GEOJSON_TO_PMTILES), "-o", str(ARCHIVE),
                  "--layer", f"{LAYER}={STAGED}",
                  "--minzoom", str(vkr.ZOOM[0]), "--maxzoom", str(vkr.ZOOM[1]),
                  "--max-size", str(vkr.MAX_SIZE), "--max-features", str(vkr.MAX_FEATURES),
                  "--name", ARCHIVE.stem,
                  "--description", "Gemiddelde woninggrootte per pand Limburg 2026"],
            f"build {ARCHIVE.name}")
    built = [ARCHIVE]
    if with_cog:
        # the burner wants the reference grid's CRS (EPSG:3857); the source is RD
        staged_3857 = WORK_DIR / f"{LAYER}_3857.geojson"
        staged_3857.unlink(missing_ok=True)  # the GeoJSON driver will not overwrite
        vkr.run(py + ["-c", "import sys; from osgeo import gdal; gdal.UseExceptions(); "
                            "gdal.VectorTranslate(sys.argv[2], sys.argv[1], format='GeoJSON', dstSRS='EPSG:3857')",
                      str(STAGED), str(staged_3857)], f"reproject {STAGED.name} -> EPSG:3857")
        vkr.run(py + [str(vkr.GEOJSON_TO_COG), str(staged_3857), str(COG), "--property", CLASS_FIELD,
                      "--like", str(reference),
                      "--match-rules", str(vkr.LAYERS_JSON), "--layer-id", LAYER],
                f"burn {COG.name}")
        built.append(COG)
    return built


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", type=Path, default=SOURCE, help=f"Input GeoJSON (default: {SOURCE})")
    parser.add_argument("--skip-cog", action="store_true", help="Do not build or upload the filterRaster COG")
    parser.add_argument("--no-build", action="store_true", help="Skip building; upload the last build")
    parser.add_argument("--upload", action="store_true", help=f"Copy the results to {vkr.HOST}")
    args = parser.parse_args(argv[1:])

    with_cog = not args.skip_cog
    if args.no_build:
        files = [ARCHIVE] + ([COG] if with_cog else [])
        missing = [f for f in files if not f.is_file()]
        if missing:
            raise SystemExit("error: --no-build but not built yet:\n  " + "\n  ".join(map(str, missing)))
    else:
        py = vkr.gdal_interpreter()
        reference = vkr.fetch_reference() if with_cog else None
        started = time.monotonic()
        files = build(py, args.source, with_cog, reference)
        vkr.log(f"\nBuilt in {time.monotonic() - started:.0f} s:")
        for f in files:
            vkr.log(f"  {f.stat().st_size:>12,}  {f.name}")

    if args.upload:
        vkr.upload(files)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
