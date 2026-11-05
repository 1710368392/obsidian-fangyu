/** 坐标字段的容错解析：不涉及地图渲染，纯文本 → 数值。 */

/** 容错解析坐标：字符串 / 数组 / 对象，中英文逗号均可；自动纠正 lng,lat 顺序 */
export function parseCoord(v: any): [number, number] | null {
  let a: number | null = null;
  let b: number | null = null;

  if (v == null) return null;

  if (Array.isArray(v) && v.length >= 2) {
    a = Number(v[0]);
    b = Number(v[1]);
  } else if (typeof v === "object") {
    const lat = Number((v as any).lat ?? (v as any).latitude);
    const lng = Number((v as any).lng ?? (v as any).lon ?? (v as any).longitude);
    if (isFinite(lat) && isFinite(lng)) return normalize(lat, lng);
    return null;
  } else {
    const s = String(v).replace(/[，、;；]/g, ",").trim();
    const m = s.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }

  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  return normalize(a, b);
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
