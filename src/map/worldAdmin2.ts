/** 外国二级行政区（admin-2）：按国一份、随插件包分发、用到才读盘。
 *
 *  为什么不做「按需下载」：2026-10-24 在 Obsidian 运行时实测（requestUrl 探针），
 *  geoBoundaries / GADM / 连 jsDelivr 全部 `ERR_CONNECTION_CLOSED`，只有阿里云
 *  DataV 可达——而 DataV 只有中国行政区划。所以外国二级区改为离线转换：
 *  `tools/build-admin2.py` 把 GADM 的 gadm41_XXX_N.json.zip（或 geoBoundaries
 *  的 GeoJSON）压成 `data/world-admin2/<ISO>.json`，插件只读盘、不联网。
 *
 *  层级提示：GADM 的 N 与我们的「一级区」不总对齐——法国 N=2 恰好等于已有的
 *  department（NE 的 admin-1），要更细得用 N=3。建库时用 --level 记录来源层级。
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";

export interface Admin2Unit {
  name: string;
  parent: string;
  box: [number, number, number, number];
  /** GCJ-02 度坐标环（与 world-admin1 同坐标系：球面逐顶点投影） */
  rings: number[][];
  /** 单元自己的平面路径：大包按视口粗筛后只 stroke 看得见的单元 */
  path: Path2D;
}

export interface WorldAdmin2 {
  iso: string;
  country: string;
  /** 数据来源层级（GADM 的 level 号，仅诊断用） */
  level: number;
  /** 合并路径（诊断/兜底；平面主路径按单元走） */
  path: Path2D;
  /** 合并环（球面模式逐顶点 trace） */
  rings: number[][];
  units: Admin2Unit[];
}

export const FOREIGN_ADMIN2_MIN_COUNTRY_PX = 150;
export const FOREIGN_ADMIN2_MAX_COUNTRIES = 2;
export const FOREIGN_ADMIN2_MAX_UNITS = 4500;

export function foreignAdmin2VisibleAt(level: number, unitCount: number, zoom: number): boolean {
  return unitCount <= FOREIGN_ADMIN2_MAX_UNITS && !(level === 3 && zoom < 7.6);
}

const DIR = "data/world-admin2";
let index: Record<string, string> | null = null;
const cache = new Map<string, WorldAdmin2>();
const MAX_CACHED_COUNTRIES = 6;

function pluginDir(app: App): string {
  return `${app.vault.configDir}/plugins/fangyu/${DIR}`;
}

/** 索引文件允许两种形状：`{"France":"FRA"}`（构建脚本默认）或 `[{"France":"FRA"}]`（历史打包/工具误包）。
 *  读端统一拍平成「国名 → ISO」。不要只靠改文件：别的索引也可能被包成数组。 */
export function normalizeAdmin2Index(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (key: unknown, value: unknown) => {
    if (typeof key === "string" && key && typeof value === "string" && value) out[key] = value;
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (Array.isArray(item)) {
        if (item.length >= 2) put(item[0], item[1]);
      } else if (item && typeof item === "object") {
        for (const [key, value] of Object.entries(item)) put(key, value);
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) put(key, value);
  }
  return out;
}

async function readIndex(app: App): Promise<Record<string, string>> {
  if (index) return index;
  try {
    index = normalizeAdmin2Index(JSON.parse(await app.vault.adapter.read(`${pluginDir(app)}/index.json`)));
  } catch {
    index = {};
  }
  return index;
}

/** 按国名（NE 的英文名，如 France）读二级区；没有数据返回 null */
export async function loadWorldAdmin2(app: App, country: string): Promise<WorldAdmin2 | null> {
  const idx = await readIndex(app);
  const iso = idx[country];
  if (!iso) return null;
  const hit = cache.get(iso);
  if (hit) return hit;
  try {
    const doc = JSON.parse(await app.vault.adapter.read(`${pluginDir(app)}/${iso}.json`)) as {
      iso: string;
      country: string;
      level: number;
      // 既有包用 rings；新工具可能写紧凑的 r，两种都收
      units?: Array<{
        n: string;
        p: string;
        b: [number, number, number, number];
        rings?: number[][];
        r?: number[][];
      }>;
    };
    const path = new Path2D();
    const rings: number[][] = [];
    const units: Admin2Unit[] = [];
    for (const u of doc.units || []) {
      const conv: number[][] = [];
      const unitPath = new Path2D();
      for (const ring of u.rings ?? u.r ?? []) {
        const out: number[] = [];
        for (let i = 0; i + 1 < ring.length; i += 2) {
          const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
          out.push(lng, lat);
          const x = lngToWorldX(lng, 0);
          const y = latToWorldY(lat, 0);
          if (i === 0) {
            path.moveTo(x, y);
            unitPath.moveTo(x, y);
          } else {
            path.lineTo(x, y);
            unitPath.lineTo(x, y);
          }
        }
        if (out.length < 8) continue;
        path.closePath();
        unitPath.closePath();
        conv.push(out);
        rings.push(out);
      }
      units.push({ name: u.n, parent: u.p, box: u.b, rings: conv, path: unitPath });
    }
    const w: WorldAdmin2 = { iso: doc.iso, country: doc.country, level: doc.level, path, rings, units };
    cache.delete(iso);
    cache.set(iso, w);
    while (cache.size > MAX_CACHED_COUNTRIES) {
      const oldest = cache.keys().next().value as string | undefined;
      if (!oldest) break;
      cache.delete(oldest);
    }
    return w;
  } catch (e) {
    console.error("[fangyu] 读取外国二级区失败", country, e);
    return null;
  }
}
