"""styles.css 安全去重：只删「选择器 + 内容逐字相同」的重复规则块。

为什么安全：CSS 里两条完全相同的规则，后者覆盖前者但值一样，删掉前者渲染结果不变。
同选择器但内容不同的块**一律不动**（那是真正的覆盖，删了就改样式）。
带 @ 的块（@media / @supports / @font-face）整块跳过，不在里面动手。

用法：
  python tools/dedup-css.py styles.css            # 只报告
  python tools/dedup-css.py styles.css --write    # 真的写回
"""
import sys
import re

def parse_blocks(text):
    """返回 [(selector, body, start, end)]，start/end 是块在原文中的下标（含 {}）。"""
    blocks = []
    i, n = 0, len(text)
    while i < n:
        # 跳过空白与注释
        if text[i].isspace():
            i += 1
            continue
        if text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        # 读选择器直到 '{'
        j = i
        while j < n and text[j] not in "{;":
            # 选择器里可能有注释
            if text.startswith("/*", j):
                k = text.find("*/", j + 2)
                j = n if k < 0 else k + 2
                continue
            j += 1
        if j >= n:
            break
        if text[j] == ";":
            # @import 之类，跳过
            i = j + 1
            continue
        selector = text[i:j].strip()
        # 括号配平找结尾
        depth = 0
        k = j
        while k < n:
            c = text[k]
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    k += 1
                    break
            elif text.startswith("/*", k):
                m = text.find("*/", k + 2)
                k = n if m < 0 else m + 2
                continue
            k += 1
        body = text[j + 1:k - 1]
        if selector.startswith("@"):
            blocks.append((selector, body, i, k, True))   # 4=True 表示 @ 块，跳过
        else:
            blocks.append((selector, body, i, k, False))
        i = k
    return blocks


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


def main():
    path = sys.argv[1]
    write = "--write" in sys.argv
    text = open(path, encoding="utf-8").read()
    blocks = [b for b in parse_blocks(text) if not b[4]]

    # 按 (选择器, 内容) 分组；**只删非最后一次出现的那份**。
    # 关键：如果删掉的是最后一份，而后面还有同选择器不同内容的块，层叠结果会变。
    # 保留最后一份 = 最终生效值原样不动。
    groups = {}
    for idx, (sel, body, start, end, _) in enumerate(blocks):
        groups.setdefault((norm(sel), norm(body)), []).append(idx)

    dup = []
    for key, idxs in groups.items():
        if len(idxs) > 1:
            for i in idxs[:-1]:
                sel, body, start, end, _ = blocks[i]
                dup.append((sel, start, end, idxs[-1]))

    total_lines = text.count("\n") + 1
    dup_lines = sum(text[s:e].count("\n") + 1 for _, s, e, _ in dup)
    print(f"文件 {total_lines} 行；逐字相同的重复规则块 {len(dup)} 个，共 {dup_lines} 行")
    for sel, s, e, first in dup[:12]:
        line = text[:s].count("\n") + 1
        print(f"  行 {line:>4}  {sel[:60]}")

    if not dup:
        print("没有可安全删除的重复块")
        return

    # 从后往前删，避免下标失效
    out = text
    for _, s, e, _ in sorted(dup, key=lambda x: -x[1]):
        # 连同一行前面的缩进与后面的换行一起删
        a = out.rfind("\n", 0, s) + 1
        b = e
        while b < len(out) and out[b] in " \t\r":
            b += 1
        if b < len(out) and out[b] == "\n":
            b += 1
        out = out[:a] + out[b:]

    new_lines = out.count("\n") + 1
    print(f"删除后 {new_lines} 行（少 {total_lines - new_lines} 行）")

    # 硬验证：每个选择器的「最终生效内容」必须一个字节都没变
    def final_map(src):
        m = {}
        for sel, body, _s, _e, at in parse_blocks(src):
            if at:
                continue
            m[norm(sel)] = norm(body)
        return m

    before, after = final_map(text), final_map(out)
    changed = [k for k in before if k in after and before[k] != after[k]]
    lost = [k for k in before if k not in after]
    added = [k for k in after if k not in before]
    print(f"选择器 {len(before)} → {len(after)}；生效内容变了 {len(changed)}；丢失 {len(lost)}；新增 {len(added)}")
    if changed or lost or added:
        print("!! 验证未通过，拒绝写回")
        for k in (changed + lost + added)[:8]:
            print("   ", k[:70])
        return

    print("验证通过：最终生效样式完全一致")

    if write:
        open(path, "w", encoding="utf-8", newline="\n").write(out)
        print("已写回")
    else:
        print("（只报告，加 --write 才写回）")


if __name__ == "__main__":
    main()
