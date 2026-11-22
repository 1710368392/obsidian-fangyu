/** 历史政区渲染：政权填色 + 线义 + 政权名。
 *
 *  球面和平面共用同一份关键帧；只读、不碰地形与现有边界。
 *  P0 的线义只有实线/虚线/点线三档，够区分实控、藩属与部落。
 */
import { globeProject, traceGlobeRing, type GlobeCam } from "../map/globe";
import { latToWorldY, lngToWorldX } from "../geo/mercator";
import type { HistoryFeature, HistoryKeyframe, HistoryKind } from "./pack";

export interface HistoryFlatView {
  w: number;
  h: number;
  zoom: number;
  center: { lng: number; lat: number };
}

const KIND_ORDER: Record<HistoryKind, number> = { state: 0, vassal: 1, zhou: 2, tribe: 3 };

function dashOf(f: HistoryFeature, unit: number): number[] {
  if (f.line === "dashed") return [5 * unit, 4 * unit];
  if (f.line === "dotted") return [1.5 * unit, 3 * unit];
  return [];
}

function fillAlpha(kind: HistoryKind): number {
  return kind === "tribe" ? 0.18 : kind === "vassal" ? 0.3 : 0.42;
}

function lineAlpha(kind: HistoryKind): number {
  return kind === "tribe" ? 0.42 : kind === "vassal" ? 0.55 : 0.75;
}

function lineWidth(kind: HistoryKind, unit: number): number {
  return (kind === "tribe" || kind === "vassal" ? 0.9 : 1.15) * unit;
}

interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: LabelRect, b: LabelRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function labelFeatures(kf: HistoryKeyframe): HistoryFeature[] {
  return kf.features
    .filter((f) => !!f.label)
    .slice()
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

/** 政权名：先量再判碰撞，挤不下就跳；状态名优先于部落。 */
function drawLabels(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  unit: number,
  project: (lng: number, lat: number) => { x: number; y: number } | null
): void {
  const placed: LabelRect[] = [];
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const f of labelFeatures(kf)) {
    const [lng, lat] = f.label as [number, number];
    const p = project(lng, lat);
    if (!p) continue;
    const size = (f.kind === "tribe" ? 11 : 13) * unit;
    ctx.font = `${size}px system-ui, sans-serif`;
    const w = ctx.measureText(f.name).width;
    const h = size * 1.1;
    const rect = { x: p.x - w / 2 - 2 * unit, y: p.y - h / 2 - 1 * unit, w: w + 4 * unit, h: h + 2 * unit };
    if (placed.some((r) => overlaps(r, rect))) continue;
    placed.push(rect);
    ctx.strokeStyle = "rgba(250,250,243,0.92)";
    ctx.lineWidth = 3 * unit;
    ctx.strokeText(f.name, p.x, p.y);
    ctx.fillStyle = f.kind === "tribe" ? "#6b6152" : "#4a443a";
    ctx.fillText(f.name, p.x, p.y);
  }
  ctx.restore();
}

export function drawHistoryGlobe(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  cam: GlobeCam,
  unit: number
): void {
  for (const f of kf.features) {
    ctx.save();
    ctx.beginPath();
    for (const ring of f.rings) traceGlobeRing(ctx, ring, cam);
    ctx.globalAlpha = fillAlpha(f.kind);
    ctx.fillStyle = f.color;
    ctx.fill("evenodd");
    ctx.globalAlpha = lineAlpha(f.kind);
    ctx.strokeStyle = f.color;
    ctx.lineWidth = lineWidth(f.kind, unit);
    ctx.setLineDash(dashOf(f, unit));
    ctx.stroke();
    ctx.restore();
  }
  drawLabels(ctx, kf, unit, (lng, lat) => {
    const p = globeProject(lng, lat, cam);
    return p.visible ? { x: p.x, y: p.y } : null;
  });
}

export function drawHistoryFlat(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  view: HistoryFlatView,
  unit: number
): void {
  const now = Math.pow(2, view.zoom);
  const cx = lngToWorldX(view.center.lng, 0) * now;
  const cy = latToWorldY(view.center.lat, 0) * now;
  const x = (lng: number) => lngToWorldX(lng, 0) * now - cx + view.w / 2;
  const y = (lat: number) => latToWorldY(lat, 0) * now - cy + view.h / 2;

  for (const f of kf.features) {
    ctx.save();
    ctx.beginPath();
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (i === 0) ctx.moveTo(x(ring[i]), y(ring[i + 1]));
        else ctx.lineTo(x(ring[i]), y(ring[i + 1]));
      }
      ctx.closePath();
    }
    ctx.globalAlpha = fillAlpha(f.kind);
    ctx.fillStyle = f.color;
    ctx.fill("evenodd");
    ctx.globalAlpha = lineAlpha(f.kind);
    ctx.strokeStyle = f.color;
    ctx.lineWidth = lineWidth(f.kind, unit);
    ctx.setLineDash(dashOf(f, unit));
    ctx.stroke();
    ctx.restore();
  }
  drawLabels(ctx, kf, unit, (lng, lat) => ({ x: x(lng), y: y(lat) }));
}
