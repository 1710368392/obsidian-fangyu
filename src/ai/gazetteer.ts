import { App } from "obsidian";

export type Coord = [number, number];

const SUFFIXES = [
  "特别行政区",
  "自治区",
  "自治州",
  "自治县",
  "地区",
  "新区",
  "省",
  "市",
  "县",
  "区",
  "州",
  "旗",
  "盟",
];

let cache: Map<string, Coord> | null = null;
let cacheApp: App | null = null;

/** 纯函数：把原始 JSON 展开成带别名的查找表（北京市 → 北京） */
export function buildGazetteerMap(obj: Record<string, Coord>): Map<string, Coord> {
  const map = new Map<string, Coord>();
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v) && v.length === 2) map.set(k, v);
  }
  for (const [k, v] of Array.from(map.entries())) {
    for (const s of SUFFIXES) {
      if (k.length > s.length + 1 && k.endsWith(s)) {
        const alias = k.slice(0, -s.length);
        if (!map.has(alias)) map.set(alias, v);
      }
    }
  }
  return map;
}

/**
 * 离线地名库（源自 Wikidata，约 3.6 万条中国地名与景点）。
 * 数据放在插件目录下按需加载，不进主包。
 */
export async function loadGazetteer(app: App): Promise<Map<string, Coord>> {
  if (cache && cacheApp === app) return cache;

  const path = `${app.vault.configDir}/plugins/fangyu/data/gazetteer.json`;
  const raw = await app.vault.adapter.read(path);
  const obj = JSON.parse(raw) as Record<string, Coord>;
  const map = buildGazetteerMap(obj);
  cache = map;
  cacheApp = app;
  return map;
}

/** 同步取已加载的地名库（编辑器菜单是同步的，来不及 await） */
export function getGazetteerSync(): Map<string, Coord> | null {
  return cache;
}

export function clearGazetteerCache() {
  cache = null;
  cacheApp = null;
}

export function gazetteerSize(): number {
  return cache ? cache.size : 0;
}
