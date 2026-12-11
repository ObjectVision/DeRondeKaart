#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# ///
"""Build the "aandeel corporatiebezit lijstwerk" layer of WoonZorgLimburg (woonzorglimburg_ontwikkel).

One PMTiles archive and its ``filterRaster`` companion in ``cog/comparison``:

    corp_bezit_2026.pmtiles   one layer ``corp_bezit_2026``, z0-14
        source  CBPnative.geojson (EPSG:3857, Limburg, same patches as VKRnative)
        COG     vkr_corporatie_lijstwerk_2026.cog.tif

The source carries the corporatiebezit as a percentage (``corp_bezit_pct``,
0-100, -9 = no measurement) with ``nr_woningen`` and ``nr_corp``. The layer is
styled like ``vkr_corporatie_2026`` (aandeel corporatiebezit), so staging adds
the same five classes as ``k_corp`` (upper bound included):

    1  <= 10%     2  > 10 - 30%     3  > 30 - 60%     4  > 60 - 80%     5  > 80%

``-9`` stays ``-9``: no rule matches it and the COG burner skips it.

Only ``FIELDS`` are exported. Any other source attribute -- in particular the
streefhuur classes -- is dropped while staging, and the build stops if a
``streefhuur*`` field would still reach the archive.

The helpers (interpreter lookup, grid reference, upload with ``.prev``) come
from ``build-veerkracht-2026.py``; the COG uses the same grid reference.

Usage:
    python build-corp-bezit-2026.py                    # build everything
    python build-corp-bezit-2026.py --upload
    python build-corp-bezit-2026.py --no-build --upload   # upload the last build
    python build-corp-bezit-2026.py --skip-cog
    python build-corp-bezit-2026.py --source path/to/CBPnative.geojson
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

SOURCE = Path(r"C:\LocalData\woonzorgwijzer_clientside_rendering\cbs100m_grid_data\2026\corp_bezit_percentage_2026\CBPnative.geojson")
WORK_DIR = HERE / "corp_bezit_2026"
STAGED = WORK_DIR / "corp_bezit_2026.geojson"

ARCHIVE = WORK_DIR / "corp_bezit_2026.pmtiles"
LAYER = "corp_bezit_2026"
LAYER_ID = "vkr_corporatie_lijstwerk_2026"  # layers.json id = COG name
CLASS_FIELD = "k_corp"
NO_DATA = -9

# the only attributes that are published (pmtiles, COG); everything else in the
# source is dropped. Streefhuur classes must never reach the public data host.
FIELDS = ["id", "corp_bezit_pct", "nr_woningen", "nr_corp", CLASS_FIELD]
FORBIDDEN_PREFIX = "streefhuur"

# upper bounds (inclusive) of classes 1-4; everything above is class 5
BREAKS = [10, 30, 60, 80]


def classify(pct: float | None) -> int:
    if pct is None or pct < 0:
        return NO_DATA
    for k, upper in enumerate(BREAKS, start=1):
        if pct <= upper:
            return k
    return len(BREAKS) + 1


def stage(source: Path) -> None:
    """Lowercase field names, round the percentage, add k_corp, drop empty geometry."""
    vkr.log(f"Staging {source.name}")
    data = json.loads(source.read_text(encoding="utf-8"))
    features = data.get("features", [])
    if not any(f.lower() == "corp_bezit_pct" for f in (features[0].get("properties") or {})):
        raise SystemExit(f"error: {source} does not look like a corporatiebezit export (no corp_bezit_pct)")
    dropped = sorted({k.lower() for f in features for k in (f.get("properties") or {})} - set(FIELDS))
    kept = []
    counts: dict[int, int] = {}
    for feature in features:
        if not feature.get("geometry"):
            continue
        props = {k.lower(): v for k, v in (feature.get("properties") or {}).items()}
        pct = props.get("corp_bezit_pct")
        k = classify(pct)
        counts[k] = counts.get(k, 0) + 1
        # only the fields in FIELDS leave this script; anything else in the source
        # (e.g. streefhuur classes) is dropped
        feature["properties"] = {
            "id": props.get("id"),
            "corp_bezit_pct": NO_DATA if k == NO_DATA else round(pct, 1),
            "nr_woningen": props.get("nr_woningen"),
            "nr_corp": props.get("nr_corp"),
            CLASS_FIELD: k,
        }
        assert list(feature["properties"]) == FIELDS
        kept.append(feature)
    vkr.log(f"  {len(features):,} features, {len(features) - len(kept):,} without geometry dropped; "
            "classes " + ", ".join(f"{k}: {n:,}" for k, n in sorted(counts.items())))
    if dropped:
        vkr.log(f"  source fields not exported: {', '.join(dropped)}")
    leaked = {k for f in kept for k in f["properties"] if k.startswith(FORBIDDEN_PREFIX)}
    if leaked:
        raise SystemExit(f"error: streefhuur field(s) {sorted(leaked)} would be exported")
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
                  "--description", "Aandeel corporatiebezit Limburg 2026 (lijstwerk)"],
            f"build {ARCHIVE.name}")
    built = [ARCHIVE]
    if with_cog:
        out = WORK_DIR / f"{LAYER_ID}.cog.tif"
        vkr.run(py + [str(vkr.GEOJSON_TO_COG), str(STAGED), str(out), "--property", CLASS_FIELD,
                      "--like", str(reference),
                      "--match-rules", str(vkr.LAYERS_JSON), "--layer-id", LAYER_ID],
                f"burn {out.name}")
        built.append(out)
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
        files = [ARCHIVE] + ([WORK_DIR / f"{LAYER_ID}.cog.tif"] if with_cog else [])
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
