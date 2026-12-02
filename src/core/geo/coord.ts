/** 坐标字段的容错解析：不涉及地图渲染，纯文本 → 数值。 */

/** 从一个坐标值里取出两个数：只做「读不出数」的判断，不判越界。 */
function extractPair(v: any): [number, number] | null {
  let a: number | null = null;
  let b: number | null = null;

  if (v == null) return null;

  if (Array.isArray(v) && v.length >= 2) {
    a = Number(v[0]);
    b = Number(v[1]);
  } else if (typeof v === "object") {
    const lat = Number((v as any).lat ?? (v as any).latitude);
    const lng = Number((v as any).lng ?? (v as any).lon ?? (v as any).longitude);
    if (isFinite(lat) && isFinite(lng)) return [lat, lng];
    return null;
  } else {
    const s = String(v).replace(/[，、;；]/g, ",").trim();
    const m = s.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }

  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  return [a, b];
}

/** 容错解析坐标：字符串 / 数组 / 对象，中英文逗号均可；自动纠正 lng,lat 顺序 */
export function parseCoord(v: any): [number, number] | null {
  const pair = extractPair(v);
  return pair ? normalize(pair[0], pair[1]) : null;
}

/** 坐标读不出来的原因：`unparsable` = 读不出两个数；`out-of-range` = 有数但超过
 *  ±90 / ±180（parseCoord 对两种都返回 null，体检页需要分开说）。 */
export function coordIssue(v: any): "unparsable" | "out-of-range" | null {
  const pair = extractPair(v);
  if (!pair) return "unparsable";
  return normalize(pair[0], pair[1]) ? null : "out-of-range";
}

/** 是否靠「第一个数是经度」才读通的：纬度不可能超过 ±90，所以这是明确证据。
 *  只用于体检提示，解析端仍然照旧自动纠正，不改用户写下的顺序。 */
export function looksSwapped(v: any): boolean {
  const pair = extractPair(v);
  if (!pair) return false;
  const [a, b] = pair;
  return Math.abs(a) > 90 && Math.abs(a) <= 180 && Math.abs(b) <= 90;
}

function normalize(a: number, b: number): [number, number] | null {
  // 常规：第一个是纬度
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return [a, b];
  // 反了：第一个是经度
  if (Math.abs(a) <= 180 && Math.abs(b) <= 90) return [b, a];
  return null;
}

/** 解析「62%, 37%」这类图片世界坐标，返回 0..1 归一化值 */
export function parsePercentPair(v: any): [number, number] | null {
  if (v == null) return null;
  let a: number | null = null;
  let b: number | null = null;
  if (Array.isArray(v) && v.length >= 2) {
    a = Number(String(v[0]).replace("%", ""));
    b = Number(String(v[1]).replace("%", ""));
  } else if (typeof v === "object") {
    a = Number(String((v as any).x).replace("%", ""));
    b = Number(String((v as any).y).replace("%", ""));
  } else {
    const m = String(v).match(/(-?\d+(?:\.\d+)?)\s*%?\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*%?/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }
  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  // 允许 0-100 或 0-1 两种写法
  const nx = a > 1 ? a / 100 : a;
  const ny = b > 1 ? b / 100 : b;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  return [nx, ny];
}
