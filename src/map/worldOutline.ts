/** 世界边界（陆地 + 国界），用于「洲 / 国」两个详细度层级。
 *
 *  数据由 tools/build-world.mjs 从 Natural Earth 1:110m 生成，约 230KB，
 *  只含外轮廓，不含属性。坐标同样按 WGS-84 转 GCJ-02 后落到 z=0 世界平面，
 *  和国内边界那套保持一致。
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";

export interface WorldCountry {
  name: string;
  /** [minLng, minLat, maxLng, maxLat] —— 绘制时按视口裁剪 */
  box: [number, number, number, number];
  path: Path2D;
  /** GCJ-02 度坐标环（球模式用） */
  rings: number[][];
}

export interface WorldOutline {
  land: Path2D;
  /** 陆地环的度坐标（球模式用） */
  landRings: number[][];
  countries: WorldCountry[];
  /** 名字 → 国家（聚焦系统用） */
  byName: Map<string, WorldCountry>;
}

interface RawFile {
  land: number[][];
  countries: Array<{ n: string; b: number[]; rings: number[][] }>;
}

let cache: WorldOutline | null = null;
let loading: Promise<WorldOutline | null> | null = null;

function buildRings(rings: number[][], path: Path2D, out?: number[][]) {
  for (const ring of rings || []) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
    const conv: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = wgs84ToGcj02(ring[i], ring[i + 1]);
      conv.push(lng, lat);
      const x = lngToWorldX(lng, 0);
      const y = latToWorldY(lat, 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    if (out) out.push(conv);
  }
}

/** 外国一级行政区：key = "国家/名字" */
export interface WorldAdmin1 {
  byKey: Map<string, { name: string; country: string; box: [number, number, number, number]; path: Path2D; rings: number[][] }>;
}

let a1Cache: WorldAdmin1 | null = null;
let a1Loading: Promise<WorldAdmin1 | null> | null = null;

export async function loadWorldAdmin1(app: App): Promise<WorldAdmin1 | null> {
  if (a1Cache) return a1Cache;
  if (a1Loading) return a1Loading;
  a1Loading = (async () => {
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/world-admin1.json`;
      const data = JSON.parse(await app.vault.adapter.read(path)) as {
        admin1: Array<{ n: string; c: string; b: number[]; rings: number[][] }>;
      };
      const byKey = new Map<string, { name: string; country: string; box: [number, number, number, number]; path: Path2D; rings: number[][] }>();
      for (const a of data.admin1 || []) {
        const p = new Path2D();
        const rings: number[][] = [];
        buildRings(a.rings, p, rings);
        byKey.set(`${a.c}/${a.n}`, {
          name: a.n,
          country: a.c,
          box: (a.b as [number, number, number, number]) ?? [-180, -90, 180, 90],
          path: p,
          rings,
        });
      }
      a1Cache = { byKey };
      return a1Cache;
    } catch (e) {
      console.error("[fangyu] 世界一级行政区加载失败", e);
      return null;
    } finally {
      a1Loading = null;
    }
  })();
  return a1Loading;
}

export async function loadWorldOutline(app: App): Promise<WorldOutline | null> {
  if (cache) return cache;
  if (loading) return loading;

  loading = (async () => {
    try {
      const path = `${app.vault.configDir}/plugins/fangyu/data/world-outline.json`;
      const data = JSON.parse(await app.vault.adapter.read(path)) as RawFile;

      const land = new Path2D();
      const landRings: number[][] = [];
      buildRings(data.land || [], land, landRings);

      const countries: WorldCountry[] = [];
      for (const c of data.countries || []) {
        const p = new Path2D();
        const rings: number[][] = [];
        buildRings(c.rings, p, rings);
        countries.push({
          name: c.n,
          box: (c.b as [number, number, number, number]) ?? [-180, -90, 180, 90],
          path: p,
          rings,
        });
      }
      const byName = new Map<string, WorldCountry>();
      for (const c of countries) byName.set(c.name, c);
      cache = { land, landRings, countries, byName };
      return cache;
    } catch (e) {
      console.error("[fangyu] 世界边界加载失败", e);
      return null;
    } finally {
      loading = null;
    }
  })();

  return loading;
}
