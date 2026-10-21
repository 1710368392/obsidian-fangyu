/** Lucide 图标（ISC 许可）转成的路径数据，viewBox 24×24 */
export const ICON_PATHS: Record<string, string> = {
  "school": "M14 21v-3a2 2 0 0 0-4 0v3M18 4.933V21m4 6 7.106-3.79a2 2 0 0 1 1.788 0L20 6m6 11-3.52 2.147a1 1 0 0 0-.48.854V19a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a1 1 0 0 0-.48-.853L18 11M6 4.933V21M10.0,9.0a2.0,2.0 0 1,0 4.0,0a2.0,2.0 0 1,0 -4.0,0",
  "landmark": "M10 18v-7M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949zM14 18v-7M18 18v-7M3 22h18M6 18v-7",
  "building-2": "M10 12h4M10 8h4M14 21v-3a2 2 0 0 0-4 0v3M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16",
  "utensils": "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7",
  "footprints": "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4",
  "swords": "m13 19 6-6M14.5 17.5 3.586 6.586A2 2 0 013 5.172V3h2.172a2 2 0 011.414.586L17.5 14.5m14.828 6.172 2.586-2.586A2 2 0 0118.828 3H21v2.172a2 2 0 01-.586 1.414l-2.586 2.586m16 16 4 4m19 21 2-2m5 14 4 4m5 21-2-2M7.5 16.5 4 20",
  "mountain-snow": "m8 3 4 8 5-5 5 15H2L8 3zM4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19",
  "flag": "M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528",
};

const cache = new Map<string, Path2D>();

export function iconPath(name: string): Path2D | null {
  const d = ICON_PATHS[name];
  if (!d) return null;
  let p = cache.get(name);
  if (!p) {
    try {
      p = new Path2D(d);
    } catch (e) {
      return null;
    }
    cache.set(name, p);
  }
  return p;
}

/** 图层名 → 图标。返回空串表示用圆点 */
const RULES: Array<[RegExp, string]> = [
  [/院校|大学|学校|school/i, "school"],
  [/文化|古迹|遗址|博物|庙|寺|塔|陵/i, "landmark"],
  [/官方|政务|政府|机关/i, "building-2"],
  [/餐|食|吃|美食/i, "utensils"],
  [/足|旅|行程|走过/i, "footprints"],
  [/事件|战|战役|兵/i, "swords"],
  [/自然|山|风景|景区|湖|河/i, "mountain-snow"],
  [/标记|旗|节点/i, "flag"],
];

export function iconForLayer(layer: string): string {
  for (const [re, name] of RULES) if (re.test(layer)) return name;
  return "";
}

export function hasIcon(name: string): boolean {
  return !!ICON_PATHS[name];
}
