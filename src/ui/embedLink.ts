/** 新建标点时「引用笔记」生成的那段 markdown。
 *
 *  两个约束：
 *  1. 必须是**嵌入**（`![[…]]`）——只写 `[[…]]` 只是一个链接，正文里看不到笔记内容（2026-10-27 用户报的 bug）。
 *  2. 同名笔记不止一篇时要带路径，否则 Obsidian 会绑到第一份同名文件上。
 *
 *  抽成纯函数是为了能单测：调用方只要把 vault 里的文件列表（basename + path）和马选中的那篇传进来。
 */
export function buildEmbedLink(
  all: Array<{ basename: string; path: string }>,
  file: { basename: string; path: string }
): string {
  const dup = all.filter((x) => x.basename === file.basename).length > 1;
  const target = dup ? file.path.replace(/\.md$/, "") : file.basename;
  return `![[${target}]]`;
}
