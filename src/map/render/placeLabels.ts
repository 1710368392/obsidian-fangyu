/** 标点名字上图（2026-11-02 拍：A 散点态按权重 + B 聚合态破格，破格只给权重 3）。
 *
 *  为什么单独一个模块：名字不是"标记的一部分"，它是一次**排印决策**——
 *  谁配有名、撞了让给谁、挪到哪个锚位。这些和画法无关，和底图注记有关，
 *  所以它跟 `overlay.ts` 的省名/国名共用同一张占位表（`placed`）与同一条
 *  相交判据（`boxesOverlap`），而不是自成一套。
 *
 *  一帧里被调两次，顺序很要紧：
 *    ① `planPlaceLabels` 在**底图注记之前**跑——用户数据要赢过装饰注记，
 *       所以名字先把位置占住，省名再来避它；
 *    ② `paintPlaceLabels` 在**标点画完之后**跑——字压在线与点之上才读得清。
 *  两遍之间不重新规划，占位与落笔用的是同一份计划，不会出现"占了没画"的抖动。
 */

import { Place } from "../../index/placeIndex";
import { LABEL, MARKER, SPIDER, breaksOut, labelSize, markerRadius } from "../markerSpec";
import { HALO_TEXT, labelText } from "../palette";
import { boxesOverlap } from "../overlay";

export type LabelBox = [number, number, number, number];

/** 量文字宽度。画布上实现是 measureText，测试里给个假的一元函数即可。 */
export interface FontMeasure {
  width(text: string, size: number): number;
}

export interface PlaceLabelCtx {
  readonly w: number;
  readonly h: number;
  readonly globeActive: boolean;
  readonly playing: boolean;
  readonly degraded: boolean;
  /** 本帧的聚合档（0 = 散点态） */
  readonly tier: number;
  readonly selectedId: string | null;
  readonly hoverId: string | null;
  visiblePlaces(): Place[];
  /** 时间在场度 × 层不透明度，用来筛掉"本来就快看不见"的点 */
  opacityOf(p: Place): number;
  labelOf(p: Place): string;
  /** 点级/图层默认字号；未给 = 沿用权重公式 */
  labelSizeOf?(p: Place): number | undefined;
  /** 实际标点外缘（含点级大小、图标白盘、状态放大）；未给时回退权重半径 */
  markerFootprintOf?(p: Place): number;
  project(p: { gLng: number; gLat: number }): { x: number; y: number; visible?: boolean };
  /** 与底图注记共享的占位表：本模块往里 push，之后的省名会避开这些框 */
  placed: LabelBox[];
  /** 本帧被散开（spiderfy）的成员 id。聚合态下它们是真画出来的点，
   *  才有资格报名字；超过 `SPIDER.nameCap` 时再退回按权重筛，免得散开变成字墙。 */
  spiderIds?: ReadonlySet<string> | null;
}

export interface PlaceLabel {
  /** 最终落在哪个锚位（右/左/下/上），诊断与测试都看它 */
  anchor: (typeof LABEL.anchors)[number];
  place: Place;
  text: string;
  /** 落笔点（配合 align/baseline） */
  x: number;
  y: number;
  align: CanvasTextAlign;
  baseline: CanvasTextBaseline;
  size: number;
  alpha: number;
  box: LabelBox;
}

/** 有没有资格露名字。选中与悬停是"状态"，永远优先于任何权重判断。 */
function wantsLabel(p: Place, c: PlaceLabelCtx): boolean {
  const w = p.weight ?? 1;
  const id = p.id;
  const spider = c.spiderIds?.has(id) ?? false;
  // B2 点级档位：显式档位先说话，后面才是「选中/悬停 > 权重」的旧规则。
  // never 是用户明确「这个点不要名字」，连选中也不强出；selected 只在选中/悬停出。
  const mode = p.style?.labelMode;
  if (mode === "never") return false;
  if (mode === "selected") return id === c.selectedId || id === c.hoverId;
  if (mode === "always") return true;
  // 选中：聚合态也把标记单独拎出来画（见 marks.drawGroups），所以名字必须跟着出
  if (id === c.selectedId) return true;
  if (id === c.hoverId) {
    // 聚合态里成员没被单独画出来，给它挂个悬空名字不如不挂
    return c.tier === 0 || breaksOut(w) || spider;
  }
  // 点级开关（选中/悬停上面已豁免）：关名字或浓度 0 都让这个点安静，权重不再替它说话
  if (p.style?.showLabel === false || p.style?.labelAlpha === 0) return false;
  // 聚合态：只有破格者与「被散开的这一组」报名字
  if (c.tier > 0 && !breaksOut(w) && !spider) return false;
  if (spider && (c.spiderIds?.size ?? 0) > SPIDER.nameCap && w < LABEL.tryWeight) return false;
  if (w < LABEL.tryWeight) return false;
  return true;
}

/** 优先级：选中 > 悬停 > 权重 3 > 权重 2 > 权重 1；同档再按在场度（越清楚越先占位）。 */
function prio(p: Place, c: PlaceLabelCtx): number {
  const id = p.id;
  if (id === c.selectedId) return 1000;
  if (id === c.hoverId) return 900;
  return 100 + (p.weight ?? 1) * 10 + c.opacityOf(p);
}

/** 名字要让开的是图标白盘而不是光点：白盘 = r × discRatio，这里取固定余量，
 *  免得注记侧再算一遍盘的几何（那又是一处独立入口）。 */
function footprint(p: Place, c: PlaceLabelCtx): number {
  if (c.markerFootprintOf) return c.markerFootprintOf(p) + LABEL.gap;
  const r = markerRadius(p.weight ?? 1) * (c.globeActive ? MARKER.globeScale : 1);
  return r + LABEL.discSlack + LABEL.gap;
}

/** 候选锚位（对标 MapLibre `text-variable-anchor`）：右 → 左 → 下 → 上。
 *  返回 null = 四个位置都撞了。 */
function tryAnchors(
  x: number,
  y: number,
  off: number,
  bw: number,
  bh: number,
  c: PlaceLabelCtx,
  p: Place
): { box: LabelBox; tx: number; ty: number; align: CanvasTextAlign; baseline: CanvasTextBaseline; anchor: (typeof LABEL.anchors)[number] } | null {
  // 用户指定的锚位排第一，撞了仍按右→左→下→上的原顺序兜底，不会让名字消失
  const pref = p.style?.labelAnchor;
  const anchors: readonly (typeof LABEL.anchors)[number][] = pref
    ? [pref, ...LABEL.anchors.filter((a) => a !== pref)]
    : LABEL.anchors;
  for (const a of anchors) {
    let box: LabelBox;
    let tx: number;
    let ty: number;
    let align: CanvasTextAlign;
    let baseline: CanvasTextBaseline;
    if (a === "right") {
      box = [x + off, y - bh / 2, bw, bh];
      tx = x + off;
      ty = y;
      align = "left";
      baseline = "middle";
    } else if (a === "left") {
      box = [x - off - bw, y - bh / 2, bw, bh];
      tx = x - off;
      ty = y;
      align = "right";
      baseline = "middle";
    } else if (a === "bottom") {
      box = [x - bw / 2, y + off, bw, bh];
      tx = x;
      ty = y + off + bh / 2;
      align = "center";
      baseline = "middle";
    } else {
      box = [x - bw / 2, y - off - bh, bw, bh];
      tx = x;
      ty = y - off - bh / 2;
      align = "center";
      baseline = "middle";
    }
    // 出屏的不算（宁可换个锚位，也不要半截字）
    if (box[0] < LABEL.edgePad || box[1] < LABEL.edgePad) continue;
    if (box[0] + box[2] > c.w - LABEL.edgePad || box[1] + box[3] > c.h - LABEL.edgePad) continue;
    const grown: LabelBox = [box[0] - LABEL.pad, box[1] - LABEL.pad, box[2] + LABEL.pad * 2, box[3] + LABEL.pad * 2];
    if (c.placed.some((r) => boxesOverlap(grown, r))) continue;
    return { box: grown, tx, ty, align, baseline, anchor: a };
  }
  return null;
}

/** 第①遍：规划。按优先级依次占位，撞了换锚位，四个锚位全占满就放弃这个名字。 */
export function planPlaceLabels(c: PlaceLabelCtx, measure: FontMeasure): PlaceLabel[] {
  const out: PlaceLabel[] = [];
  const cands = c.visiblePlaces().filter((p) => wantsLabel(p, c));
  // 降级档（低帧率）只保住权重 3 与选中：文字是这一帧里最贵的一笔
  const keep = c.degraded ? cands.filter((p) => (p.weight ?? 1) >= LABEL.mustWeight || p.id === c.selectedId) : cands;
  keep.sort((a, b) => prio(b, c) - prio(a, c));

  for (const p of keep) {
    const op = c.opacityOf(p);
    // 2026-11-16 拍：名字跟着点一起灰。低于 minAlpha 进灰影档（再压 ghostDim），
    // 只有真淡到 ghostAlpha 以下才不画——不再让名字比点先消失。
    if (op < LABEL.ghostAlpha && p.id !== c.selectedId && p.id !== c.hoverId) continue;
    const ghost = op < LABEL.minAlpha ? LABEL.ghostDim : 1;
    const text = c.labelOf(p);
    if (!text) continue;
    const s = c.project(p);
    if (s.visible === false) continue;
    if (s.x < -40 || s.y < -40 || s.x > c.w + 40 || s.y > c.h + 40) continue;
    const weight = p.weight ?? 1;
    const size = labelSize(weight, c.labelSizeOf?.(p));
    const bw = measure.width(text, size);
    const bh = size + 4;
    const hit = tryAnchors(s.x, s.y, footprint(p, c), bw, bh, c, p);
    if (!hit) continue;
    c.placed.push(hit.box);
    const anchor = hit.anchor;
    const dim = c.playing ? LABEL.playDim : 1;
    out.push({
      place: p,
      anchor,
      text,
      x: hit.tx,
      y: hit.ty,
      align: hit.align,
      baseline: hit.baseline,
      size,
      alpha: Math.max(
        0,
        Math.min(1, op * dim * ghost * (weight >= LABEL.mustWeight ? LABEL.alphaMust : LABEL.alphaTry) * (p.style?.labelAlpha ?? 1))
      ),
      box: hit.box,
    });
  }
  return out;
}

/** 第②遍：落笔。白描边 + 注记墨色，与省名/气泡组名同一套视觉。 */
export function paintPlaceLabels(ctx: CanvasRenderingContext2D, plan: PlaceLabel[]): void {
  if (!plan.length) return;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.textBaseline = "middle";
  for (const L of plan) {
    ctx.font = `500 ${L.size}px system-ui, sans-serif`;
    ctx.textAlign = L.align;
    ctx.lineWidth = LABEL.haloWidth;
    ctx.strokeStyle = HALO_TEXT;
    ctx.strokeText(L.text, L.x, L.y);
    ctx.fillStyle = labelText(L.alpha.toFixed(3));
    ctx.fillText(L.text, L.x, L.y);
  }
  ctx.restore();
}
