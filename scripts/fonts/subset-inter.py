#!/usr/bin/env python3
"""Rebuilds frontend/src/assets/fonts/inter-latin{,-ext}.woff2, the Jira style's face (Inter, OFL).

The source is the @fontsource-variable/inter package (5.2.8), whose latin and latin-ext files are variable (wght
100-900). This keeps wght 400-700, Latin-1 plus punctuation (latin) and Latin Extended-A (latin-ext), and only the
layout features Cuisle uses, so both files together stay inside the size-limit font budget (about 36 KB).

  npm pack @fontsource-variable/inter@5.2.8 && tar xzf fontsource-variable-inter-5.2.8.tgz
  python3 -m venv venv && venv/bin/pip install fonttools==4.60.1 brotli==1.1.0
  venv/bin/python scripts/fonts/subset-inter.py package/files frontend/src/assets/fonts

The unicode ranges must match the @font-face rules in frontend/src/styles/base.css.
"""
import sys
import tempfile
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2190-2193,U+2212,U+2215,U+FEFF,U+FFFD"
LATIN_EXT = "U+0100-017F"
FEATURES = ["kern", "tnum", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "case"]


def build(src: Path, unicodes: str, dst: Path) -> None:
    font = instancer.instantiateVariableFont(TTFont(src), {"wght": (400, 700)})
    with tempfile.TemporaryDirectory() as tmp:
        mid = Path(tmp) / "inst.ttf"
        font.save(mid)
        opts = subset.Options()
        opts.flavor = "woff2"
        opts.layout_features = FEATURES
        opts.hinting = False
        opts.desubroutinize = True
        f = subset.load_font(str(mid), opts)
        s = subset.Subsetter(opts)
        s.populate(unicodes=subset.parse_unicodes(unicodes))
        s.subset(f)
        subset.save_font(f, str(dst), opts)
    print(f"{dst}: {dst.stat().st_size} bytes")


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("usage: subset-inter.py <fontsource files dir> <output dir>")
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    build(src / "inter-latin-wght-normal.woff2", LATIN, out / "inter-latin.woff2")
    build(src / "inter-latin-ext-wght-normal.woff2", LATIN_EXT, out / "inter-latin-ext.woff2")


if __name__ == "__main__":
    main()
