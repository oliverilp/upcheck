#!/usr/bin/env python3
"""Pack upcheck's release artifacts reproducibly (Python 3.9+ standard library only).

    python3 scripts/package.py lambdas [--out dist]  # dist/checker.zip, dist/api.zip
    python3 scripts/package.py web     [--out dist]  # dist/web.tar.gz from web/dist
    python3 scripts/package.py sums    [--out dist]  # dist/SHA256SUMS of the artifacts

It packs existing builds; `task package` runs them first:
- `lambdas` zips backend/dist/checker and backend/dist/api (`pnpm --filter @upcheck/backend
  build`): index.mjs at the zip root, for runtime nodejs24.x, handler index.handler.
- `web` packs web/dist (`pnpm --filter upcheck-web build`). It never includes status.json,
  which the checker owns in the bucket.

The same sources and lockfile give the same bytes on any host: archive entries are sorted,
timestamps are fixed and owners/modes are normalised.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIST = ROOT / "backend" / "dist"
WEB_DIST = ROOT / "web" / "dist"
FUNCTIONS = ("checker", "api")
ARTIFACTS = ("checker.zip", "api.zip", "web.tar.gz")
ZIP_EPOCH = (1980, 1, 1, 0, 0, 0)  # the earliest time a zip entry can hold
EXCLUDED_WEB_FILES = {"status.json"}


def show(path: Path) -> str:
    """path relative to the repository when it is inside it."""
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


def pack_lambdas(out: Path) -> None:
    for fn in FUNCTIONS:
        bundle = BACKEND_DIST / fn
        if not (bundle / "index.mjs").is_file():
            sys.exit(f"{show(bundle / 'index.mjs')} is missing: run `pnpm --filter @upcheck/backend build` first")
        target = out / f"{fn}.zip"
        with zipfile.ZipFile(target, "w") as zf:
            for path in sorted(p for p in bundle.rglob("*") if p.is_file() and p.name != ".DS_Store"):
                info = zipfile.ZipInfo(path.relative_to(bundle).as_posix(), date_time=ZIP_EPOCH)
                info.create_system = 3  # Unix, so the mode below is kept
                info.external_attr = (0o100644 & 0xFFFF) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                zf.writestr(info, path.read_bytes(), compresslevel=9)
        print(f"{show(target)}  (nodejs24.x, index.handler)")


def pack_web(out: Path) -> None:
    if not (WEB_DIST / "index.html").is_file():
        sys.exit("web/dist/index.html is missing: run `pnpm build` in web/ first")
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for path in sorted(WEB_DIST.rglob("*")):
            rel = path.relative_to(WEB_DIST).as_posix()
            if path.name in EXCLUDED_WEB_FILES or path.name == ".DS_Store":
                continue
            info = tarfile.TarInfo(rel)
            info.mtime = 0
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            if path.is_dir():
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            elif path.is_file():
                data = path.read_bytes()
                info.size, info.mode = len(data), 0o644
                tar.addfile(info, io.BytesIO(data))
    target = out / "web.tar.gz"
    with open(target, "wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0, compresslevel=9) as gz:
        gz.write(raw.getvalue())
    print(show(target))


def write_sums(out: Path) -> None:
    lines = []
    for name in ARTIFACTS:
        path = out / name
        if not path.is_file():
            sys.exit(f"{show(path)} is missing: run the lambdas and web steps first")
        lines.append(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {name}\n")
    (out / "SHA256SUMS").write_text("".join(lines))
    sys.stdout.write("".join(lines))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("lambdas", "web", "sums"))
    parser.add_argument("--out", default=str(ROOT / "dist"), help="output directory (default: dist/)")
    args = parser.parse_args()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    {"lambdas": pack_lambdas, "web": pack_web, "sums": write_sums}[args.step](out)


if __name__ == "__main__":
    main()
