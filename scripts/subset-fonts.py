#!/usr/bin/env python3
"""按页面实际用字重新生成内联的 Fusion Pixel 12px 字体子集（可选，仅在新增文案生僻字后需要）。

构建只使用 src/assets/fonts/fusion-pixel-12px.woff2 这一份字体；脚本也只生成它，
不再生成站点已不再引用的历史字体（Noto Serif / Smiley Sans / DM Mono）。

依赖：Python 3.10+、fonttools、brotli（pip install fonttools brotli）
准备源字体（不提交到仓库，放在 .font-sources/）：
  - fusion-pixel-12px-proportional-zh_hans.ttf
    从 https://github.com/TakWolf/fusion-pixel-font/releases 的 12px 比例版压缩包中解出
然后运行：
  python scripts/subset-fonts.py
  python scripts/subset-fonts.py --source .font-sources/fusion-pixel-12px-proportional-zh_hans.ttf

可用 --chars-file 查看本次收集到的完整用字集合。
"""
from __future__ import annotations

import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "assets" / "fonts"
TARGET = OUT / "fusion-pixel-12px.woff2"
SOURCE_NAME = "fusion-pixel-12px-proportional-zh_hans.ttf"
RELEASE_URL = "https://github.com/TakWolf/fusion-pixel-font/releases"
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


def resolve_source(explicit: Path | None, sources_dir: Path) -> Path:
    if explicit is not None:
        if not explicit.exists():
            raise SystemExit(f"缺少源字体：{explicit}（下载地址见脚本顶部说明）")
        return explicit
    preferred = sources_dir / SOURCE_NAME
    if preferred.exists():
        return preferred
    candidates = sorted(sources_dir.glob("fusion-pixel-12px*proportional*zh_hans*.ttf"))
    if len(candidates) == 1:
        return candidates[0]
    if len(candidates) > 1:
        names = "\n  ".join(str(path) for path in candidates)
        raise SystemExit(f"找到多个候选源字体，请用 --source 指定其中一个：\n  {names}")
    raise SystemExit(
        f"缺少源字体：{preferred}\n"
        f"请从 {RELEASE_URL} 下载 12px 比例版（简体中文），把 {SOURCE_NAME} 放到 {sources_dir}，"
        "或用 --source 指定路径。"
    )


def load_subset_tools():
    try:
        from fontTools import subset
        from fontTools.ttLib import TTFont
        import brotli  # noqa: F401  # woff2 编码需要
    except ImportError as error:
        raise SystemExit("缺少字体子集依赖：请先运行 pip install fonttools brotli") from error
    return subset, TTFont


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=None, help=f"Fusion Pixel 12px 源 TTF（默认 .font-sources/{SOURCE_NAME}）")
    parser.add_argument("--sources", type=Path, default=ROOT / ".font-sources", help="源字体目录")
    parser.add_argument("--tmp", type=Path, default=ROOT / ".font-sources" / ".subset-cache", help="临时目录")
    parser.add_argument("--chars-file", type=Path, default=None, help="把收集到的用字写到指定文件（便于核对）")
    args = parser.parse_args()

    source = resolve_source(args.source, args.sources)
    subset, TTFont = load_subset_tools()

    args.tmp.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    chars = collect_chars()
    chars_file = args.tmp / "chars.txt"
    chars_file.write_text(chars, encoding="utf-8")
    if args.chars_file is not None:
        args.chars_file.parent.mkdir(parents=True, exist_ok=True)
        args.chars_file.write_text(chars, encoding="utf-8")
    print(f"源字体：{source}")
    print(f"实际用字 {len(chars)} 个；子集输出到 {TARGET.relative_to(ROOT)}")

    # 先打开一次源字体，尽早暴露损坏/格式不符的源文件，再交给 fontTools.subset 写出 woff2。
    TTFont(str(source)).close()
    subset.main([
        str(source),
        f"--text-file={chars_file}",
        "--flavor=woff2",
        f"--output-file={TARGET}",
        "--layout-features=*",
        "--no-hinting",
        "--desubroutinize",
        "--name-IDs=*",
        "--name-languages=*",
    ])
    print(f"完成：{TARGET.name} = {TARGET.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
