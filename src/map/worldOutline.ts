/** 世界边界（陆地 + 国界），用于「洲 / 国」两个详细度层级。
 *
 *  数据由 tools/build-world.mjs 从 Natural Earth 1:110m 生成，约 230KB，
 *  只含外轮廓，不含属性。坐标同样按 WGS-84 转 GCJ-02 后落到 z=0 世界平面，
 *  和国内边界那套保持一致。
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";
import { lngSpanOfRings } from "../geo/wrap";
import { decimateRing } from "./lod";

export interface WorldCountry {
  name: string;
  /** [minLng, minLat, maxLng, maxLat] —— 绘制时按视口裁剪。
   *  跨 ±180° 的国家这个盒子是 [-180, 180]，判「跨度」别用它，用 centerLng/halfSpanLng */
  box: [number, number, number, number];
  /** 圆周中心经度（跨 ±180° 的国家也正确）——取自主集群，海外属地不参与 */
  centerLng: number;
  /** 经度半宽（度）：中心到主集群最远顶点的角距 */
  halfSpanLng: number;
  /** 主集群的纬度范围（聚焦取景的纵向边界；海外属地的纬度不算） */
  latMin: number;
  latMax: number;
  path: Path2D;
  /** GCJ-02 度坐标环（球模式用） */
  rings: number[][];
}

export interface WorldOutline {
  land: Path2D;
  /** 陆地环的度坐标（球模式用） */
  landRings: number[][];
  /** 每个陆地环的包围盒（与 landRings 同序）：10m 底图 5000+ 环，
   *  逐帧全 trace 要 90ms 量级——靠它把视口外的环整条跳过 */
  landBoxes: number[][];
  /** 底图精度等级（110 / 10）：10m 时不再需要「110m 换 10m」的 LOD 补丁 */
  precision: number;
  countries: WorldCountry[];
  /** 名字 → 国家（聚焦系统用） */
  byName: Map<string, WorldCountry>;
}

interface RawFile {
  land: number[][];
  countries: Array<{ n: string; b: number[]; rings: number[][] }>;
  /** 10m 底图带：每环包围盒（与 land 同序） */
  landBoxes?: number[][];
  precision?: number;
}

/** 导出完把高清底图从缓存里扔掉：10m 是 19 万点（JS 数组约 20–30MB），
 *  常驻会让 GC 频繁抖动（实测帧时从 15ms 抖到 50–100ms） */
export function dropWorldOutline(precision: number) {
  caches.delete(precision);
}

/** 按精度分槽缓存：110m 给屏幕（逐帧 trace 吃得消），10m 给图版导出（一次性静态） */
const caches = new Map<number, WorldOutline>();
const loadingBy = new Map<number, Promise<WorldOutline | null>>();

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

/** 外国一级行政区：一个国家一条合并路径
 *
 *  为什么不逐个要素存：全球 4000+ 个一级区，逐个 stroke 会把渲染拖垮。
 *  按国家合并后是 200 次 stroke，且视口裁剪也只需按国家判断一次。
 */
export interface WorldAdmin1Country {
  /** 国家英文名（与 world-outline.json 的 `n` 对齐） */
  name: string;
  /** 全部一级区的边界合并路径（平面模式用） */
  path: Path2D;
  /** 合并后的度坐标环（球模式用） */
  rings: number[][];
  /** [minLng, minLat, maxLng, maxLat] —— 视口裁剪用。
   *  跨 ±180° 的国家（俄罗斯/美国/新西兰/斐济）这个盒子是 [-180, 180]，
   *  取最短差值会算成 0° 跨度 —— 判宽与取景一律改用 centerLng/halfSpanLng */
  box: [number, number, number, number];
  /** 圆周中心经度（跨 ±180° 的国家也正确）——取自主集群，海外属地不参与 */
  centerLng: number;
  /** 经度半宽（度）：中心到主集群最远顶点的角距 */
  halfSpanLng: number;
  /** 主集群的纬度范围（聚焦取景的纵向边界；海外属地的纬度不算） */
  latMin: number;
  latMax: number;
  /** 该国的一级区清单（聚焦下拉用） */
  areas: WorldAdmin1Area[];
  /** 10m 环的抽稀版（0.02° ≈ 2.2km）：世界层 LOD 用，点数约为全量的 1/3 */
  midRings: number[][];
  /** 抽稀版的 Path2D（平面模式直接 stroke，不用逐帧建路径） */
  midPath: Path2D;
  /** 抽稀后的总点数：世界层 LOD 的预算用（最宽的国家先上，点数吃满就停） */
  midPts: number;
}

export interface WorldAdmin1Area {
  /** 唯一键（adm1_code，如 US-WA） */
  key: string;
  /** 英文名 */
  name: string;
  /** 中文名 */
  zh: string;
  /** 类型原文（State / Province / Governorate…） */
  type: string;
  box: [number, number, number, number];
  /** 注记锚点：点数最多的环的形心（F5 中文注记用；与 rings 同坐标系） */
  anchor: { lng: number; lat: number };
  /** 面积代理（包围盒，度²）：标注优先级，大的先占位 */
  weight: number;
  rings: number[][];
}

export interface WorldAdmin1 {
  byCountry: Map<string, WorldAdmin1Country>;
  /** 全部国家（按名排序） */
  countries: WorldAdmin1Country[];
  /** 单个一级区的 Path2D 缓存（聚焦到某个区时才建） */
  areaPaths: Map<string, Path2D>;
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
        countries: Array<{
          n: string;
          a: Array<{ n: string; z: string; t: string; b: number[]; rings: number[][] }>;
        }>;
      };

      const byCountry = new Map<string, WorldAdmin1Country>();
      for (const c of data.countries || []) {
        const path2d = new Path2D();
        const rings: number[][] = [];
        const areas: WorldAdmin1Area[] = [];
        let minX = 999, maxX = -999, minY = 999, maxY = -999;

        for (const a of c.a || []) {
          const areaRings: number[][] = [];
          buildRings(a.rings || [], path2d, areaRings);
          if (!areaRings.length) continue;
          for (const r of areaRings) rings.push(r);
          const box = (a.b as [number, number, number, number]) ?? [-180, -90, 180, 90];
          minX = Math.min(minX, box[0]);
          maxY = Math.max(maxY, box[3]);
          maxX = Math.max(maxX, box[2]);
          minY = Math.min(minY, box[1]);
          // 注记锚点：点数最多的环的形心（和中国省名同一套思路——取大环主体，
          // 小湾小岬不会把锚点拉偏）；万一环为空退回盒子中心
          const big = areaRings.reduce((x, y) => (y.length > x.length ? y : x), areaRings[0]);
          let ax = 0;
          let ay = 0;
          let an = 0;
          for (let i = 0; i + 1 < big.length; i += 2) {
            ax += big[i];
            ay += big[i + 1];
            an++;
          }
          const anchor = an
            ? { lng: ax / an, lat: ay / an }
            : { lng: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 };
          areas.push({
            key: `${c.n}/${a.n}`,
            name: a.n,
            zh: a.z || a.n,
            type: a.t || "",
            box,
            anchor,
            weight: Math.max(1e-6, (box[2] - box[0]) * (box[3] - box[1])),
            rings: areaRings,
          });
        }
        if (!areas.length) continue;
        // 跨 ±180° 的国家不能用 [minX, maxX] 算跨度（会得 [-180,180] → 最短差 0°）；
        // 海外属地（法属圭亚那、阿拉斯加）不参与中心与半宽——见 wrap.ts 主集群
        const span = lngSpanOfRings(rings);
        // 10m 环抽稀一份给世界层 LOD 用（聚焦时用全量，世界层用抽稀）
        const midRings: number[][] = [];
        const midPath = new Path2D();
        buildRings(
          rings.map((r) => decimateRing(r)),
          midPath,
          midRings
        );
        byCountry.set(c.n, {
          name: c.n,
          path: path2d,
          rings,
          box: [minX, minY, maxX, maxY],
          centerLng: span.centerLng,
          halfSpanLng: span.halfSpanLng,
          latMin: span.latMin,
          latMax: span.latMax,
          areas,
          midRings,
          midPath,
          midPts: midRings.reduce((n, r) => n + r.length / 2, 0),
        });
      }

      const countries = [...byCountry.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
      a1Cache = { byCountry, countries, areaPaths: new Map() };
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

/** 取某个外国一级区（聚焦到它时用）：Path2D 按需构建并缓存 */
export function admin1AreaPath(
  admin1: WorldAdmin1,
  country: string,
  areaName: string
): { area: WorldAdmin1Area; path: Path2D } | null {
  const c = admin1.byCountry.get(country);
  if (!c) return null;
  const area = c.areas.find((a) => a.name === areaName);
  if (!area) return null;
  let p = admin1.areaPaths.get(area.key);
  if (!p) {
    p = new Path2D();
    for (const ring of area.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = lngToWorldX(ring[i], 0);
        const y = latToWorldY(ring[i + 1], 0);
        if (i === 0) p.moveTo(x, y);
        else p.lineTo(x, y);
      }
      p.closePath();
    }
    admin1.areaPaths.set(area.key, p);
  }
  return { area, path: p };
}

export async function loadWorldOutline(app: App, precision = 110): Promise<WorldOutline | null> {
  const hit = caches.get(precision);
  if (hit) return hit;
  const pending = loadingBy.get(precision);
  if (pending) return pending;

  const job = (async () => {
    try {
      const file = precision >= 10 ? "world-outline-10m.json" : "world-outline.json";
      const path = `${app.vault.configDir}/plugins/fangyu/data/${file}`;
      const data = JSON.parse(await app.vault.adapter.read(path)) as RawFile;

      const land = new Path2D();
      const landRings: number[][] = [];
      buildRings(data.land || [], land, landRings);

      const countries: WorldCountry[] = [];
      for (const c of data.countries || []) {
        const p = new Path2D();
        const rings: number[][] = [];
        buildRings(c.rings, p, rings);
        const span = lngSpanOfRings(rings);
        countries.push({
          name: c.n,
          box: (c.b as [number, number, number, number]) ?? [-180, -90, 180, 90],
          centerLng: span.centerLng,
          halfSpanLng: span.halfSpanLng,
          latMin: span.latMin,
          latMax: span.latMax,
          path: p,
          rings,
        });
      }
      const byName = new Map<string, WorldCountry>();
      for (const c of countries) byName.set(c.name, c);
      const built: WorldOutline = {
        land,
        landRings,
        landBoxes: Array.isArray(data.landBoxes) ? data.landBoxes : [],
        precision: data.precision ?? precision,
        countries,
        byName,
      };
      caches.set(precision, built);
      return built;
    } catch (e) {
      console.error("[fangyu] 世界边界加载失败", e);
      return null;
    } finally {
      loadingBy.delete(precision);
    }
  })();

  loadingBy.set(precision, job);
  return job;
}
