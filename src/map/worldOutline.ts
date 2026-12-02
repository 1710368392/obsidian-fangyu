/** 世界边界（陆地 + 国界），用于「洲 / 国」两个详细度层级。
 *
 *  数据由 tools/build-world.mjs 从 Natural Earth 1:110m 生成，约 300KB，
 *  只含外轮廓，不含属性。坐标同样按 WGS-84 转 GCJ-02 后落到 z=0 世界平面，
 *  和国内边界那套保持一致。
 */

import { App } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { latToWorldY, lngToWorldX } from "../geo/mercator";
import { lngSpanOfRings } from "../geo/wrap";
import { decimateRing } from "./lod";
import { hasCoastStroke } from "./coastStroke";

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
  strokePath: Path2D;
  /** GCJ-02 度坐标环（球模式用） */
  rings: number[][];
  strokeRings: number[][];
  /** 每个环的包围盒（与 rings 同序）：俄罗斯一国 1.2 万点，人只看到远东时
   *  其余环的 trace 全是白烧——靠它把视口外的环整条跳过 */
  ringBoxes: number[][];
  strokeRingBoxes: number[][];
}

export interface WorldOutline {
  land: Path2D;
  /** 陆地环的度坐标（球模式用） */
  landRings: number[][];
  /** 每个陆地环的包围盒（与 landRings 同序）：10m 底图 5000+ 环，
   *  逐帧全 trace 要 90ms 量级——靠它把视口外的环整条跳过 */
  landBoxes: number[][];
  /** 陆地「屏幕档」：RDP 0.035° 再简化的一版（与 landRings 同环数同序）。
   *  逐帧 trace 用它（视口内点数少 40–60%），全量留给图版导出与聚焦取景。
   *  旧格式数据没有这一档时为空数组，调用方回退到 landRings。 */
  landLodRings: number[][];
  landLodBoxes: number[][];
  landStrokeRings: number[][];
  landStrokeBoxes: number[][];
  landLodStrokeRings: number[][];
  landLodStrokeBoxes: number[][];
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
  /** 10m 底图带：屏幕档环与包围盒（与 land 同序） */
  landLod?: number[][];
  landLodBoxes?: number[][];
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

function buildRings(rings: number[][], path: Path2D | null, out?: number[][], convert = true) {
  for (const ring of rings || []) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
    const conv: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const [lng, lat] = convert ? wgs84ToGcj02(ring[i], ring[i + 1]) : [ring[i], ring[i + 1]];
      conv.push(lng, lat);
      if (path) {
        const x = lngToWorldX(lng, 0);
        // 平面 Mercator 在 ±90° 是 ±Infinity（南极环有真正的 -90 顶点），
        // 钳到 89.9° 让路径落在画布外一点点而不是无穷远
        const y = latToWorldY(Math.max(-89.9, Math.min(89.9, lat)), 0);
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
    }
    if (path) path.closePath();
    if (out) out.push(conv);
  }
}

/** 环（扁平 [lng,lat,...]）的包围盒 */
function ringBox(ring: number[]): [number, number, number, number] {
  let minX = 999,
    minY = 999,
    maxX = -999,
    maxY = -999;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    if (ring[i] < minX) minX = ring[i];
    if (ring[i] > maxX) maxX = ring[i];
    if (ring[i + 1] < minY) minY = ring[i + 1];
    if (ring[i + 1] > maxY) maxY = ring[i + 1];
  }
  return [minX, minY, maxX, maxY];
}

function strokePathOf(rings: number[][]): Path2D {
  const path = new Path2D();
  for (const ring of rings) {
    if (!hasCoastStroke(ring)) continue;
    for (let i = 0; i < ring.length; i += 2) {
      const x = lngToWorldX(ring[i], 0);
      const y = latToWorldY(Math.max(-89.9, Math.min(89.9, ring[i + 1])), 0);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
  }
  return path;
}

function strokeRingBoxes(rings: number[][]): number[][] {
  return rings.filter(hasCoastStroke).map(ringBox);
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
  strokePath: Path2D;
  /** 合并后的度坐标环（球模式用） */
  rings: number[][];
  strokeRings: number[][];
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
  midStrokeRings: number[][];
  /** 抽稀版的 Path2D（平面模式直接 stroke，不用逐帧建路径） */
  midPath: Path2D;
  midStrokePath: Path2D;
  /** 抽稀后的总点数：世界层 LOD 的预算用（最宽的国家先上，点数吃满就停） */
  midPts: number;
  /** 全量环的包围盒（与 rings 同序）：球面描边按视口逐环裁剪用 */
  ringBoxes: number[][];
  strokeRingBoxes: number[][];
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
  strokeRings: number[][];
}

export interface WorldAdmin1 {
  byCountry: Map<string, WorldAdmin1Country>;
  /** 全部国家（按名排序） */
  countries: WorldAdmin1Country[];
  /** 单个一级区的 Path2D 缓存（聚焦到某个区时才建） */
  areaPaths: Map<string, Path2D>;
  strokeAreaPaths: Map<string, Path2D>;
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
        // 南极排除：NE admin1 的南极是「整块大陆一个单元」，环里有跨 347° 经度的
        // 闭合边（扇形沿 -84° 纬线收口），球面上一画就是横穿地图的直线弦
        // （2026-10-24 用户截图）。它不承载任何有用信息——「南极洲」的名字由
        // 国家层出——和上面剔中国是同一个道理。
        if (c.n === "Antarctica") continue;
        const path2d = new Path2D();
        const rings: number[][] = [];
        const strokeRings: number[][] = [];
        const areas: WorldAdmin1Area[] = [];
        let minX = 999, maxX = -999, minY = 999, maxY = -999;

        for (const a of c.a || []) {
          const areaRings: number[][] = [];
          buildRings(a.rings || [], path2d, areaRings);
          if (!areaRings.length) continue;
          const areaStrokeRings = areaRings.filter(hasCoastStroke);
          for (const r of areaRings) rings.push(r);
          strokeRings.push(...areaStrokeRings);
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
            strokeRings: areaStrokeRings,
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
          midRings,
          false
        );
        const midStrokeRings = midRings.filter(hasCoastStroke);
        const midStrokePath = strokePathOf(midStrokeRings);
        byCountry.set(c.n, {
          name: c.n,
          path: path2d,
          strokePath: strokePathOf(strokeRings),
          rings,
          strokeRings,
          box: [minX, minY, maxX, maxY],
          centerLng: span.centerLng,
          halfSpanLng: span.halfSpanLng,
          latMin: span.latMin,
          latMax: span.latMax,
          areas,
          midRings,
          midStrokeRings,
          midPath,
          midStrokePath,
          midPts: midRings.reduce((n, r) => n + r.length / 2, 0),
          ringBoxes: rings.map(ringBox),
          strokeRingBoxes: strokeRingBoxes(rings),
        });
      }

      const countries = [...byCountry.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
      a1Cache = { byCountry, countries, areaPaths: new Map(), strokeAreaPaths: new Map() };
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
): { area: WorldAdmin1Area; path: Path2D; strokePath: Path2D } | null {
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
  let strokePath = admin1.strokeAreaPaths.get(area.key);
  if (!strokePath) {
    strokePath = strokePathOf(area.strokeRings);
    admin1.strokeAreaPaths.set(area.key, strokePath);
  }
  return { area, path: p, strokePath };
}

/** 加载失败的报错只打一次：syncWorldPrecision 每帧都会调 loadWorldOutline，
 *  文件缺失时无冷却的 console.error 会把 DevTools 和控制台缓冲刷爆 */
let loadFailWarned = new Set<number>();

export async function loadWorldOutline(app: App, precision = 110): Promise<WorldOutline | null> {
  const hit = caches.get(precision);
  if (hit) return hit;
  const pending = loadingBy.get(precision);
  if (pending) return pending;

  const job = (async () => {
    try {
      // 精度只有 110 / 10 两档。**别写 `>= 10`**：110 也满足，低缩放会误读
      // 10m 文件，缓存键 110 里装的是 10m 数据 —— syncWorldPrecision 每帧都
      // 以为「还是 10m」，反复降档、反复删 10m 缓存，永远退不回 110m（G1 实测）。
      const file = precision === 10 ? "world-outline-10m.json" : "world-outline.json";
      const path = `${app.vault.configDir}/plugins/fangyu/data/${file}`;
      const data = JSON.parse(await app.vault.adapter.read(path)) as RawFile;

      const land = new Path2D();
      const landRings: number[][] = [];
      // 环与包围盒成对过滤（buildRings 丢 <3 点的退化环，boxes 不跟着丢会错位）
      const landInput: number[][] = [];
      const landInputBoxes: number[][] = [];
      const landSrc = data.land || [];
      const landBoxesSrc = Array.isArray(data.landBoxes) ? data.landBoxes : [];
      for (let i = 0; i < landSrc.length; i++) {
        const ring = landSrc[i];
        if (!Array.isArray(ring) || ring.length < 6) continue;
        landInput.push(ring);
        landInputBoxes.push(landBoxesSrc[i] ?? ringBox(ring));
      }
      buildRings(landInput, land, landRings);
      const landBoxesOut = landInputBoxes;
      const landStrokeRings = landRings.filter(hasCoastStroke);
      const landStrokeBoxes = landRings.flatMap((ring, i) => hasCoastStroke(ring) ? [landBoxesOut[i]] : []);

      const countries: WorldCountry[] = [];
      for (const c of data.countries || []) {
        const p = new Path2D();
        const rings: number[][] = [];
        buildRings(c.rings, p, rings);
        const strokeRings = rings.filter(hasCoastStroke);
        const span = lngSpanOfRings(rings);
        countries.push({
          name: c.n,
          box: (c.b as [number, number, number, number]) ?? [-180, -90, 180, 90],
          centerLng: span.centerLng,
          halfSpanLng: span.halfSpanLng,
          latMin: span.latMin,
          latMax: span.latMax,
          path: p,
          strokePath: strokePathOf(strokeRings),
          rings,
          strokeRings,
          ringBoxes: rings.map(ringBox),
          strokeRingBoxes: strokeRingBoxes(rings),
        });
      }
      const byName = new Map<string, WorldCountry>();
      for (const c of countries) byName.set(c.name, c);
      // 屏幕档：与 land 同环数同序；旧格式没有就退回全量（调用方按长度判断）。
      // 环和包围盒必须成对过滤——buildRings 会丢 <3 点的退化环，只 push 环不
      // push 盒会让两边错位，length 永远不相等，LOD 档被静默关闭
      // （2026-10-24 实测：landLod 4425 vs boxes 5311，屏幕档全程失效）
      const landLodRings: number[][] = [];
      const landLodBoxes: number[][] = [];
      if (data.landLod && data.landLodBoxes && data.landLod.length === data.landLodBoxes.length) {
        const lodRings: number[][] = [];
        for (let i = 0; i < data.landLod.length; i++) {
          const ring = data.landLod[i];
          if (!Array.isArray(ring) || ring.length < 6) continue;
          lodRings.push(ring);
          landLodBoxes.push(data.landLodBoxes[i]);
        }
        buildRings(lodRings, null, landLodRings);
      }
      const landLodStrokeRings = landLodRings.filter(hasCoastStroke);
      const landLodStrokeBoxes = landLodRings.flatMap((ring, i) => hasCoastStroke(ring) ? [landLodBoxes[i]] : []);
      const built: WorldOutline = {
        land,
        landRings,
        landBoxes: landBoxesOut,
        landLodRings,
        landLodBoxes,
        landStrokeRings,
        landStrokeBoxes,
        landLodStrokeRings,
        landLodStrokeBoxes,
        precision: data.precision ?? precision,
        countries,
        byName,
      };
      caches.set(precision, built);
      return built;
    } catch (e) {
      if (!loadFailWarned.has(precision)) {
        loadFailWarned.add(precision);
        console.error("[fangyu] 世界边界加载失败", precision, e);
      }
      return null;
    } finally {
      loadingBy.delete(precision);
    }
  })();

  loadingBy.set(precision, job);
  return job;
}
