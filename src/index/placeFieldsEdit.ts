/** 属性面板新编辑项的纯逻辑（2026-12-04 用户选 1+5+8）：
 *  沿革 raw 规整 / 标签输入解析与 YAML 值生成。不碰 DOM、不碰文件，便于单测。 */

/** 沿革输入框：一行一条，或分号分隔；空行丢掉，其余**原文照留**。 */
export function normalizeDatedTextRaw(text: string): string | null {
  const segs = text.split(/[；;\n\r]+/).map((s) => s.trim()).filter(Boolean);
  return segs.length ? segs.join("；") : null;
}

/** 标签输入框：逗号 / 中文逗号 / 空白分隔；去重且保序。 */
export function parseTagInput(text: string): string[] {
  return [...new Set(text.split(/[,，\s]+/).map((s) => s.trim().replace(/^#/, "")).filter(Boolean))];
}

/** 写成 frontmatter 的 YAML flow sequence（`tags: ["a", "b"]`）；空 = 删字段。 */
export function formatTagField(tags: string[]): string | null {
  return tags.length ? JSON.stringify(tags) : null;
}

/** 标签列表的显示文本：逗号分隔，供输入框回填。 */
export function formatTagInput(tags: string[]): string {
  return tags.join(", ");
}
