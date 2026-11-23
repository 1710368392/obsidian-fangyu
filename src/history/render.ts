/** 历史政区渲染：政权填色 + 线义 + 蒙版 + 政权名 + 图例。
 *
 *  球面和平面共用同一份关键帧；只读、不碰地形与现有边界。
 *  线义四档：实线（实控）/ 虚线（藩属）/ 点线（部落）/ 点划线（名义归属）。
 */
import { globeProject, traceGlobeRing, type GlobeCam } from "../map/globe";
import { latToWorldY, lngToWorldX } from "../geo/mercator";
import type { HistoryFeature, HistoryKeyframe, HistoryKind, HistoryLegendEntry } from "./pack";
import type { HistoryMaskStroke } from "./mask";

export interface HistoryFlatView {
  w: number;
  h: number;
  zoom: number;
  center: { lng: number; lat: number };
}

const KIND_ORDER: Record<HistoryKind, number> = { state: 0, vassal: 1, zhou: 2, tribe: 3, region: 4 };
const DEG = Math.PI / 180;

function dashOf(f: HistoryFeature, unit: number): number[] {
  if (f.line === "dashed") return [5 * unit, 4 * unit];
  if (f.line === "dotted") return [1.5 * unit, 3 * unit];
  if (f.line === "dashdot") return [7 * unit, 3 * unit, 1.5 * unit, 3 * unit];
  return [];
}

function fillAlpha(kind: HistoryKind): number {
  return kind === "region" ? 0.06 : kind === "tribe" ? 0.18 : kind === "vassal" ? 0.3 : 0.42;
}

function lineAlpha(kind: HistoryKind): number {
  return kind === "region" ? 0.5 : kind === "tribe" ? 0.42 : kind === "vassal" ? 0.55 : 0.75;
}

function lineWidth(kind: HistoryKind, unit: number): number {
  return (kind === "region" ? 0.75 : kind === "tribe" || kind === "vassal" ? 0.9 : 1.15) * unit;
}

/** 先画政权面，再把州 / 道 / 路这类细线压在上面；同层内保持数据顺序。 */
function orderedFeatures(kf: HistoryKeyframe): HistoryFeature[] {
  return [
    ...kf.features.filter((f) => f.kind !== "region"),
    ...kf.features.filter((f) => f.kind === "region"),
  ];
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
    const size = (f.kind === "region" ? 10 : f.kind === "tribe" ? 11 : 13) * unit;
    ctx.font = `${size}px system-ui, sans-serif`;
    const w = ctx.measureText(f.name).width;
    const h = size * 1.1;
    const rect = { x: p.x - w / 2 - 2 * unit, y: p.y - h / 2 - 1 * unit, w: w + 4 * unit, h: h + 2 * unit };
    if (placed.some((r) => overlaps(r, rect))) continue;
    placed.push(rect);
    ctx.strokeStyle = "rgba(250,250,243,0.92)";
    ctx.lineWidth = 3 * unit;
    ctx.strokeText(f.name, p.x, p.y);
    ctx.fillStyle = f.kind === "region" ? "#6b6152" : f.kind === "tribe" ? "#6b6152" : "#4a443a";
    ctx.fillText(f.name, p.x, p.y);
  }
  ctx.restore();
}

/** 涂抹蒙版：沿点串描粗线；用 multiply 压在政权填色上，像一层半透明记号笔。 */
function drawMask(
  ctx: CanvasRenderingContext2D,
  strokes: HistoryMaskStroke[],
  unit: number,
  pxPerDeg: number,
  project: (lng: number, lat: number) => { x: number; y: number } | null
): void {
  if (!strokes.length) return;
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.32;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    const width = Math.max(1, s.width * pxPerDeg);
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = width * 2;
    let open = false;
    let first: { x: number; y: number } | null = null;
    let last: { x: number; y: number } | null = null;
    let count = 0;
    for (let i = 0; i + 1 < s.pts.length; i += 2) {
      const p = project(s.pts[i], s.pts[i + 1]);
      if (!p) {
        if (open && count === 1 && first) {
          ctx.beginPath();
          ctx.arc(first.x, first.y, width, 0, Math.PI * 2);
          ctx.fill();
        }
        open = false;
        first = null;
        last = null;
        count = 0;
        continue;
      }
      if (!open) {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        open = true;
        first = p;
        count = 1;
      } else if (last) {
        ctx.lineTo(p.x, p.y);
        count++;
      }
      last = p;
    }
    if (open) {
      if (count === 1 && first) {
        ctx.beginPath();
        ctx.arc(first.x, first.y, width, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.stroke();
      }
    }
  }
  ctx.restore();
  void unit;
}

export function drawHistoryGlobe(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  cam: GlobeCam,
  unit: number,
  mask: HistoryMaskStroke[] = []
): void {
  drawHistoryFillsGlobe(ctx, kf, cam);
  drawHistoryLinesGlobe(ctx, kf, cam, unit);
  drawHistoryAnnotationsGlobe(ctx, kf, cam, unit, mask);
}

/** 只画填色：水系要插在填色与界线之间，所以拆成独立 pass。 */
export function drawHistoryFillsGlobe(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  cam: GlobeCam
): void {
  for (const f of orderedFeatures(kf)) {
    ctx.save();
    ctx.beginPath();
    for (const ring of f.rings) traceGlobeRing(ctx, ring, cam);
    ctx.globalAlpha = fillAlpha(f.kind);
    ctx.fillStyle = f.color;
    ctx.fill("evenodd");
    ctx.restore();
  }
}

/** 只画界线：压在填色与水系之上。 */
export function drawHistoryLinesGlobe(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  cam: GlobeCam,
  unit: number
): void {
  for (const f of orderedFeatures(kf)) {
    ctx.save();
    ctx.beginPath();
    for (const ring of f.rings) traceGlobeRing(ctx, ring, cam);
    ctx.globalAlpha = lineAlpha(f.kind);
    ctx.strokeStyle = f.color;
    ctx.lineWidth = lineWidth(f.kind, unit);
    ctx.setLineDash(dashOf(f, unit));
    ctx.stroke();
    ctx.restore();
  }
}

/** 蒙版与政权名：压在水系与界线之上。 */
export function drawHistoryAnnotationsGlobe(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  cam: GlobeCam,
  unit: number,
  mask: HistoryMaskStroke[] = []
): void {
  // 半径（px）= 角度 × 球的像素半径；unit 跟画布宽度走
  const pxPerDeg = DEG * globeRadiusOf(cam) * unit;
  drawMask(ctx, mask, unit, pxPerDeg, (lng, lat) => {
    const p = globeProject(lng, lat, cam);
    return p.visible ? { x: p.x, y: p.y } : null;
  });
  drawLabels(ctx, kf, unit, (lng, lat) => {
    const p = globeProject(lng, lat, cam);
    return p.visible ? { x: p.x, y: p.y } : null;
  });
}

export function drawHistoryFlat(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  view: HistoryFlatView,
  unit: number,
  mask: HistoryMaskStroke[] = []
): void {
  drawHistoryFillsFlat(ctx, kf, view);
  drawHistoryLinesFlat(ctx, kf, view, unit);
  drawHistoryAnnotationsFlat(ctx, kf, view, unit, mask);
}

interface FlatProjector {
  x(lng: number): number;
  y(lat: number): number;
  pxPerDeg: number;
}

function flatProjector(view: HistoryFlatView): FlatProjector {
  const now = Math.pow(2, view.zoom);
  const cx = lngToWorldX(view.center.lng, 0) * now;
  const cy = latToWorldY(view.center.lat, 0) * now;
  return {
    x: (lng) => lngToWorldX(lng, 0) * now - cx + view.w / 2,
    y: (lat) => latToWorldY(lat, 0) * now - cy + view.h / 2,
    pxPerDeg: (256 / 360) * now,
  };
}

export function drawHistoryFillsFlat(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  view: HistoryFlatView
): void {
  const p = flatProjector(view);
  for (const f of orderedFeatures(kf)) {
    ctx.save();
    ctx.beginPath();
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (i === 0) ctx.moveTo(p.x(ring[i]), p.y(ring[i + 1]));
        else ctx.lineTo(p.x(ring[i]), p.y(ring[i + 1]));
      }
      ctx.closePath();
    }
    ctx.globalAlpha = fillAlpha(f.kind);
    ctx.fillStyle = f.color;
    ctx.fill("evenodd");
    ctx.restore();
  }
}

export function drawHistoryLinesFlat(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  view: HistoryFlatView,
  unit: number
): void {
  const p = flatProjector(view);
  for (const f of orderedFeatures(kf)) {
    ctx.save();
    ctx.beginPath();
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (i === 0) ctx.moveTo(p.x(ring[i]), p.y(ring[i + 1]));
        else ctx.lineTo(p.x(ring[i]), p.y(ring[i + 1]));
      }
      ctx.closePath();
    }
    ctx.globalAlpha = lineAlpha(f.kind);
    ctx.strokeStyle = f.color;
    ctx.lineWidth = lineWidth(f.kind, unit);
    ctx.setLineDash(dashOf(f, unit));
    ctx.stroke();
    ctx.restore();
  }
}

export function drawHistoryAnnotationsFlat(
  ctx: CanvasRenderingContext2D,
  kf: HistoryKeyframe,
  view: HistoryFlatView,
  unit: number,
  mask: HistoryMaskStroke[] = []
): void {
  const p = flatProjector(view);
  drawMask(ctx, mask, unit, p.pxPerDeg * unit, (lng, lat) => ({ x: p.x(lng), y: p.y(lat) }));
  drawLabels(ctx, kf, unit, (lng, lat) => ({ x: p.x(lng), y: p.y(lat) }));
}

/** globeRadius 在 globe.ts 里；这里避免再引一次名字，按同一公式算。 */
function globeRadiusOf(cam: GlobeCam): number {
  return (256 * Math.pow(2, cam.zoom)) / (2 * Math.PI);
}

/** 旧疆域残影：只描虚线，不填色；alpha 由调用方按时间衰减。 */
const GHOST_STROKE = "rgba(181,69,47,0.88)";

export function drawHistoryGhostGlobe(
  ctx: CanvasRenderingContext2D,
  features: HistoryFeature[],
  cam: GlobeCam,
  unit: number,
  alpha = 1
): void {
  if (!features.length || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = GHOST_STROKE;
  ctx.lineWidth = 1.25 * unit;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash([5 * unit, 4 * unit]);
  for (const f of features) {
    if (!f.rings.length) continue;
    ctx.beginPath();
    for (const ring of f.rings) traceGlobeRing(ctx, ring, cam);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawHistoryGhostFlat(
  ctx: CanvasRenderingContext2D,
  features: HistoryFeature[],
  view: HistoryFlatView,
  unit: number,
  alpha = 1
): void {
  if (!features.length || alpha <= 0) return;
  const p = flatProjector(view);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = GHOST_STROKE;
  ctx.lineWidth = 1.25 * unit;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash([5 * unit, 4 * unit]);
  for (const f of features) {
    if (!f.rings.length) continue;
    ctx.beginPath();
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (i === 0) ctx.moveTo(p.x(ring[i]), p.y(ring[i + 1]));
        else ctx.lineTo(p.x(ring[i]), p.y(ring[i + 1]));
      }
      ctx.closePath();
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** 图例：画布左下角，供屏幕与图版共用。 */
export function drawHistoryLegend(
  ctx: CanvasRenderingContext2D,
  entries: HistoryLegendEntry[] | undefined,
  unit: number,
  w: number,
  h: number
): void {
  if (!entries || !entries.length) return;
  const pad = 8 * unit;
  const rowH = 16 * unit;
  const sample = 26 * unit;
  const font = 10.5 * unit;
  ctx.save();
  ctx.font = `${font}px system-ui, sans-serif`;
  type Row = { line: HistoryLegendEntry["line"]; label: string; w: number };
  const rows: Row[] = entries.map((e) => ({ ...e, w: ctx.measureText(e.label).width }));
  const boxW = sample + pad * 3 + Math.max(...rows.map((r) => r.w));
  const boxH = rows.length * rowH + pad * 2;
  const x = 14 * unit;
  const y = h - boxH - 54 * unit;
  ctx.fillStyle = "rgba(250,250,243,0.82)";
  ctx.strokeStyle = "rgba(120,110,94,0.28)";
  ctx.lineWidth = 0.8 * unit;
  ctx.beginPath();
  ctx.rect(x, y, boxW, boxH);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `${font}px system-ui, sans-serif`;
  rows.forEach((r, i) => {
    const cy = y + pad + rowH * i + rowH / 2;
    ctx.strokeStyle = "rgba(74,68,58,0.85)";
    ctx.lineWidth = 1.1 * unit;
    ctx.setLineDash(dashOf({ line: r.line } as HistoryFeature, unit));
    ctx.beginPath();
    ctx.moveTo(x + pad, cy);
    ctx.lineTo(x + pad + sample, cy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#4a443a";
    ctx.fillText(r.label, x + pad * 2 + sample, cy);
  });
  ctx.restore();
  void w;
}
