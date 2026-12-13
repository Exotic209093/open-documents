"""Builds the fonts in staticresources/odDocifyFontsCjk.resource (maintainer only).

Downloads Noto Sans SC and Noto Sans KR (SIL Open Font License 1.1) from the google/fonts
repository, fixes them at weight 400 and keeps only the characters most documents use:

  NotoSansCJK-OD.ttf  GB2312 (Simplified Chinese) and JIS X 0208 (Japanese) characters,
                      kana, CJK punctuation and full-width forms
  NotoSansKR-OD.ttf   the 2,350 KS X 1001 hangul syllables and jamo

Usage (needs Python 3 with fonttools: pip install fonttools):

  python scripts/fonts/build-cjk-fonts.py <output folder>

Then zip NotoSansCJK-OD.ttf, NotoSansKR-OD.ttf and NotoSans-OFL.txt into
force-app/main/default/staticresources/odDocifyFontsCjk.resource.
"""
import sys
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

BASE = "https://github.com/google/fonts/raw/main/ofl"


def double_byte_charset(codec):
    chars = set()
    for hi in range(0xA1, 0xFF):
        for lo in range(0xA1, 0xFF):
            try:
                chars.update(bytes([hi, lo]).decode(codec))
            except UnicodeDecodeError:
                pass
    return chars


def build(src, out, codepoints):
    font = instancer.instantiateVariableFont(TTFont(src), {"wght": 400})
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.hinting = False
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=codepoints)
    sub.subset(font)
    covered = sum(1 for c in codepoints if c in font.getBestCmap())
    font.save(out)
    print(f"{out.name}: {covered} of {len(codepoints)} characters, {out.stat().st_size} bytes")


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    sc, kr = out / "NotoSansSC.ttf", out / "NotoSansKR.ttf"
    urllib.request.urlretrieve(f"{BASE}/notosanssc/NotoSansSC%5Bwght%5D.ttf", sc)
    urllib.request.urlretrieve(f"{BASE}/notosanskr/NotoSansKR%5Bwght%5D.ttf", kr)
    urllib.request.urlretrieve(f"{BASE}/notosanssc/OFL.txt", out / "NotoSans-OFL.txt")

    cjk = double_byte_charset("gb2312") | double_byte_charset("euc_jp")
    ranges = [(0x3000, 0x303F), (0x3040, 0x309F), (0x30A0, 0x30FF), (0xFF00, 0xFFEF)]
    cjk_points = {ord(c) for c in cjk if ord(c) > 0x2E7F}
    for lo, hi in ranges:
        cjk_points.update(range(lo, hi + 1))
    build(sc, out / "NotoSansCJK-OD.ttf", sorted(cjk_points))

    hangul = {ord(c) for c in double_byte_charset("euc_kr") if 0xAC00 <= ord(c) <= 0xD7A3}
    hangul.update(range(0x3131, 0x318F))
    hangul.update(range(0x1100, 0x1200))
    build(kr, out / "NotoSansKR-OD.ttf", sorted(hangul))


if __name__ == "__main__":
    main()
