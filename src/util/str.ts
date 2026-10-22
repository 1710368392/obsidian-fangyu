/** 解析层共用的小工具：字符串归一、数字兜底。 */

export function toStr(v: any): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(toStr).join("/");
  return String(v).trim();
}

/** 键名归一：去空白 / 下划线 / 连字符并转小写（中文不受影响） */
export const normKey = (k: string) => String(k).trim().toLowerCase().replace(/[\s_-]/g, "");

export function numOr(v: any): number | undefined {
  const n = Number(v);
  return isFinite(n) ? n : undefined;
}
