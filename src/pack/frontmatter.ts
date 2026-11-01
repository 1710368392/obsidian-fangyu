/** 地图包与场景笔记的 frontmatter 工具：纯字符串，不碰 Obsidian 运行环境，可单测。 */

/** 读一行 frontmatter；冒号半角全角都认，值可带引号；没有这行或值为空 → null */
export function frontmatterField(content: string, key: string): string | null {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!fm) return null;
  const m = new RegExp(`^\\s*${key}\\s*[:：](.*)$`, "m").exec(fm[1]);
  if (!m) return null;
  const v = m[1].trim().replace(/^["'](.*)["']$/, "$1").trim();
  return v || null;
}

/** 改一行 frontmatter；没有这一行就插在 `---` 之后 */
export function setField(content: string, key: string, value: string): string {
  const re = new RegExp(`^\\s*${key}\\s*[:：].*$`, "m");
  if (re.test(content)) return content.replace(re, `${key}: ${value}`);
  if (/^---\r?\n/.test(content)) return content.replace(/^---\r?\n/, `---\n${key}: ${value}\n`);
  return content;
}

/** 场景笔记进包前去掉 `范围:`：包里的范围由「包根」决定，不该带着原库的路径 */
export function stripScope(content: string): string {
  return content
    .split(/\r?\n/)
    .filter((line) => !/^\s*范围\s*[:：]/.test(line))
    .join("\n");
}
