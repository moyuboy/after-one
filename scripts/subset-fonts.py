#!/usr/bin/env python3
"""按页面实际用字重新生成自托管字体子集（可选，仅在新增文案生僻字后需要）。

依赖：Python 3.10+、fonttools、brotli（pip install fonttools brotli）
准备源字体（不提交到仓库，放在 .font-sources/）：
  - SmileySans-Oblique.ttf
    https://github.com/atelier-anchor/smiley-sans/releases/latest
  - NotoSerifSC[wght].ttf
    https://raw.githubusercontent.com/google/fonts/main/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf
然后运行：
  python scripts/subset-fonts.py
"""
from __future__ import annotations

import argparse
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "assets" / "fonts"
FALLBACK_CHARS = (
    "…—·「」『』《》【】（）×→←↑↓↳✓✕＊"
    "0123456789一二三四五六日周天年月日时分秒"
    "摸鱼OwenAFTERONEHOUSETABLE加班请客老规矩准点过点迟交按时"
)


def collect_chars() -> str:
    chars = {chr(i) for i in range(32, 127)}
    chars.update(FALLBACK_CHARS)
    for pattern in ("*.ts", "*.tsx", "*.css"):
        for path in (ROOT / "src").rglob(pattern):
            chars.update(path.read_text(encoding="utf-8"))
    chars.update((ROOT / "index.html").read_text(encoding="utf-8"))
    chars.discard("\n")
    chars.discard("\r")
    return "".join(sorted(chars))


def run_subset(source: Path, target: Path, chars_file: Path) -> None:
    subset.main([
        str(source),
        f"--text-file={chars_file}",
        "--flavor=woff2",
        f"--output-file={target}",
        "--layout-features=*",
        "--no-hinting",
        "--desubroutinize",
        "--name-IDs=*",
        "--name-languages=*",
    ])
    print(f"  {target.name}: {target.stat().st_size:,} bytes")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, default=ROOT / ".font-sources")
    parser.add_argument("--tmp", type=Path, default=ROOT / ".font-sources" / ".subset-cache")
    args = parser.parse_args()

    smiley = args.sources / "SmileySans-Oblique.ttf"
    noto = args.sources / "NotoSerifSC[wght].ttf"
    for source in (smiley, noto):
        if not source.exists():
            raise SystemExit(f"缺少源字体：{source}（下载地址见脚本顶部说明）")

    args.tmp.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    chars_file = args.tmp / "chars.txt"
    chars = collect_chars()
    chars_file.write_text(chars, encoding="utf-8")
    print(f"实际用字 {len(chars)} 个；子集输出到 {OUT}")

    for weight in (500, 700):
        variable = TTFont(str(noto))
        static = instantiateVariableFont(variable, {"wght": weight}, inplace=False)
        static_path = args.tmp / f"NotoSerifSC-{weight}.ttf"
        static.save(str(static_path))
        run_subset(static_path, OUT / f"noto-serif-sc-{weight}.woff2", chars_file)

    run_subset(smiley, OUT / "smiley-sans.woff2", chars_file)
    print("完成。DM Mono 为拉丁符号字体，保持 Fontsource 完整 woff2 不变。")


if __name__ == "__main__":
    main()
