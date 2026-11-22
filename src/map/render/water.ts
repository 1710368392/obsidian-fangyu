/** 离线水系：Natural Earth 河流 / 湖泊，公有领域。
 *
 *  只做底图，不参与历史政区与笔记索引；数据在 data/water/water.json。
 *  河流是矢量折线、湖泊是矢量面，任何缩放都按屏幕重画，不放大位图，所以不会糊。
 */
import { latToWorldY, lngToWorldX, TILE } from "../../geo/mercator";
import { globeProject, traceGlobeRing, type GlobeCam } from "../globe";
import { waterRankLimit } from "../lod";

export interface WaterRiver {
  n: string;
  /** Natural Earth scalerank：0 最大，10 最小 */
  r: number;
  /** 建议显示的最小 zoom */
  z: number;
  /** [west, south, east, north] */
  b: [number, number, number, number];
  /** 扁平 [lng, lat, ...] */
  p: number[];
}

export interface WaterLake {
  n: string;
  r: number;
  z: number;
  b: [number, number, number, number];
  /** 外环，闭合，扁平 [lng, lat, ...] */
  p: number[];
}

export interface WaterData {
  format: "fangyu-water/1";
  source?: string;
  rivers: WaterRiver[];
  lakes: WaterLake[];
}

export interface WaterFlatView {
  w: number;
  h: number;
  zoom: number;
  center: { lng: number; lat: number };
}

/** 纸墨精修（G2）：水色从偏蓝收到灰青，支流按 scalerank 压淡——
 *  主河仍是深色，rank≥6 退成纸上的淡痕，欧洲 z5.8 不再铺出一层蓝网。 */
const WATER_INK = "#7f969b";
const WATER_FILL = "rgba(150,178,182,0.42)";
const WATER_HALO = "rgba(252,250,244,0.72)";

/** 河流按 scalerank 分档的墨色浓度 */
function riverAlpha(rank: number): number {
  if (rank <= 1) return 1;
  if (rank <= 3) return 0.90;
  if (rank <= 5) return 0.80;
  if (rank <= 7) return 0.68;
  return 0.56;
}

export function isWaterData(doc: unknown): doc is WaterData {
  if (!doc || typeof doc !== "object") return false;
  const d = doc as Partial<WaterData>;
  if (d.format !== "fangyu-water/1" || !Array.isArray(d.rivers) || !Array.isArray(d.lakes)) return false;
  const okFeature = (f: WaterRiver | WaterLake) =>
    !!f &&
    typeof f.n === "string" &&
    Number.isFinite(f.r) &&
    Number.isFinite(f.z) &&
    Array.isArray(f.b) &&
    f.b.length === 4 &&
    Array.isArray(f.p) &&
    f.p.length >= 4 &&
    f.p.length % 2 === 0 &&
    f.p.every((n) => Number.isFinite(n));
  return d.rivers.every(okFeature) && d.lakes.every(okFeature);
}

/** 当前缩放允许的最大 scalerank 由统一层级表给（见 lod.ts · G1）。 */
function showAt(f: { r: number; z: number }, zoom: number): boolean {
  // 稍微提前放出下一档细节：中国视角就能看到主要支流，而不是等到很近才出现。
  return f.z <= zoom + 0.9 && f.r <= waterRankLimit(zoom);
}

function riverWidth(rank: number, zoom: number, unit: number): number {
  const base = rank <= 1 ? 1.75 : rank <= 3 ? 1.35 : rank <= 5 ? 1.05 : 0.8;
  return Math.max(0.6, base * (zoom < 3 ? 0.85 : 1)) * unit;
}

function lakeWidth(rank: number, unit: number): number {
  return (rank <= 2 ? 0.95 : 0.7) * unit;
}

function boxHit(b: [number, number, number, number], w: number, s: number, e: number, n: number): boolean {
  return b[0] <= e && b[2] >= w && b[1] <= n && b[3] >= s;
}

export function drawWaterFlat(
  ctx: CanvasRenderingContext2D,
  data: WaterData,
  view: WaterFlatView,
  unit: number
): void {
  const now = Math.pow(2, view.zoom);
  const worldW = TILE * now;
  const cx = lngToWorldX(view.center.lng, 0) * now;
  const cy = latToWorldY(view.center.lat, 0) * now;
  const halfLng = (view.w * 180) / worldW;
  const halfLat = (view.h * 180) / worldW;
  const west = view.center.lng - halfLng;
  const east = view.center.lng + halfLng;
  const south = view.center.lat - halfLat;
  const north = view.center.lat + halfLat;
  const copies = Math.max(1, Math.ceil(view.w / worldW / 2) + 1);
  const x = (lng: number) => lngToWorldX(lng, 0) * now - cx + view.w / 2;
  const y = (lat: number) => latToWorldY(lat, 0) * now - cy + view.h / 2;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // 湖泊先铺面：小湖在前、大湖在后，避免大湖盖住小湖的边线
  for (const lake of data.lakes) {
    if (!showAt(lake, view.zoom)) continue;
    for (let c = -copies; c <= copies; c++) {
      const shift = c * 360;
      if (!boxHit(lake.b, west - shift, south, east - shift, north)) continue;
      ctx.beginPath();
      for (let i = 0; i + 1 < lake.p.length; i += 2) {
        const px = x(lake.p[i] + shift);
        const py = y(lake.p[i + 1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = WATER_FILL;
      ctx.fill("evenodd");
      ctx.strokeStyle = WATER_INK;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = lakeWidth(lake.r, unit);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  // 河流：先画纸色衬底，再画蓝线；线条始终按屏幕重画，放大不糊
  for (const river of data.rivers) {
    if (!showAt(river, view.zoom)) continue;
    for (let c = -copies; c <= copies; c++) {
      const shift = c * 360;
      if (!boxHit(river.b, west - shift, south, east - shift, north)) continue;
      const width = riverWidth(river.r, view.zoom, unit);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i + 1 < river.p.length; i += 2) {
        const px = x(river.p[i] + shift);
        const py = y(river.p[i + 1]);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else ctx.lineTo(px, py);
      }
      if (!started) continue;
      ctx.globalAlpha = riverAlpha(river.r);
      ctx.strokeStyle = WATER_HALO;
      ctx.lineWidth = width + 1.1 * unit;
      ctx.stroke();
      ctx.strokeStyle = WATER_INK;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

/** 球面：按可视半球与缩放裁掉大部分河流，再逐点正交投影。 */
export function drawWaterGlobe(
  ctx: CanvasRenderingContext2D,
  data: WaterData,
  cam: GlobeCam,
  unit: number
): void {
  const radiusDeg = Math.min(100, Math.max(12, 150 / Math.pow(2, Math.max(0, cam.zoom - 2))));
  const centerLng = cam.lng;
  const centerLat = cam.lat;
  const near = (b: [number, number, number, number]) => {
    const lng = (b[0] + b[2]) / 2;
    const lat = (b[1] + b[3]) / 2;
    let dl = Math.abs(lng - centerLng);
    if (dl > 180) dl = 360 - dl;
    return dl <= radiusDeg * 1.4 && Math.abs(lat - centerLat) <= radiusDeg * 1.4;
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const lake of data.lakes) {
    if (!showAt(lake, cam.zoom) || !near(lake.b)) continue;
    ctx.beginPath();
    traceGlobeRing(ctx, lake.p, cam);
    ctx.fillStyle = WATER_FILL;
    ctx.fill("evenodd");
    ctx.strokeStyle = WATER_INK;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = lakeWidth(lake.r, unit);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  for (const river of data.rivers) {
    if (!showAt(river, cam.zoom) || !near(river.b)) continue;
    const width = riverWidth(river.r, cam.zoom, unit);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i + 1 < river.p.length; i += 2) {
      const p = globeProject(river.p[i], river.p[i + 1], cam);
      if (!p.visible) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else ctx.lineTo(p.x, p.y);
    }
    if (!started) continue;
    ctx.globalAlpha = riverAlpha(river.r);
    ctx.strokeStyle = WATER_HALO;
    ctx.lineWidth = width + 1.1 * unit;
    ctx.stroke();
    ctx.strokeStyle = WATER_INK;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
