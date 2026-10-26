import { Place } from "../../index/placeIndex";
import { DockLayer } from "../../settings";
import { EnterPose } from "../../anim/enter";
import { AnimProps } from "../../anim/track";
import { desaturate, withAlpha } from "../../util/color";
import { BUBBLE_TEXT, HALO_BUBBLE, HALO_TEXT } from "../palette";
import { drawMarker } from "../marker";
import { iconDef, iconForLayer, iconPath } from "../icons";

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
  readonly bubbles: MarkerBubble[];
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
  if (places.length === 0) return;

  const tier = p.effectiveTier(places);
  p.markerInfo.tier = tier;
  // 两种情况不聚合：
  //   播放中——气泡里的数字每帧都在变，跳动比聚合更刺眼
  //   按年代过滤——此时"谁活着谁死了"本身就是信息，一个气泡全吞了
  if (tier === 0 || p.playing || p.year != null) {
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
  hist[alpha < 0.02 ? 0 : alpha < 0.1 ? 1 : alpha < 0.28 ? 2 : alpha < 0.6 ? 3 : alpha < 0.9 ? 4 : 5]++;
  // 已经完全淡出就别画了，省下每帧几十次路径操作（R2.1：阈值 0.004 → 0.02，
  // 淡成 1% 的点本来就看不见，留着只是灰雾）
  if (alpha <= 0.02) return;

  // 涟漪：刚「发生」的点往外扩三圈，6 个世界年内衰减干净。
  // 图版导出是静态渲染，不要这东西（同一个年份出图必须一样）。
  if (!p.stillExport && p.year != null && place.start != null) {
    const age = p.year - place.start;
    if (age >= 0 && age <= 6) {
      const fresh = 1 - age / 6;
      const base = st?.size ?? layer?.style.size ?? 6;
      const col = baseColor;
      ctx.save();
      for (let k = 0; k < 3; k++) {
        const t = Math.min(1, (age + k * 0.55) / 3.2);
        if (t >= 1) continue;
        const rr = base + 3 + t * (16 + base * 1.6);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, rr, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(col, 0.4 * (1 - t) * (0.35 + fresh * 0.65));
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 图标：frontmatter 显式指定的永远生效；按图层推导的受设置开关控制
  const layerIcon = layer?.icon;
  const iconName = place.icon && iconPath(place.icon)
    ? place.icon
    : layerIcon && iconPath(layerIcon)
      ? layerIcon
      : p.markerIcons
        ? iconForLayer(place.layer)
        : "";

  const drew = drawMarker(ctx, {
    x: pos.x,
    y: pos.y,
    // 层样式优先（方案 B P0）→ 笔记覆盖块说了算（16/17 号大改）；缺省按类型自动配色
    color: desaturate(baseColor, a.saturate),
    alpha,
    // R6.5：球面上标记缩一档——球缘处一个点不该看着像一座城
    scale: a.scale * (p.globeActive ? 0.8 : 1),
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
      if (o > 0.5) {
        n++;
        aliveArr.push(q);
      }
    }
    if (op <= 0.004) continue;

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

    const r = Math.min(26, 11 + Math.sqrt(Math.max(1, n)) * 3.2);
    ctx.save();
    ctx.globalAlpha = op * layerAlpha;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = n > 0 ? HALO_BUBBLE : "rgba(150,148,142,0.25)";
    ctx.fill();
    ctx.lineWidth = (n > 0 ? 1.2 : 1) * p.unit;
    ctx.strokeStyle = n > 0 ? withAlpha(color, 0.9) : "rgba(150,148,142,0.5)";
    ctx.stroke();

    ctx.fillStyle = n > 0 ? color : "rgba(90,90,88,0.75)";
    ctx.font = `600 ${Math.min(12, r * 0.92)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // 有活的报活数；全灭才报总数（之前写成 max，等于永远显示总数）
    ctx.fillText(String(n > 0 ? n : arr.length), cx, cy + 0.5);

    // 组名放在气泡下方，带白色描边保证在任何底图上都读得清；字号吃层的 labelSize
    const labelSize = p.layerOf(rep)?.style.labelSize ?? 12;
    ctx.font = `500 ${labelSize}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO_TEXT;
    ctx.strokeText(key, cx, cy + r + 3);
    ctx.fillStyle = n > 0 ? BUBBLE_TEXT : "rgba(90,90,88,0.8)";
    ctx.fillText(key, cx, cy + r + 3);
    ctx.restore();

    p.bubbles.push({ x: cx, y: cy, r, key, places: arr });
    p.markerInfo.drawn++;
  }

  for (const place of rest) p.drawPoint(ctx, place, p.project(place));
  p.markerInfo.clusters = p.bubbles.length;
  p.markerInfo.ungrouped = rest.length;
}
