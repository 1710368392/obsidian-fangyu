import { clamp } from "../../geo/mercator";
import { OutlineLevels } from "../../settings";
import { Admin2Data, Admin3Block } from "../remoteOutline";
import { Outline } from "../outline";
import { GlobeCam, globeBoxOnScreen, globeBoxVisible, globeGraticule, globeProject, globeRadius, globeRingBox, traceGlobeRing } from "../globe";
import { MIN_PROVINCE_PX, MODERN_YEAR } from "../lod";
import { BORDER_CORE_WIDTH, LAND, admin1Border, borderLevelAlpha } from "../palette";
import { drawGlobeTerrain } from "./globeTerrain";
import { drawGlobeTerrainGL } from "./globeTerrainGL";
import type { HistoryFeature, HistoryKeyframe, HistoryLegendEntry } from "../../history/pack";
import type { HistoryMaskStroke } from "../../history/mask";
import {
  drawHistoryAnnotationsGlobe,
  drawHistoryFillsGlobe,
  drawHistoryGhostGlobe,
  drawHistoryLegend,
  drawHistoryLinesGlobe,
} from "../../history/render";
import type { GlobeTerrainLayer } from "./cubeTerrain";
import { drawWaterGlobe, type WaterData } from "./water";
import { visibleAdmin1Countries } from "../admin1";
import { countryZh } from "../countryNames";
import { WorldAdmin1, WorldAdmin1Area, WorldAdmin1Country, WorldOutline } from "../worldOutline";
import { WorldAdmin2, foreignAdmin2VisibleAt } from "../worldAdmin2";

/** 球面渲染的只读入口：字段每帧由视图组装，**不传视图实例**。
 *  异步加载用回调触发；绘制结果通过 reportTile 回写诊断。 */
export interface GlobeRenderCtx {
  readonly w: number;
  readonly h: number;
  readonly zoom: number;
  readonly unit: number;
  readonly cam: GlobeCam;
  readonly outline: Outline | null;
  readonly world: WorldOutline | null;
  readonly worldLoading: boolean;
  readonly worldAdmin1: WorldAdmin1 | null;
  readonly worldAdmin1Loading: boolean;
  readonly worldAdmin2: ReadonlyMap<string, WorldAdmin2>;
  readonly foreignAdmin2Countries: readonly WorldAdmin1Country[];
  readonly foreignAdmin2BudgetOk: boolean;
  readonly admin2: Admin2Data | null;
  readonly admin2Loading: boolean;
  readonly admin3: Admin3Block[] | null;
  readonly admin3Loading: boolean;
  readonly levels: OutlineLevels;
  readonly focus: { country: string; admin1: string };
  readonly landOn: boolean;
  /** 离线地形晕渲；null/空 = 不画 */
  readonly terrain?: GlobeTerrainLayer[] | null;
  /** 烘焙水系透明层；null/空 = 不画 */
  readonly waterLayers?: GlobeTerrainLayer[] | null;
  /** 离线水系；null = 不画 */
  readonly water?: WaterData | null;
  /** 历史政区关键帧；null = 不画 */
  readonly history?: HistoryKeyframe | null;
  /** 用户拨到的历史年份（不是关键帧年份）：name 档判断用 */
  readonly historyYear?: number | null;
  /** 用户涂抹蒙版（当前帧） */
  readonly historyMask?: HistoryMaskStroke[] | null;
  /** 旧疆域残影（切帧时短暂显示） */
  readonly historyGhost?: HistoryFeature[] | null;
  readonly historyGhostAlpha?: number;
  /** 线义图例；空 = 不画 */
  readonly historyLegend?: HistoryLegendEntry[] | null;
  /** 地形高清缓冲分块绘制时，请求下一帧 */
  readonly refineTerrain?: () => void;
  readonly labelsOn: boolean;
  readonly rotating: boolean;
  readonly animating: boolean;
  readonly gridFade: number;
  readonly gridBreath: number;
  ensureOutline(): void;
  ensureWorld(): void;
  ensureWorldAdmin1(): void;
  ensureWorldAdmin2(country: string): void;
  ensureAdmin2(): void;
  ensureAdmin3(): void;
  landTier(wd: WorldOutline): { rings: number[][]; boxes: number[][]; strokeRings: number[][]; strokeBoxes: number[][] };
  lodCountryNames(
    mode: "flat" | "globe",
    centerLng: number,
    halfLng: number,
    pxPerDeg: number,
    onScreen: (c: WorldAdmin1Country) => boolean
  ): Set<string>;
  centerOnScreen(lng: number, lat: number): boolean;
  foreignArea(country: string, areaName: string): { area: WorldAdmin1Area; path: Path2D; strokePath: Path2D } | null;
  /** 大洋 / 大洲标题：档位互斥，只有一档有 alpha */
  drawRegionLabels(ctx: CanvasRenderingContext2D): void;
  drawCountryLabels(ctx: CanvasRenderingContext2D, only?: string): void;
  drawProvinceLabels(ctx: CanvasRenderingContext2D): void;
  drawChinaAdmin2Labels(ctx: CanvasRenderingContext2D): void;
  drawChinaAdmin3Labels(ctx: CanvasRenderingContext2D): void;
  drawForeignLabels(ctx: CanvasRenderingContext2D, areas: WorldAdmin1Area[]): void;
  drawWorldForeignLabels(ctx: CanvasRenderingContext2D): void;
  drawWorldForeignAdmin2Labels(ctx: CanvasRenderingContext2D): void;
  reportTile(z: number, drawn: number, missing: number): void;
}

/** 度 → 弧度（视口粗筛的角距换算用） */
const DEG = Math.PI / 180;
/** smoothstep：edge0 > edge1 时是反向区间 */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function traceVisibleRing(ctx: CanvasRenderingContext2D, ring: number[], cam: GlobeCam, w: number, h: number): void {
  if (ring.length < 6) return;
  if (!globeBoxOnScreen(cam, globeRingBox(ring), undefined, w, h)) return;
  traceGlobeRing(ctx, ring, cam);
}

/** 球缘淡出的两道角（度）：≤45° 全显、≥75° 全隐。
 *  原计划写 56/82——按「欧洲正好贴在 82°」设计；实测相机在 111°E 时欧洲大头在
 *  71–77°，82° 才隐等于几乎没隐（欧洲区暗像素只降 12%）。45/75 让肩部（欧洲、
 *  中东边缘）干净收掉，而印度 30.6°、东南亚 24°、日本 22° 仍全显。 */
const LIMB_FADE_IN = 45;
const LIMB_FADE_OUT = 75;

/** R3.1 球缘淡出 + R5.1 合并描边：按「国家中心与视线中心夹角」把国家分 5 档，
 *  返回每档的国家环（0 档 = 全隐，留空）。同档合并成一次 stroke——国界 177 国、
 *  外国一级区 71 国，各自从上百次降到 ≤5 次。档差 0.11 alpha，看不出跳变。
 *
 *  keepRing：逐环视口筛（配合 ringBoxes）。俄罗斯一国 1.2 万点，人只看远东时
 *  西伯利亚那几千个环不该跟着进 path——国家级 globeBoxVisible 管不到环。 */
function limbBuckets(
  countries: Array<{
    box: [number, number, number, number];
    centerLng: number;
    latMin: number;
    latMax: number;
    rings: number[][];
    strokeRings: number[][];
    ringBoxes?: number[][];
    strokeRingBoxes?: number[][];
  }>,
  cam: GlobeCam,
  keepRing?: (box: [number, number, number, number]) => boolean
): number[][][] {
  const out: number[][][] = [[], [], [], [], [], []];
  for (const c of countries) {
    if (!globeBoxVisible(cam, c.box, c.centerLng)) continue;
    const midLat = (c.latMin + c.latMax) / 2;
    const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
    const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
    const bi = Math.max(1, Math.round(fade * 5));
    if (c.strokeRingBoxes && keepRing) {
      for (let ri = 0; ri < c.strokeRings.length; ri++) {
        if (keepRing(c.strokeRingBoxes[ri] as [number, number, number, number])) out[bi].push(c.strokeRings[ri]);
      }
    } else {
      out[bi].push(...c.strokeRings);
    }
  }
  return out;
}

/** 球模式：整颗地球（正交投影）。center/zoom 与平面同语义——
 *  R = 256·2^z/2π，相机正下方的地面尺度与 Mercator 一致，第三期做
 *  球↔平面自动过渡时不需要在切换瞬间修正相机。 */
export function renderGlobe(ctx: CanvasRenderingContext2D, p: GlobeRenderCtx): void {
  const cam = p.cam;

  const o = p.outline;
  if (!o) {
    p.ensureOutline();
    ctx.fillStyle = "#8b9098";
    ctx.font = "13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("轮廓数据加载中…", p.w / 2, p.h / 2);
    p.reportTile(p.zoom, 1, 0);
    return;
  }

  const lv = p.levels;
  const focus = p.focus;
  const fc = focus.country;
  const fa = focus.admin1;

  // 聚焦到省：只画它（连国家都不画），内部市县界仍按自动档绘制。
  if (fa) {
    const prov = o.provinces.find((x) => x.name === fa);
    const foreignArea = fc && fc !== "中国" ? p.foreignArea(fc, fa) : undefined;
    const rings = prov?.rings ?? foreignArea?.area.rings;
    const strokeRings = prov?.strokeRings ?? foreignArea?.area.strokeRings;
    if (rings && strokeRings) {
      ctx.save();
      ctx.fillStyle = LAND;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const ring of rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      if (p.landOn) ctx.fill("evenodd");
      const outlineAlpha = Math.max(lv.country / 0.70, lv.admin1 / 0.46);
      if (outlineAlpha > 0.004) {
        ctx.beginPath();
        for (const ring of strokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
        ctx.strokeStyle = admin1Border(borderLevelAlpha(outlineAlpha, 1));
        ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
        ctx.stroke();
      }
      ctx.restore();

      if (prov && lv.admin2 > 0.004) {
        if (!p.admin2 && !p.admin2Loading && !p.animating) p.ensureAdmin2();
        if (p.admin2) {
          ctx.save();
          ctx.beginPath();
          for (const ring of strokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.clip("evenodd");
          ctx.beginPath();
          for (const ring of p.admin2.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin2, 0.24));
          ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
          ctx.stroke();
          ctx.restore();
        }
      }
      if (prov && lv.admin3 > 0.004) {
        if (!p.admin3 && !p.admin3Loading && !p.animating) p.ensureAdmin3();
        const block = p.admin3?.find((item) => item.name === fa);
        if (block) {
          ctx.save();
          ctx.beginPath();
          for (const ring of strokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.clip("evenodd");
          ctx.beginPath();
          for (const ring of block.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin3, 0.18));
          ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
          ctx.stroke();
          ctx.restore();
        }
      }
      if (!prov && fc && lv.admin2 > 0.004) {
        if (!p.animating) p.ensureWorldAdmin2(fc);
        const a2 = p.worldAdmin2.get(fc);
        if (a2 && foreignAdmin2VisibleAt(a2.level, a2.units.length, p.zoom)) {
          ctx.save();
          ctx.beginPath();
          for (const ring of strokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.clip("evenodd");
          ctx.beginPath();
          for (const unit of a2.units) {
            if (!globeBoxOnScreen(cam, unit.box, undefined, p.w, p.h)) continue;
            for (const ring of unit.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          }
          ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin2, 0.24));
          ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    p.reportTile(p.zoom, 1, 0);
    return;
  }

  // 聚焦到外国：只画这个国家（球上没有「国界单独一份」的预烘焙，逐环保留）
  if (fc && fc !== "中国") {
    const c = p.world?.byName.get(fc);
    // F2 LOD：聚焦时优先用该国 admin-1 的 10m 环（填充与轮廓都细一档），
    // 数据没到位才退回 110m 国家环
    if (!p.worldAdmin1 && !p.worldAdmin1Loading && !p.animating) p.ensureWorldAdmin1();
    const fc1 = p.worldAdmin1?.byCountry.get(fc);
    const shell = fc1?.areas?.length ? fc1.rings : c?.rings;
    const strokeShell = fc1?.areas?.length ? fc1.strokeRings : c?.strokeRings;
    if (c && shell && strokeShell) {
      ctx.save();
      ctx.lineJoin = "round";
      // 国土填充常驻（关档只关界线）；最外那圈国界只受「国」管
      ctx.fillStyle = LAND;
      ctx.beginPath();
      for (const ring of shell) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      if (p.landOn) ctx.fill("evenodd");
      if (lv.country) {
        ctx.beginPath();
        for (const ring of strokeShell) traceVisibleRing(ctx, ring, cam, p.w, p.h);
        ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.country, 0.70));
        ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
        // 只描外轮廓：内界随后由一级区那一遍用更轻的线盖上去
        ctx.stroke();
      }
      if (fc1 && lv.admin1) {
        // 一级区内界裁在国土里画：沿岸区的环就是海岸线，不裁的话国界上会
        // 有一圈完整的细线，「关国」也关不干净——裁掉外半圈，最多剩一道细影
        ctx.save();
        ctx.beginPath();
        for (const ring of strokeShell) traceVisibleRing(ctx, ring, cam, p.w, p.h);
        ctx.clip();
        ctx.beginPath();
        for (const ring of fc1.strokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
        ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin1, 0.46));
        ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
        ctx.stroke();
        ctx.restore();
      }
      // 外国二级区（admin-2）：与中国「市」同一套门槛（z≥5.5）与样式
      if (lv.admin2 > 0.004) {
        if (!p.animating) p.ensureWorldAdmin2(fc);
        const a2 = p.worldAdmin2.get(fc) ?? null;
        const minZ = a2?.level === 3 ? 7.6 : 7.3;
        if (a2 && p.zoom >= minZ) {
          ctx.save();
          ctx.beginPath();
          for (const ring of strokeShell) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.clip();
          ctx.beginPath();
          // 按单元粗筛：大包只投影屏幕上的几块，别把整个加拿大逐帧 trace
          for (const u of a2.units) {
            if (!globeBoxOnScreen(cam, u.box, undefined, p.w, p.h)) continue;
            for (const ring of u.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          }
          ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin2, 0.24));
          ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
      // 注记：大范围先标国名，放大到一级区尺度换成区名。G1 起不是硬切：
      // 两个注记函数各自按 zoomTier 的 5.4–6.2 交接区间淡入淡出。
      if (p.labelsOn) {
        p.drawCountryLabels(ctx, countryZh(fc));
        if (fc1) p.drawForeignLabels(ctx, fc1.areas);
      }
    }
    p.reportTile(p.zoom, 1, 0);
    return;
  }

  // 世界陆地（洲/国两级）：中国省界另用 DataV，国界与世界通用层同源。不设 zoom 上限——
  // z>7 关掉后外国深层缩放只剩 admin1 描边的悬空岸线（2026-10-24 用户反馈），
  // 视口逐环裁剪让深层缩放的开销可忽略
  // 世界陆地：任何时候都铺底——「关」只关界线，陆地和地形仍要在
  let landClipRings: number[][] | null = null;
  let coastRings: number[][] = [];
  let worldForBoundaries: WorldOutline | null = null;
  let boundaryLodNames = new Set<string>();
  {
    if (!p.world && !p.worldLoading) p.ensureWorld();
    const wd = p.world;
    if (wd) {
      ctx.save();
      ctx.fillStyle = LAND;
      ctx.beginPath();
      const drawn: number[][] = [];
      // 陆地环用「屏幕档」（10m 数据带 RDP 0.035 的 landLod，视口内点数少 40–60%），
      // 逐环包围盒先判「在盘面上」再判「在视口内」，视口外/背面的整条跳过；
      // 屏幕上不足 1.5px 的碎岛环也跳（10m 有几千个这样的礁岛，z5 画了看不见）
      const { rings: landRings, boxes: landBoxes, strokeRings, strokeBoxes } = p.landTier(wd);
      if (landBoxes.length === landRings.length) {
        const pxPerDegEq = (256 * Math.pow(2, p.zoom)) / 360;
        for (let i = 0; i < landRings.length; i++) {
          const b = landBoxes[i] as [number, number, number, number];
          if (!globeBoxOnScreen(cam, b, undefined, p.w, p.h)) continue;
          // 亚像素环跳过：两条边换算到屏幕都不足 1.5px 才跳（取 max——高纬度
          // 细长岛的经度边被 cos 压得很短，纬度边仍有几 px，用短边判会误杀，
          // 「小岛时有时无」的另一半原因就是它）。跨 8° 以上的大环不跳
          if (Math.max(b[2] - b[0], b[3] - b[1]) < 8) {
            const latEdge = Math.min(Math.abs(b[1]), Math.abs(b[3]));
            const cosMax = Math.max(0.25, Math.cos(Math.min(88, latEdge) * DEG));
            const pxLng = (b[2] - b[0]) * pxPerDegEq * cosMax;
            const pxLat = (b[3] - b[1]) * pxPerDegEq;
            if (Math.max(pxLng, pxLat) < 1.5) continue;
          }
          traceGlobeRing(ctx, landRings[i], cam);
          drawn.push(landRings[i]);
        }
      } else {
        for (const ring of landRings) {
          traceGlobeRing(ctx, ring, cam);
          drawn.push(ring);
        }
      }
      landClipRings = drawn;
      coastRings = [];
      if (strokeBoxes.length === strokeRings.length) {
        for (let i = 0; i < strokeRings.length; i++) {
          const b = strokeBoxes[i] as [number, number, number, number];
          if (globeBoxOnScreen(cam, b, undefined, p.w, p.h)) coastRings.push(strokeRings[i]);
        }
      } else {
        coastRings = strokeRings;
      }
      worldForBoundaries = wd;
      if (p.landOn) ctx.fill("evenodd");
      if (lv.country) {
        // LOD 国家的真实轮廓先填充盖住 110m 海岸，描边留到地形之后。
        boundaryLodNames = p.lodCountryNames("globe", cam.lng, 90, 0, (c) =>
          p.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
        );
        if (boundaryLodNames.size && p.worldAdmin1) {
          for (const c of p.worldAdmin1.countries) {
            if (!boundaryLodNames.has(c.name)) continue;
            ctx.fillStyle = LAND;
            ctx.beginPath();
            for (const ring of c.midRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
            if (p.landOn) ctx.fill("evenodd");
          }
        }
      }
      ctx.restore();
    }
  }

  // 中国陆地（国界环 evenodd：大陆 + 岛屿 + 南海诸岛）：同样常驻，不随界线档关掉
  {
    ctx.save();
    ctx.fillStyle = LAND;
    ctx.beginPath();
    for (const ring of o.countryRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
    if (p.landOn) ctx.fill("evenodd");
    ctx.restore();
  }

  // 地形晕渲：陆地填充之后、世界边界描边之前；聚焦时不画。
  // 优先 GPU（拖拽也是全分辨率），WebGL 不可用时退回 CPU 分块版。
  if (p.terrain && !fc && !fa) {
    if (!drawGlobeTerrainGL(ctx, p.terrain, cam, p.w, p.h)) {
      drawGlobeTerrain(ctx, p.terrain, cam, p.w, p.h, p.rotating, p.refineTerrain);
    }
  }

  // 世界边界描边必须在地形之后：地形是不透明球面，提前画会被整层盖住。
  if (worldForBoundaries) {
    const wd = worldForBoundaries;
    ctx.save();
    if (lv.continent && coastRings.length) {
      ctx.beginPath();
      for (const ring of coastRings) traceGlobeRing(ctx, ring, cam);
      ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.continent, 1));
      ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
      ctx.stroke();
    }
    if (lv.country) {
      const keepRing = (b: [number, number, number, number]) =>
        globeBoxOnScreen(cam, b, undefined, p.w, p.h);
      const buckets = limbBuckets(
        wd.countries.filter((c) => !boundaryLodNames.has(c.name)),
        cam,
        keepRing
      );
      for (let i = 1; i < buckets.length; i++) {
        if (!buckets[i].length) continue;
        ctx.beginPath();
        for (const ring of buckets[i]) traceGlobeRing(ctx, ring, cam);
        ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.country, 0.70, i / 5));
        ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
        ctx.stroke();
      }
      if (boundaryLodNames.size && p.worldAdmin1) {
        for (const c of p.worldAdmin1.countries) {
          if (!boundaryLodNames.has(c.name)) continue;
          const midLat = (c.latMin + c.latMax) / 2;
          const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
          const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
          if (fade <= 0.02) continue;
          ctx.beginPath();
          for (const ring of c.midStrokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
          ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.country, 0.70, fade));
          ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // 历史政区：压在地形之上、经纬网与界线之下；裁在陆地里，避免填色溢到海上。
  // 填色与界线拆两遍：水系插在中间，河流不会盖住政权边界。
  if (p.history) {
    ctx.save();
    ctx.beginPath();
    if (landClipRings?.length) {
      for (const ring of landClipRings) traceGlobeRing(ctx, ring, cam);
    } else {
      for (const ring of o.countryRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
    }
    ctx.clip("evenodd");
    drawHistoryFillsGlobe(ctx, p.history, cam);
    ctx.restore();
  }
  // 水系：河流优先烘焙透明 Cube 层；湖泊始终矢量，缺失时才整组回退矢量。
  if (p.waterLayers?.length) {
    drawGlobeTerrainGL(ctx, p.waterLayers, cam, p.w, p.h, false);
  }
  if (p.water) {
    drawWaterGlobe(ctx, p.water, cam, p.unit);
  }
  if (p.history) {
    ctx.save();
    ctx.beginPath();
    if (landClipRings?.length) {
      for (const ring of landClipRings) traceGlobeRing(ctx, ring, cam);
    } else {
      for (const ring of o.countryRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
    }
    ctx.clip("evenodd");
    drawHistoryLinesGlobe(ctx, p.history, cam, p.unit);
    if (p.historyGhost?.length) {
      drawHistoryGhostGlobe(ctx, p.historyGhost, cam, p.unit, p.historyGhostAlpha ?? 1);
    }
    drawHistoryAnnotationsGlobe(ctx, p.history, cam, p.unit, p.historyMask ?? []);
    ctx.restore();
  }
  if (p.history) drawHistoryLegend(ctx, p.historyLegend ?? undefined, p.unit, p.w, p.h);

  // 经纬网：压在陆地之上、边界之下，边界与标记始终清晰
  if (p.gridFade > 0.004) globeGraticule(ctx, cam, p.gridFade, 0.34, p.gridBreath, p.unit);

  // 省界：拖动时也保留，避免旋转过程中信息层级突然消失。
  if (lv.admin1 > 0.004) {
    ctx.save();
    ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin1, 0.46));
    ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
    ctx.lineJoin = "round";
    // R5.1：34 个省的环进同一条 path，一次 stroke
    ctx.beginPath();
    for (const prov of o.provinces) {
      for (const ring of prov.strokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 外国一级区界：与平面同一套门槛——一国在球面上够宽才画它的内部界。
  // 球面用投影后的横向跨度算：R·cos(lat)·Δλ 就是那一段经度在屏幕上的弧长。
  if (lv.admin1 > 0.004 && !fc) {
    if (!p.worldAdmin1 && !p.worldAdmin1Loading && !p.animating) p.ensureWorldAdmin1();
    if (p.worldAdmin1) {
      // 球面上任一时刻最多看到 ±90° 经度
      const list = visibleAdmin1Countries(p.worldAdmin1, "globe", {
        centerLng: cam.lng,
        halfLng: 90,
        zoom: p.zoom,
      });
      if (list.length) {
        ctx.save();
        ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
        ctx.lineJoin = "round";
        // 球缘淡出（R3.1）+ 合并描边（R5.1）：71 国 → ≤5 次 stroke；
        // 逐环视口筛：这些环同时是各国的岸线段，视口外的陆上段不进 path
        const buckets = limbBuckets(list, cam, (b) =>
          globeBoxOnScreen(cam, b, undefined, p.w, p.h)
        );
        for (let i = 1; i < buckets.length; i++) {
          if (!buckets[i].length) continue;
          ctx.strokeStyle = admin1Border((lv.admin1 * i) / 5);
          ctx.beginPath();
          for (const ring of buckets[i]) traceGlobeRing(ctx, ring, cam);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // 外国市界：市档在全球视图按可见国家懒加载；过密国家回退一级界。
  if (lv.admin2 > 0.004 && !fc && !p.rotating && p.foreignAdmin2BudgetOk) {
    for (const c of p.foreignAdmin2Countries) {
      const a2 = p.worldAdmin2.get(c.name);
      if (!a2 || !foreignAdmin2VisibleAt(a2.level, a2.units.length, p.zoom)) continue;
      const midLat = (c.latMin + c.latMax) / 2;
      const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
      const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
      if (fade <= 0.02) continue;
      const shell = c.midStrokeRings.length ? c.midStrokeRings : c.strokeRings;
      ctx.save();
      ctx.beginPath();
      for (const ring of shell) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      ctx.clip();
      ctx.beginPath();
      for (const u of a2.units) {
        if (!globeBoxOnScreen(cam, u.box, undefined, p.w, p.h)) continue;
        for (const ring of u.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      }
      ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin2, 0.24, fade));
      ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }
  }

  // 中国市界：市档接管，县档完全退出。
  if (lv.admin2 > 0.004) {
    if (!p.admin2 && !p.admin2Loading && !p.animating) p.ensureAdmin2();
    if (p.admin2) {
      ctx.save();
      ctx.beginPath();
      for (const ring of o.countryStrokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      ctx.clip("evenodd");
      ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin2, 0.24));
      ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const ring of p.admin2.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 县界（球面，⑥）：与平面同一缩放门槛；逐省按屏幕宽度分层——省窄于
  // MIN_PROVINCE_PX 时县界画了也是一团糊。数据在按需缓存里就有坐标环，
  // 2026-10-24 起 Admin3Block 保留 rings，球面才画得了（原先只有 Path2D）
  if (lv.admin3 > 0.004) {
    if (!p.admin3 && !p.admin3Loading && !p.animating) p.ensureAdmin3();
    if (p.admin3) {
      ctx.save();
      ctx.beginPath();
      for (const ring of o.countryStrokeRings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      ctx.clip("evenodd");
      ctx.strokeStyle = admin1Border(borderLevelAlpha(lv.admin3, 0.18));
      ctx.lineWidth = BORDER_CORE_WIDTH * p.unit;
      ctx.lineJoin = "round";
      ctx.beginPath();
      const R = globeRadius(p.zoom);
      for (const pr of p.admin3) {
        if (!globeBoxVisible(cam, pr.box, (pr.box[0] + pr.box[2]) / 2)) continue;
        const midLat = (pr.box[1] + pr.box[3]) / 2;
        const wpx = (((pr.box[2] - pr.box[0]) * Math.PI) / 180) * R * Math.cos((midLat * Math.PI) / 180);
        if (wpx < MIN_PROVINCE_PX) continue;
        // 省中心不在屏上就不 trace：大片省（内蒙/新疆）的 bbox 很容易「碰巧可见」，
        // 一 trace 就是几万个县界顶点（实测 z7.2 全开 136ms，加这条后大幅回落）
        if (!p.centerOnScreen((pr.box[0] + pr.box[2]) / 2, midLat)) continue;
        for (const ring of pr.rings) traceVisibleRing(ctx, ring, cam, p.w, p.h);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // 球缘内侧渐暗（R1.3）：径向渐变把球面边缘压暗一档——它同时是「大气」，
  // 也是球缘糊成格子布的第一道解药（R3 还会按国家淡出）。画在 clip 内，
  // fillRect 铺满画布但被球盘裁住，所以只压在球面边缘那一圈
  {
    const R = globeRadius(p.zoom);
    const g = ctx.createRadialGradient(p.w / 2, p.h / 2, R * 0.8, p.w / 2, p.h / 2, R);
    g.addColorStop(0, "rgba(98,110,110,0)");
    g.addColorStop(1, "rgba(98,110,110,0.12)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, p.w, p.h);
  }

  // 注记三层：大范围国名；放大后中国省名 / 外国一级区名（占位优先级不变）。
  // 历史政区开启时收起现代国名/省名，避免「中国」等现代标签压住战国政权名。
  // G1 起国名与一级区名在 5.4–6.2 交叉淡入淡出，不再按 z6 硬切。
  // 现代国名 / 省名：历史年份拨到 1900 之后才放出来
  const modernOk = !p.history || (p.historyYear ?? 0) >= MODERN_YEAR;
  if (p.labelsOn) {
    // 洋名 / 大洲名是地理名，任何年份都照画
    p.drawRegionLabels(ctx);
    if (modernOk) {
      p.drawCountryLabels(ctx);
      p.drawProvinceLabels(ctx);
      // G3：市名 / 区县名跟着「市」「县」档走，数据是内置离线包
      if (lv.admin2 > 0.004) {
        p.drawChinaAdmin2Labels(ctx);
        if (!fc) p.drawWorldForeignAdmin2Labels(ctx);
      }
      if (lv.admin3 > 0.004) p.drawChinaAdmin3Labels(ctx);
      if (lv.admin1 > 0.004 && !fc) p.drawWorldForeignLabels(ctx);
    }
  }

  p.reportTile(p.zoom, 1, 0);
}
