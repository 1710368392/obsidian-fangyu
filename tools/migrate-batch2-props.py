"""16 号计划批 2：属性页接手「图标管理」与「笔记正文」，预览/图标库两个入口下架。

每处替换都带 assert，条数对不上就当场炸，不静默失败。
"""
import io, os, sys, ctypes

if os.name == "nt":
    ctypes.windll.kernel32.SetConsoleOutputCP(65001)
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = os.path.join(ROOT, "src", "ui", "propsPanel.ts")

# 换行按文件原样保留：仓库里有的文件是 LF、有的是 CRLF，统一化会污染 diff。
# 处理时用 LF 写 old/new，写回时还原成文件本来的换行。
with io.open(P, "rb") as f:
    raw = f.read().decode("utf-8")
crlf = "\r\n" in raw[:500]
s = raw.replace("\r\n", "\n")

n = 0


def rep(old, new, times=1):
    global s, n
    c = s.count(old)
    assert c == times, "条数对不上：%r 期望 %d 处，实际 %d 处" % (old[:70], times, c)
    s = s.replace(old, new)
    n += 1


# ① 渲染笔记正文要用 MarkdownRenderer + Component
rep(
    'import { Menu, Modal, Notice, parseYaml, setIcon, TFile } from "obsidian";\n'
    'import type { App } from "obsidian";',
    'import { MarkdownRenderer, Menu, Modal, Notice, parseYaml, setIcon, TFile } from "obsidian";\n'
    'import type { App, Component } from "obsidian";',
)

# ② host 接口补 component（渲染正文必须的生命周期宿主）
rep(
    "export interface PropsPanelHost {\n  afterLayerMembershipChange(): void;\n  app: App;\n",
    "export interface PropsPanelHost {\n  afterLayerMembershipChange(): void;\n  app: App;\n"
    "  /** 渲染笔记正文要用：MarkdownRenderer 的第 5 参（生命周期宿主） */\n  component: Component;\n",
)

# ③ 删「图标库」面板构建器——入口下架，增删改走选图标弹窗
a = s.index("  /** 「图标库」面板：内置 + 自定义，末尾一个「＋」新建；右键自定义图标可删 */")
b = s.index(
    "  /* ═══════════════════════════════════════════════════════════\n"
    "     路线工作室：库 / 当前。挂在右侧工具坞「路线」里。"
)
assert a < b, "图标库构建器的起止标记顺序不对"
s = s[:a] + s[b:]
n += 1

# ④ 属性页末尾接笔记正文 + 新增渲染方法
rep(
    '    act("选图标…", "给这个点换图标（写回笔记 frontmatter）", () => this.pickIconFor(p));\n  }\n',
    '    act("选图标…", "给这个点换图标（写回笔记 frontmatter）", () => this.pickIconFor(p));\n'
    "\n"
    "    // 笔记正文（16 号计划批 2：预览面板下架，正文并进属性页）\n"
    '    const noteBox = container.createDiv({ cls: "fy-props-note markdown-rendered" });\n'
    "    void this.renderPlaceNoteInto(p, noteBox);\n"
    "  }\n"
    "\n"
    "  /** 把地点笔记的正文渲染进容器（批 2：预览面板并进属性页，正文在这一页看）。\n"
    "   *  与旧预览面板同一套读法：先剥掉 frontmatter，再交给 MarkdownRenderer。 */\n"
    "  private async renderPlaceNoteInto(p: Place, el: HTMLElement) {\n"
    "    const file = this.host.app.vault.getAbstractFileByPath(p.path);\n"
    "    if (!(file instanceof TFile)) {\n"
    '      el.createDiv({ cls: "fy-muted", text: "这个点没有对应的笔记" });\n'
    "      return;\n"
    "    }\n"
    "    const raw = await this.host.app.vault.cachedRead(file);\n"
    r"""    const text = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");"""
    "\n"
    "    await MarkdownRenderer.render(this.host.app, text, el, p.path, this.host.component);\n"
    "  }\n",
)

# ⑤ 选图标弹窗：传自定义图标清单 + 删除回调（弹窗里也能删，不必再开图标库）
rep(
    "      choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),\n"
    "      onCreate: () =>\n",
    "      choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),\n"
    "      customIds: customIconList().map((c) => c.id),\n"
    "      onDelete: async (id) => {\n"
    "        const st = this.host.plugin.settings;\n"
    '        st.customIcons = (st.customIcons ?? []).filter((c) => c.id !== id);\n'
    "        setCustomIcons(st.customIcons);\n"
    "        await this.host.plugin.saveSettings();\n"
    "        this.host.invalidate();\n"
    '        new Notice(`已删除图标「${iconLabel(id)}」；用到它的标点会退回分组推导的图标`);\n'
    "      },\n"
    "      onCreate: () =>\n",
)

# ⑥ 新建图标后不再刷「图标库」面板（它已经没了）
rep(
    '        void this.host.plugin.saveSettings();\n'
    '        this.host.dock!.refreshToolBody("icons");\n'
    "        this.host.invalidate();\n"
    "        done(id);\n",
    "        void this.host.plugin.saveSettings();\n"
    "        this.host.invalidate();\n"
    "        done(id);\n",
)

if crlf:
    s = s.replace("\n", "\r\n")
with io.open(P, "wb") as f:
    f.write(s.encode("utf-8"))

print("propsPanel.ts：%d 处替换/删除完成（换行 %s）" % (n, "CRLF" if crlf else "LF"))
