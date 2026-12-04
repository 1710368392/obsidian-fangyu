import { Place } from "../../index/placeIndex";
import { DockLayer } from "../../settings";
import { EnterPose } from "../../anim/enter";
import { AnimProps } from "../../core/anim/track";
import { desaturate, withAlpha } from "../../util/color";
import { BUBBLE_TEXT, HALO_BUBBLE, HALO_TEXT } from "../palette";
import { drawMarker } from "../marker";
import { ALPHA_BUCKETS, BUBBLE, FEEDBACK, MARKER, RIPPLE, breaksOut, markerTierFor } from "../markerSpec";
import type { FeedbackLevel } from "../markerSpec";
import type { FeedbackTrack } from "../feedback";
import { iconDef, iconForLayer, iconPath } from "../icons";
import { drawSpiderLegs, spiderSlots } from "./spider";
import { isMultiLife, segmentStartAt } from "../../core/geo/year";

export interface MarksScreenPoint {
  x: number;
  y: number;
  visible?: boolean;
}

export interface MarkerBubble {
  x: number;
  y: number;
  r: number;
  key: string;
  places: Place[];
}

export interface MarkerInfo {
  mode: string;
  drawn: number;
  clusters: number;
  tier: number;
  ungrouped: number;
  alphaHist: number[];
}

/** 标点渲染的只读入口：状态与轨道采样仍留在视图，这里只负责几何与画笔。 */
export interface MarksRenderCtx {
  readonly w: number;
  readonly h: number;
  readonly unit: number;
  readonly year: number | null;
  readonly globeActive: boolean;
  readonly stillExport: boolean;
  readonly playing: boolean;
  readonly degraded: boolean;
  readonly markerIcons: boolean;
  readonly selectedId: string | null;
  readonly draggingPlaceId: string | null;
  readonly dragCoord: { lat: number; lng: number } | null;
  /** 交互反馈档位 + 这一枚点当前的悬停/按下进度（0..1，已渐变好） */
  readonly feedbackLevel: FeedbackLevel;
  feedbackFor(p: Place): FeedbackTrack;
  readonly bubbles: MarkerBubble[];
  /** 聚合态散开：本帧要摊开的那一组的段名（null = 没有）。
   *  与 `spiderOut` 成对——画的时候顺手把成员的屏幕位置写出来，
   *  命中测试与注记都读这一份，不再自己算第二遍。 */
  readonly spiderKey: string | null;
  readonly spiderOut: Array<{ place: Place; x: number; y: number }>;
  readonly markerInfo: MarkerInfo;
  visiblePlaces(): Place[];
  effectiveTier(places: Place[]): number;
  seg(p: Place, tier: number): string;
  opacityAt(p: Place, y: number | null): number;
  aliveAt(p: Place, y: number): boolean;
  propsFor(p: Place, pose?: EnterPose | null): AnimProps;
  actFxPoseFor(p: Place): EnterPose | null;
  project(p: { gLng: number; gLat: number }): MarksScreenPoint;
  layerOf(p: Place): DockLayer | null;
  colorOfPlace(p: Place): string;
  alphaOfPlace(p: Place): number;
  tickActFx(): void;
  drawPoint(ctx: CanvasRenderingContext2D, place: Place, screen: MarksScreenPoint): void;
}

export function renderMarkers(ctx: CanvasRenderingContext2D, p: MarksRenderCtx): void {
  p.tickActFx();
  const places = p.visiblePlaces();
  p.markerInfo.mode = places.length ? "idle" : "empty";
  p.markerInfo.drawn = 0;
  p.markerInfo.clusters = 0;
  p.markerInfo.tier = 0;
  p.markerInfo.ungrouped = 0;
  p.markerInfo.alphaHist = [0, 0, 0, 0, 0, 0];
  p.bubbles.length = 0;
  p.spiderOut.length = 0;
  if (places.length === 0) return;

  const tier = markerTierFor(p.effectiveTier(places), p.playing, p.year);
  p.markerInfo.tier = tier;
  if (tier === 0) {
    p.markerInfo.mode = "point";
    for (const place of places) {
      // 静态图版按「当年是否存世」判断，不沿用出现/消失动画：
      // 208 年的事件不该因为「正在淡入」而在 208 年的图版上消失
      if (p.stillExport && p.year != null && !p.aliveAt(place, p.year)) continue;
      p.drawPoint(ctx, place, p.project(place));
    }
    return;
  }
  p.markerInfo.mode = "group";
  drawGroups(ctx, p, places, tier);
}

export function markerIconName(place: Place, layer: DockLayer | null, enabled: boolean): string {
  return place.icon && iconPath(place.icon)
    ? place.icon
    : layer?.icon && iconPath(layer.icon)
      ? layer.icon
      : enabled
        ? iconForLayer(place.layer)
        : "";
}

export function renderPoint(
  ctx: CanvasRenderingContext2D,
  p: MarksRenderCtx,
  place: Place,
  s: MarksScreenPoint
): void {
  // 球模式背面点不画（平面模式 visible 恒 true，不受影响）
  if (s.visible === false) return;
  if (s.x < -20 || s.y < -20 || s.x > p.w + 20 || s.y > p.h + 20) return;

  const isDragging = p.draggingPlaceId && p.draggingPlaceId === place.id && p.dragCoord;
  const dragged = isDragging
    ? p.project({ gLng: p.dragCoord!.lng, gLat: p.dragCoord!.lat })
    : null;
  if (isDragging && (!dragged || dragged.visible === false)) return; // 拖到球背面：松手再处理
  // 分镜演出（③入场/④出场）：水平位移（slide）直接改屏幕坐标，其余走 props 通道
  const pose = p.actFxPoseFor(place);
  let pos = dragged ?? s;
  if (pose?.dx) pos = { ...pos, x: pos.x + pose.dx };

  const a: AnimProps = p.propsFor(place, pose);
  // 标点级样式覆盖（笔记 `样式:` 块）：层样式是默认，笔记说了算
  const st = place.style;
  const layer = p.layerOf(place);
  const baseColor = st?.color ?? p.colorOfPlace(place);
  // 图层不透明度（面板滑杆）× 动画不透明度
  const alpha = (isDragging ? 1 : a.opacity) * p.alphaOfPlace(place);
  // R2.0 灰雾量化：alpha 分桶（进截图 JSON 的 markers.alphaHist），
  // 早退之前先计数——「淡到看不见」的那批也要知道有多少
  const hist = p.markerInfo.alphaHist;
  hist[
    alpha < ALPHA_BUCKETS[0] ? 0 : alpha < ALPHA_BUCKETS[1] ? 1 : alpha < ALPHA_BUCKETS[2] ? 2
      : alpha < ALPHA_BUCKETS[3] ? 3 : alpha < ALPHA_BUCKETS[4] ? 4 : 5
  ]++;
  // 已经完全淡出就别画了，省下每帧几十次路径操作（R2.1：阈值 0.004 → 0.02，
  // 淡成 1% 的点本来就看不见，留着只是灰雾）
  if (alpha <= MARKER.skipAlpha) return;

  // 涟漪：刚「发生」的点往外扩三圈，6 个世界年内衰减干净。
  // 图版导出是静态渲染，不要这东西（同一个年份出图必须一样）。
  if (!p.stillExport && p.year != null) {
    // 单段完全沿用旧口径（含「段尾之后仍在淡出」时的涟漪）；多段才按所在段起点算，
    // 空档期不补涟漪。
    const segStart = isMultiLife(place) ? segmentStartAt(place, p.year) : place.start;
    if (segStart != null) {
      const age = p.year - segStart;
      if (age >= 0 && age <= RIPPLE.ageYears) {
        const fresh = 1 - age / RIPPLE.ageYears;
        // ⚠ 这里的基准半径不吃权重（见 markerSpec.RIPPLE.baseFallback 的注释）
        const base = st?.size ?? layer?.style.size ?? RIPPLE.baseFallback;
        const col = baseColor;
        ctx.save();
        for (let k = 0; k < RIPPLE.rings; k++) {
          const t = Math.min(1, (age + k * RIPPLE.spacingYears) / RIPPLE.spanYears);
          if (t >= 1) continue;
          const rr = base + RIPPLE.gapPx + t * (RIPPLE.growPx + base * RIPPLE.growPerBase);
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, rr, 0, Math.PI * 2);
          ctx.strokeStyle = withAlpha(col, RIPPLE.alpha * (1 - t) * (RIPPLE.floorFresh + fresh * RIPPLE.freshGain));
          ctx.lineWidth = RIPPLE.width;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // A1 坐标精度：写了「坐标精度:」的点画一圈虚线，半径按当地纬度把米换算成
  // 南北向 0.01 度再投影——只是示意「约在这一带」，不是严格测地圈。
  if (place.coordPrecision && place.coordPrecision > 0) {
    const dLat = place.coordPrecision / 111320;
    const a0 = p.project({ gLng: place.gLng, gLat: place.gLat });
    const a1 = p.project({ gLng: place.gLng, gLat: place.gLat + dLat });
    const radius = Math.hypot(a1.x - a0.x, a1.y - a0.y);
    if (isFinite(radius) && radius > 2 && radius < 240) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(baseColor, alpha * 0.45);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 图标：显式指定的不受设置里的「图标总开关」管；也没有尺寸闸——低权重点一样画。
  // 白盘随半径自适应，但剪影字号有下限（markerSpec.iconMinGlyph），最小也看得见。
  const iconName = markerIconName(place, layer, p.markerIcons);

  // 反馈：档位给"加多少"，进度轨给"现在加到几成"。图版导出态调用方直接给 off。
  const fb = p.feedbackLevel === "off" ? { hover: 0, press: 0 } : p.feedbackFor(place);
  const fbLv = FEEDBACK[p.feedbackLevel];

  const drew = drawMarker(ctx, {
    x: pos.x,
    y: pos.y,
    // 层样式优先（方案 B P0）→ 笔记覆盖块说了算（16/17 号大改）；缺省按类型自动配色
    color: desaturate(baseColor, a.saturate),
    alpha,
    // R6.5：球面上标记缩一档——球缘处一个点不该看着像一座城
    scale: a.scale * (p.globeActive ? MARKER.globeScale : 1),
    lift: a.lift,
    aura: a.aura,
    auraAlpha: a.auraAlpha,
    weight: place.weight ?? 1,
    shape: st?.shape ?? layer?.style.shape,
    size: st?.size ?? layer?.style.size,
    stroke: st?.stroke ?? layer?.style.stroke,
    icon: iconName ? iconPath(iconName) : null,
    iconVb: iconName ? iconDef(iconName)?.vb : undefined,
    selected: !!(p.selectedId && p.selectedId === place.id),
    dragging: !!isDragging,
    hoverGrow: fb.hover * fbLv.grow + fb.press * fbLv.press,
    hoverRing: Math.max(fb.hover * fbLv.ring, fb.press),
    auraEnabled: !p.degraded,
  });
  if (drew) p.markerInfo.drawn++;
}

/** 按层级分段聚合：同省的合成一个带名字的气泡 */
function drawGroups(
  ctx: CanvasRenderingContext2D,
  p: MarksRenderCtx,
  places: Place[],
  tier: number
): void {
  const y = p.year;
  const groups = new Map<string, Place[]>();
  const rest: Place[] = [];

  for (const place of places) {
    const k = p.seg(place, tier);
    if (!k) {
      rest.push(place);
      continue;
    }
    // B 档破格（2026-11-02 拍：只给权重 3）：洛阳、赤壁这种知识原点被吞进气泡里的
    // 数字，全国尺度那张图就没法读了。判据在 markerSpec.breaksOut()，
    // 注记计划的候选集调同一个函数——别在这里再写一遍 >= 3。
    // 选中的点同样破格：用户点名的那个点必须看得见（注释里的名字跟着它出）。
    if (breaksOut(place.weight ?? 1) || (p.selectedId && p.selectedId === place.id)) {
      rest.push(place);
      continue;
    }
    const arr = groups.get(k) || [];
    arr.push(place);
    groups.set(k, arr);
  }

  for (const [key, arr] of groups) {
    let sx = 0;
    let sy = 0;
    let nVis = 0;
    for (const place of arr) {
      const s = p.project(place);
      if (s.visible === false) continue; // 球模式背面成员不拉气泡中心
      sx += s.x;
      sy += s.y;
      nVis++;
    }
    if (nVis === 0) continue; // 全组都在背面：不画
    const cx = sx / nVis;
    const cy = sy / nVis;

    if (arr.length === 1) {
      p.drawPoint(ctx, arr[0], { x: cx, y: cy });
      continue;
    }

    // 聚合气泡：按成员的可见度算——全灰影的组不再抢眼，但还看得见
    let op = 0;
    let n = 0;
    const aliveArr: Place[] = [];
    for (const q of arr) {
      const o = p.opacityAt(q, y);
      if (o > op) op = o;
      if (o > BUBBLE.aliveMin) {
        n++;
        aliveArr.push(q);
      }
    }
    if (op <= BUBBLE.skipAlpha) continue;

    // 主色：取存活数量最多的图层；样式从该层的一个代表点取（方案 B P0）
    const counts = new Map<string, number>();
    for (const place of n > 0 ? aliveArr : arr) counts.set(place.layer, (counts.get(place.layer) || 0) + 1);
    let layer = arr[0].layer;
    let best = 0;
    for (const [k, v] of counts) {
      if (v > best) {
        best = v;
        layer = k;
      }
    }
    const rep = (n > 0 ? aliveArr : arr).find((place) => place.layer === layer) ?? arr[0];
    const color = p.colorOfPlace(rep);
    // 气泡透明度也吃 dominant 层的 alpha（与散点同一套「从层取」规则）
    const layerAlpha = p.alphaOfPlace(rep);

    // 散开态（点过这枚气泡）：不画泡，成员按环带摊开，各自走正常画法。
    // 注记与命中都读 spiderOut 这一份位置，绝不在别处再算一遍布局。
    if (p.spiderKey === key) {
      // 槽位必须**按 id 定序**，不能按绘制顺序：visiblePlaces() 会因为选中、
      // 层序、时间过滤而换序，那样同一颗点每次重绘都挪格子，
      // 用户按上去选中的就是别人（真机验出来过一次）。
      const members = [...arr].sort((a2, b2) => (a2.id < b2.id ? -1 : a2.id > b2.id ? 1 : 0));
      const slots = spiderSlots(members.length);
      drawSpiderLegs(ctx, cx, cy, slots, p.unit, color, op * layerAlpha);
      for (let i = 0; i < members.length; i++) {
        const at = { x: cx + slots[i].dx, y: cy + slots[i].dy };
        p.spiderOut.push({ place: members[i], x: at.x, y: at.y });
        p.drawPoint(ctx, members[i], at);
      }
      // 中心仍登记成一颗泡：再点一下那儿就是把这一组收回去
      p.bubbles.push({ x: cx, y: cy, r: BUBBLE.radiusMin, key, places: members });
      continue;
    }

    const r = Math.min(BUBBLE.radiusMax, BUBBLE.radiusMin + Math.sqrt(Math.max(1, n)) * BUBBLE.radiusSqrt);
    ctx.save();
    ctx.globalAlpha = op * layerAlpha;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = n > 0 ? HALO_BUBBLE : BUBBLE.deadFill;
    ctx.fill();
    ctx.lineWidth = (n > 0 ? BUBBLE.strokeWidthAlive : BUBBLE.strokeWidthDead) * p.unit;
    ctx.strokeStyle = n > 0 ? withAlpha(color, BUBBLE.strokeAlpha) : BUBBLE.deadStroke;
    ctx.stroke();

    ctx.fillStyle = n > 0 ? color : BUBBLE.deadCount;
    ctx.font = `600 ${Math.min(BUBBLE.countFontMax, r * BUBBLE.countFontRatio)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // 有活的报活数；全灭才报总数（之前写成 max，等于永远显示总数）
    ctx.fillText(String(n > 0 ? n : arr.length), cx, cy + 0.5);

    // 组名放在气泡下方，带白色描边保证在任何底图上都读得清；字号吃层的 labelSize
    const labelSize = p.layerOf(rep)?.style.labelSize ?? BUBBLE.labelFontDefault;
    ctx.font = `500 ${labelSize}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineWidth = BUBBLE.haloWidth;
    ctx.strokeStyle = HALO_TEXT;
    ctx.strokeText(key, cx, cy + r + BUBBLE.labelGap);
    ctx.fillStyle = n > 0 ? BUBBLE_TEXT : BUBBLE.deadLabel;
    ctx.fillText(key, cx, cy + r + BUBBLE.labelGap);
    ctx.restore();

    p.bubbles.push({ x: cx, y: cy, r, key, places: arr });
    p.markerInfo.drawn++;
  }

  for (const place of rest) p.drawPoint(ctx, place, p.project(place));
  p.markerInfo.clusters = p.bubbles.length;
  p.markerInfo.ungrouped = rest.length;
}
