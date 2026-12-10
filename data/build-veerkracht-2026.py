#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# ///
"""Build the veerkracht 2026 layers of WoonZorgLimburg (woonzorglimburg_ontwikkel).

One PMTiles archive and seven ``filterRaster`` companions in ``cog/comparison``:

    veerkracht_2026.pmtiles   one layer ``veerkracht_2026``, z0-14
        source  VKRnative.geojson (EPSG:3857, Limburg, one polygon per class patch)
        COGs    vkr_<name>_2026.cog.tif, one per veerkrachtkaart

The seven maps follow the MapGallery "Provincie Drenthe" collection (layers
836, 837, 960-963, 959 in ``wzw5_mapgallery/MapGallery_layers_export.json``);
each styles one attribute of the same archive:

    layer id                  attribute   map
    vkr_veerkracht_2026       combi1824   veerkrachtkaart
    vkr_focus_2026            focus24     focuskaart
    vkr_kwetsbaar_2026        k_kwb24     verdeling kwetsbare bewoners
    vkr_kwetsbaar_ontw_2026   dcon1824    ontwikkeling kwetsbare bewoners
    vkr_overlast_2026         rvlg24      overlast en onveiligheid t.o.v. NL
    vkr_overlast_ontw_2026    dvlg1824    ontwikkeling overlast en onveiligheid
    vkr_corporatie_2026       k_corp24    aandeel corporatiebezit

Field names are lowercased once, in a staged copy, so the archive, the COGs and
the ``layers.json`` rules all use the same names. Features without geometry are
dropped. ``-9`` (no measurement) is kept: no rule matches it, and the COG
burner skips it rather than wrapping it to 247.

COG grid
--------
Every COG is burned onto the grid of the existing ``cog/comparison`` set
(EPSG:3857, 7168x19712, overviews 2-16) with ``--like``, and its values are
checked against the layer's rules in ``layers.json`` with ``--match-rules``.
The reference is fetched from the server into the work folder on first use.

Uploading goes over ssh to the ``wzl-data`` alias from ``~/.ssh/config``. The
file it replaces is kept next to it as ``<name>.prev``.

Usage:
    python build-veerkracht-2026.py                    # build everything
    python build-veerkracht-2026.py --upload
    python build-veerkracht-2026.py --no-build --upload   # upload the last build
    python build-veerkracht-2026.py --skip-cog
    python build-veerkracht-2026.py --source path/to/VKRnative.geojson
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
GEOJSON_TO_PMTILES = HERE / "convert-geojson-to-pmtiles.py"
GEOJSON_TO_COG = HERE / "convert-geojson-to-cog-10m.py"
LAYERS_JSON = HERE.parent / "configs" / "woonzorglimburg_ontwikkel" / "layers.json"

OSGEO4W_PYTHON = Path(r"C:\OSGeo4W\bin\python-qgis.bat")
WINDOWS_OPENSSH = Path(r"C:\Windows\System32\OpenSSH")

SOURCE = Path(r"C:\LocalData\woonzorgwijzer_clientside_rendering\cbs100m_grid_data\2026\veerkracht2026\VKRnative.geojson")
WORK_DIR = HERE / "veerkracht_2026"
STAGED = WORK_DIR / "vkr_2026.geojson"

ARCHIVE = WORK_DIR / "veerkracht_2026.pmtiles"
LAYER = "veerkracht_2026"
FIELDS = ["id", "k_corp24", "k_kwb24", "dcon1824", "rvlg24", "dvlg1824", "focus24", "combi1824"]

# layer id in layers.json (= COG name) -> attribute burned
COGS = {
    "vkr_veerkracht_2026": "combi1824",
    "vkr_focus_2026": "focus24",
    "vkr_kwetsbaar_2026": "k_kwb24",
    "vkr_kwetsbaar_ontw_2026": "dcon1824",
    "vkr_overlast_2026": "rvlg24",
    "vkr_overlast_ontw_2026": "dvlg1824",
    "vkr_corporatie_2026": "k_corp24",
}

ZOOM = (0, 14)
MAX_SIZE = 4_000_000
MAX_FEATURES = 1_000_000

HOST = "wzl-data"
PMTILES_REMOTE = "/var/www/woonzorglimburg_data/pmtiles"
COG_REMOTE = "/var/www/woonzorglimburg_data/cog/comparison"
COG_REFERENCE = "veerkracht_limburg.cog.tif"  # any file of the comparison set; all share one grid


def log(message: str) -> None:
    print(message, flush=True)


def run(command: list[str], what: str) -> None:
    log(f"\n> {what}")
    result = subprocess.run(command, check=False, text=True)
    if result.returncode != 0:
        raise SystemExit(f"error: {what} failed (exit {result.returncode})")


def gdal_interpreter() -> list[str]:
    """An interpreter that can import the GDAL bindings (``osgeo``) and rasterio."""
    candidates = [[sys.executable]]
    if OSGEO4W_PYTHON.is_file():
        candidates.append([str(OSGEO4W_PYTHON)])
    for candidate in candidates:
        result = subprocess.run(candidate + ["-c", "import osgeo, rasterio"],
                                check=False, capture_output=True, text=True)
        if result.returncode == 0:
            return candidate
    raise SystemExit("error: no interpreter found with the GDAL bindings (osgeo) and rasterio")


def ssh_tool(name: str) -> str:
    if sys.platform == "win32":
        bundled = WINDOWS_OPENSSH / f"{name}.exe"
        if bundled.is_file():
            return str(bundled)
    found = shutil.which(name)
    if found is None:
        raise SystemExit(f"error: {name} not found on PATH")
    return found


# --- build -----------------------------------------------------------------

def stage(source: Path) -> None:
    """Lowercase the field names, keep only the known fields, drop empty geometry."""
    log(f"Staging {source.name}")
    data = json.loads(source.read_text(encoding="utf-8"))
    features = data.get("features", [])
    if not any(f.lower() == "combi1824" for f in (features[0].get("properties") or {})):
        raise SystemExit(f"error: {source} does not look like a veerkracht export (no COMBI1824)")
    kept = []
    unclassed = 0
    for feature in features:
        if not feature.get("geometry"):
            continue
        props = {k.lower(): v for k, v in (feature.get("properties") or {}).items()}
        # a handful of patches carry geometry but no classes at all; they keep
        # only the fields they have, so no rule draws them and no COG cell is burned
        if any(props.get(f) is None for f in FIELDS[1:]):
            unclassed += 1
        feature["properties"] = {f: props[f] for f in FIELDS if props.get(f) is not None}
        kept.append(feature)
    log(f"  {len(features):,} features, {len(features) - len(kept):,} without geometry dropped, "
        f"{unclassed:,} with missing class values")
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    out = {"type": "FeatureCollection", "name": LAYER, "crs": data.get("crs"), "features": kept}
    STAGED.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build(py: list[str], source: Path, with_cog: bool, reference: Path | None) -> list[Path]:
    if not source.is_file():
        raise SystemExit(f"error: input not found: {source}")
    stage(source)
    run(py + [str(GEOJSON_TO_PMTILES), "-o", str(ARCHIVE),
              "--layer", f"{LAYER}={STAGED}",
              "--minzoom", str(ZOOM[0]), "--maxzoom", str(ZOOM[1]),
              "--max-size", str(MAX_SIZE), "--max-features", str(MAX_FEATURES),
              "--name", ARCHIVE.stem,
              "--description", "Veerkracht Limburg 2026 (zeven veerkrachtkaarten)"],
        f"build {ARCHIVE.name}")
    built = [ARCHIVE]
    if with_cog:
        for layer_id, prop in COGS.items():
            out = WORK_DIR / f"{layer_id}.cog.tif"
            run(py + [str(GEOJSON_TO_COG), str(STAGED), str(out), "--property", prop,
                      "--like", str(reference),
                      "--match-rules", str(LAYERS_JSON), "--layer-id", layer_id],
                f"burn {out.name}")
            built.append(out)
    return built


def fetch_reference() -> Path:
    reference = WORK_DIR / "reference" / COG_REFERENCE
    if not reference.is_file():
        reference.parent.mkdir(parents=True, exist_ok=True)
        run([ssh_tool("scp"), f"{HOST}:{COG_REMOTE}/{COG_REFERENCE}", str(reference)],
            f"fetch grid reference {COG_REFERENCE}")
    return reference


# --- upload ----------------------------------------------------------------

def upload(files: list[Path]) -> None:
    """Stage on the host, keep the replaced file as .prev, then mv into place (atomic)."""
    ssh, scp = ssh_tool("ssh"), ssh_tool("scp")
    by_dir: dict[str, list[Path]] = {}
    for f in files:
        by_dir.setdefault(PMTILES_REMOTE if f.suffix == ".pmtiles" else COG_REMOTE, []).append(f)

    def remote_sh(script: str, check: bool = True) -> None:
        result = subprocess.run([ssh, HOST, script], check=False, text=True)
        if check and result.returncode != 0:
            raise SystemExit(f"error: remote command failed on {HOST} (exit {result.returncode})")

    for path, group in by_dir.items():
        staging = f"{path}/.staging-{time.strftime('%Y%m%d-%H%M%S')}"
        log(f"\nUploading {len(group)} file(s) -> {HOST}:{path}")
        remote_sh(f"mkdir -p '{staging}'")
        try:
            result = subprocess.run([scp, *map(str, group), f"{HOST}:{staging}/"], check=False)
            if result.returncode != 0:
                raise SystemExit(f"error: scp to {HOST} failed (exit {result.returncode})")
            moves = " && ".join(
                f"chmod a+r '{staging}/{f.name}' && "
                f"{{ [ ! -f '{path}/{f.name}' ] || cp -p '{path}/{f.name}' '{path}/{f.name}.prev'; }} && "
                f"mv '{staging}/{f.name}' '{path}/'"
                for f in group)
            remote_sh(f"{moves} && rmdir '{staging}'")
        except BaseException:
            remote_sh(f"rm -rf '{staging}'", check=False)
            raise
        remote_sh("stat -c '%s  %y  %n' " + " ".join(f"'{path}/{f.name}'" for f in group))


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", type=Path, default=SOURCE, help=f"Input GeoJSON (default: {SOURCE})")
    parser.add_argument("--skip-cog", action="store_true", help="Do not build or upload the filterRaster COGs")
    parser.add_argument("--no-build", action="store_true", help="Skip building; upload the last build")
    parser.add_argument("--upload", action="store_true", help=f"Copy the results to {HOST}")
    args = parser.parse_args(argv[1:])

    with_cog = not args.skip_cog
    if args.no_build:
        files = [ARCHIVE] + ([WORK_DIR / f"{n}.cog.tif" for n in COGS] if with_cog else [])
        missing = [f for f in files if not f.is_file()]
        if missing:
            raise SystemExit("error: --no-build but not built yet:\n  " + "\n  ".join(map(str, missing)))
    else:
        py = gdal_interpreter()
        reference = fetch_reference() if with_cog else None
        started = time.monotonic()
        files = build(py, args.source, with_cog, reference)
        log(f"\nBuilt in {time.monotonic() - started:.0f} s:")
        for f in files:
            log(f"  {f.stat().st_size:>12,}  {f.name}")

    if args.upload:
        upload(files)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
