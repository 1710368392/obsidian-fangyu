#!/usr/bin/env python3
"""按 UTF-8 文件名打 zip，并在写完后回读校验。

用法：
    python tools/zip-utf8.py <out.zip> <baseDir> <rel> [rel...]

Windows 自带的 Compress-Archive 在部分环境下会把中文文件名写成本地代码页，
解压后变成乱码；Python 的 zipfile 会为非 ASCII 名设置 UTF-8 标志位（bit 11）。
校验项：条目数、非 ASCII 名数量、是否含绝对路径或 `..` 路径穿越。
"""
import sys
import zipfile
from pathlib import Path


def iter_files(base: Path, rel: str):
    p = base / rel
    if p.is_file():
        yield p
    elif p.is_dir():
        for f in sorted(p.rglob("*")):
            if f.is_file():
                yield f
    else:
        raise SystemExit(f"missing input: {p}")


def main() -> int:
    if len(sys.argv) < 4:
        print("usage: python tools/zip-utf8.py <out.zip> <baseDir> <rel> [rel...]")
        return 2

    out = Path(sys.argv[1])
    base = Path(sys.argv[2])
    rels = sys.argv[3:]

    out.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    source_bytes = 0

    with zipfile.ZipFile(
        out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False
    ) as zf:
        for rel in rels:
            for f in iter_files(base, rel):
                arcname = f.relative_to(base).as_posix()
                zf.write(f, arcname)
                count += 1
                source_bytes += f.stat().st_size

    with zipfile.ZipFile(out) as zf:
        names = zf.namelist()
        risky = [n for n in names if n.startswith("/") or ".." in n.split("/")]
        non_ascii = [n for n in names if not n.isascii()]
        bad_crc = zf.testzip()

    print(
        f"zip: {out}  entries={count}  source={source_bytes / 1048576:.1f}MB  "
        f"archive={out.stat().st_size / 1048576:.1f}MB"
    )
    print(f"verify: entries={len(names)} non-ascii={len(non_ascii)} risky={len(risky)}")
    if bad_crc:
        print(f"CRC 校验失败：{bad_crc}")
        return 1
    if risky:
        print(f"存在不安全路径：{risky[:5]}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
