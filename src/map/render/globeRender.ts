import { clamp } from "../../geo/mercator";
import { OutlineLevels } from "../../settings";
import { Admin2Data, Admin3Block } from "../remoteOutline";
import { Outline } from "../outline";
import { GlobeCam, globeBoxOnScreen, globeBoxVisible, globeGraticule, globeProject, globeRadius, traceGlobeRing } from "../globe";
import { MIN_PROVINCE_PX, MODERN_YEAR } from "../lod";
import { BORDER_ADMIN1, BORDER_ADMIN1_BASE, BORDER_ADMIN2, COAST_CN, COAST_WORLD, HALO, HALO_SOLID, LAND, admin1Border } from "../palette";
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
import { WorldAdmin2 } from "../worldAdmin2";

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
  readonly worldAdmin2: WorldAdmin2 | null;
  readonly worldAdmin2For: string;
  readonly admin2: Admin2Data | null;
  readonly admin2Loading: boolean;
  readonly admin3: Admin3Block[] | null;
  readonly admin3Loading: boolean;
  readonly levels: OutlineLevels;
  readonly focus: { country: string; admin1: string };
  readonly landOn: boolean;
  /** 离线地形晕渲；null/空 = 不画 */
  readonly terrain?: GlobeTerrainLayer[] | null;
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
  readonly gridFade: number;
  readonly gridBreath: number;
  ensureOutline(): void;
  ensureWorld(): void;
  ensureWorldAdmin1(): void;
  ensureWorldAdmin2(country: string): void;
  ensureAdmin2(): void;
  ensureAdmin3(): void;
  landTier(wd: WorldOutline): { rings: number[][]; boxes: number[][] };
  lodCountryNames(
    mode: "flat" | "globe",
    centerLng: number,
    halfLng: number,
    pxPerDeg: number,
    onScreen: (c: WorldAdmin1Country) => boolean
  ): Set<string>;
  centerOnScreen(lng: number, lat: number): boolean;
  foreignArea(country: string, areaName: string): { area: WorldAdmin1Area; path: Path2D } | null;
  /** 大洋 / 大洲标题：档位互斥，只有一档有 alpha */
  drawRegionLabels(ctx: CanvasRenderingContext2D): void;
  drawCountryLabels(ctx: CanvasRenderingContext2D, only?: string): void;
  drawProvinceLabels(ctx: CanvasRenderingContext2D): void;
  drawChinaAdmin2Labels(ctx: CanvasRenderingContext2D): void;
  drawChinaAdmin3Labels(ctx: CanvasRenderingContext2D): void;
  drawForeignLabels(ctx: CanvasRenderingContext2D, areas: WorldAdmin1Area[]): void;
  drawWorldForeignLabels(ctx: CanvasRenderingContext2D): void;
  reportTile(z: number, drawn: number, missing: number): void;
}

/** 度 → 弧度（视口粗筛的角距换算用） */
const DEG = Math.PI / 180;
/** smoothstep：edge0 > edge1 时是反向区间 */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 球缘淡出的两道角（度）：≤45° 全显、≥75° 全隐。
 *  原计划写 56/82——按「欧洲正好贴在 82°」设计；实测相机在 111°E 时欧洲大头在
 *  71–77°，82° 才隐等于几乎没隐（欧洲区暗像素只降 12%）。45/75 让肩部（欧洲、
 *  中东边缘）干净收掉，而印度 30.6°、东南亚 24°、日本 22° 仍全显。 */
const LIMB_FADE_IN = 45;
const LIMB_FADE_OUT = 75;

/** R3.1 球缘淡出 + R5.1 合并描边：按「国家中心与视线中心夹角」把国家分 5 档，
 *  返回每档的国家环（0 档 = 全隐，留空）。同档合并成一次 stroke——国界 176 国、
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
    ringBoxes?: number[][];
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
    const bi = Math.round(fade * 5);
    if (bi <= 0) continue;
    if (c.ringBoxes && keepRing) {
      for (let ri = 0; ri < c.rings.length; ri++) {
        if (keepRing(c.ringBoxes[ri] as [number, number, number, number])) out[bi].push(c.rings[ri]);
      }
    } else {
      out[bi].push(...c.rings);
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

  // 聚焦到省：只画它（连国家都不画），与平面模式同一套语义
  if (fa) {
    const prov = o.provinces.find((x) => x.name === fa);
    const foreignArea = fc && fc !== "中国" ? p.foreignArea(fc, fa) : undefined;
    const rings = prov?.rings ?? foreignArea?.area.rings;
    if (rings) {
      ctx.save();
      ctx.fillStyle = LAND;
      ctx.strokeStyle = COAST_CN;
      ctx.lineWidth = 1.6 * p.unit;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const ring of rings) traceGlobeRing(ctx, ring, cam);
      if (p.landOn) ctx.fill("evenodd");
      ctx.stroke();
      ctx.restore();
    }
    p.reportTile(p.zoom, 1, 0);
    return;
  }

  // 聚焦到外国：只画这个国家（球上没有「国界单独一份」的预烘焙，逐环保留）
  if (fc && fc !== "中国") {
    const c = p.world?.byName.get(fc);
    // F2 LOD：聚焦时优先用该国 admin-1 的 10m 环（填充与轮廓都细一档），
    // 数据没到位才退回 110m 国家环
    if (!p.worldAdmin1 && !p.worldAdmin1Loading) p.ensureWorldAdmin1();
    const fc1 = p.worldAdmin1?.byCountry.get(fc);
    const shell = fc1?.areas?.length ? fc1.rings : c?.rings;
    if (c && shell) {
      ctx.save();
      ctx.lineJoin = "round";
      // 国土填充常驻（关档只关界线）；最外那圈国界只受「国」管
      ctx.fillStyle = LAND;
      ctx.beginPath();
      for (const ring of shell) traceGlobeRing(ctx, ring, cam);
      if (p.landOn) ctx.fill("evenodd");
      if (lv.country) {
        ctx.strokeStyle = COAST_CN;
        ctx.lineWidth = 1.6 * p.unit;
        // 只描外轮廓：内界随后由一级区那一遍用更轻的线盖上去
        ctx.stroke();
      }
      if (fc1 && lv.admin1) {
        // 一级区内界裁在国土里画：沿岸区的环就是海岸线，不裁的话国界上会
        // 有一圈完整的细线，「关国」也关不干净——裁掉外半圈，最多剩一道细影
        ctx.save();
        ctx.beginPath();
        for (const ring of shell) traceGlobeRing(ctx, ring, cam);
        ctx.clip();
        ctx.beginPath();
        for (const ring of fc1.rings) traceGlobeRing(ctx, ring, cam);
        ctx.strokeStyle = "rgba(120,113,98,0.55)";
        ctx.lineWidth = 1.1 * p.unit;
        ctx.stroke();
        ctx.restore();
      }
      // 外国二级区（admin-2）：与中国「市」同一套门槛（z≥5.5）与样式
      if (lv.admin2 && p.zoom >= 5.5) {
        p.ensureWorldAdmin2(fc);
        const a2 = p.worldAdmin2For === fc ? p.worldAdmin2 : null;
        // ADM3 包（欧洲小国等）单元很密，放大到 z7.2 再画，避免中等缩放的头发丝
        const minZ = a2?.level === 3 ? 7.2 : 5.5;
        if (a2 && p.zoom >= minZ) {
          ctx.save();
          ctx.beginPath();
          for (const ring of shell) traceGlobeRing(ctx, ring, cam);
          ctx.clip();
          ctx.beginPath();
          // 按单元粗筛：大包只投影屏幕上的几块，别把整个加拿大逐帧 trace
          for (const u of a2.units) {
            if (!globeBoxOnScreen(cam, u.box, undefined, p.w, p.h)) continue;
            for (const ring of u.rings) traceGlobeRing(ctx, ring, cam);
          }
          ctx.strokeStyle = BORDER_ADMIN2;
          ctx.lineWidth = 0.6 * p.unit;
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

  // 世界陆地（洲/国两级）：中国那套更精确，盖在上面。不设 zoom 上限——
  // z>7 关掉后外国深层缩放只剩 admin1 描边的悬空岸线（2026-10-24 用户反馈），
  // 视口逐环裁剪让深层缩放的开销可忽略
  // 世界陆地：任何时候都铺底——「关」只关界线，陆地和地形仍要在
  let landClipRings: number[][] | null = null;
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
      const { rings: landRings, boxes: landBoxes } = p.landTier(wd);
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
      if (p.landOn) ctx.fill("evenodd");
      if (lv.continent) {
        // 世界海岸：和中国同一套「贴纸」待遇，细一档（R4.3 + 2026-10-24 加粗）
        ctx.strokeStyle = HALO;
        ctx.lineWidth = 2.1 * p.unit;
        ctx.stroke();
        ctx.strokeStyle = COAST_WORLD;
        ctx.lineWidth = 1.2 * p.unit;
        ctx.stroke();
      }
      if (lv.country) {
        ctx.lineWidth = 0.9 * p.unit;
        // F2 世界层 LOD：够宽的国家改用 10m 抽稀环（见下方补丁），110m 那遍跳过它们。
        // 底图本身已是 10m 时补丁自动歇菜（lodCountryNames 内部判 precision）
        const lodNames = p.lodCountryNames("globe", cam.lng, 90, 0, (c) =>
          p.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
        );
        // 逐环视口筛：俄罗斯一国 1.2 万点，人只看远东时西伯利亚不进 path
        const keepRing = (b: [number, number, number, number]) =>
          globeBoxOnScreen(cam, b, undefined, p.w, p.h);
        // 中国从世界国界里跳过：10m 中国环上万点，而 DataV 那套（更准）在
        // 下面中国分支一定画它的海岸与国界——画两遍是纯白烧
        const skipChina = p.outline !== null;
        // 球缘淡出（R3.1，国界层）+ 合并描边（R5.1）：176 国 → ≤5 次 stroke
        const buckets = limbBuckets(
          wd.countries.filter((c) => !lodNames.has(c.name) && !(skipChina && c.name === "China")),
          cam,
          keepRing
        );
        for (let i = 1; i < buckets.length; i++) {
          if (!buckets[i].length) continue;
          ctx.beginPath();
          for (const ring of buckets[i]) traceGlobeRing(ctx, ring, cam);
          // 白衬底（和中国同一套「贴纸」做法，细一档）：压在经纬网/外国内部界上不发虚
          ctx.strokeStyle = HALO;
          ctx.lineWidth = 1.9 * p.unit;
          ctx.stroke();
          ctx.strokeStyle = admin1Border((0.7 * i) / 5);
          ctx.lineWidth = 1.3 * p.unit;
          ctx.stroke();
        }
        // 10m 补丁：填充盖住 110m 海岸线，再描真实轮廓（球缘淡出档位同 110m 那套）
        if (lodNames.size && p.worldAdmin1) {
          for (const c of p.worldAdmin1.countries) {
            if (!lodNames.has(c.name)) continue;
            const midLat = (c.latMin + c.latMax) / 2;
            const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
            const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
            if (fade <= 0.02) continue;
            ctx.fillStyle = LAND;
            ctx.beginPath();
            for (const ring of c.midRings) traceGlobeRing(ctx, ring, cam);
            if (p.landOn) ctx.fill("evenodd");
            // 轮廓：在同一条 path 上描（不重复 trace）。这里是 110m 那遍跳过 LOD 国家
            // 之后的替代品——不加这段，LOD 国家的国界就只剩省层那条细线，「全覆盖」断档
            if (lv.country) {
              ctx.strokeStyle = HALO;
              ctx.lineWidth = 1.9 * p.unit;
              ctx.stroke();
              ctx.strokeStyle = admin1Border(0.7 * fade);
              ctx.lineWidth = 1.3 * p.unit;
              ctx.stroke();
            }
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
    for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
    if (p.landOn) ctx.fill("evenodd");
    ctx.restore();
  }

  // 地形晕渲：陆地填充之后、经纬网/省界/海岸线之前；聚焦时不画。
  // 优先 GPU（拖拽也是全分辨率），WebGL 不可用时退回 CPU 分块版。
  if (p.terrain && !fc && !fa) {
    if (!drawGlobeTerrainGL(ctx, p.terrain, cam, p.w, p.h)) {
      drawGlobeTerrain(ctx, p.terrain, cam, p.w, p.h, p.rotating, p.refineTerrain);
    }
  }

  // 历史政区：压在地形之上、经纬网与界线之下；裁在陆地里，避免填色溢到海上。
  // 填色与界线拆两遍：水系插在中间，河流不会盖住政权边界。
  if (p.history) {
    ctx.save();
    ctx.beginPath();
    if (landClipRings?.length) {
      for (const ring of landClipRings) traceGlobeRing(ctx, ring, cam);
    } else {
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
    }
    ctx.clip("evenodd");
    drawHistoryFillsGlobe(ctx, p.history, cam);
    ctx.restore();
  }
  // 水系：历史填色之上、历史界线/经纬网与边界之下；矢量按屏幕重画
  if (p.water) drawWaterGlobe(ctx, p.water, cam, p.unit);
  if (p.history) {
    ctx.save();
    ctx.beginPath();
    if (landClipRings?.length) {
      for (const ring of landClipRings) traceGlobeRing(ctx, ring, cam);
    } else {
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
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

  // 省界（R5.2 拖拽中先不画：松手一帧内补回全量）
  if (lv.admin1 && !p.rotating) {
    ctx.save();
    ctx.strokeStyle = BORDER_ADMIN1;
    ctx.lineWidth = 0.85 * p.unit;
    ctx.lineJoin = "round";
    // R5.1：34 个省的环进同一条 path，一次 stroke
    ctx.beginPath();
    for (const prov of o.provinces) {
      for (const ring of prov.rings) traceGlobeRing(ctx, ring, cam);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 外国一级区界：与平面同一套门槛——一国在球面上够宽才画它的内部界。
  // 球面用投影后的横向跨度算：R·cos(lat)·Δλ 就是那一段经度在屏幕上的弧长。
  if (lv.admin1 && !fc && !p.rotating) {
    if (!p.worldAdmin1 && !p.worldAdmin1Loading) p.ensureWorldAdmin1();
    if (p.worldAdmin1) {
      // 球面上任一时刻最多看到 ±90° 经度
      const list = visibleAdmin1Countries(p.worldAdmin1, "globe", {
        centerLng: cam.lng,
        halfLng: 90,
        zoom: p.zoom,
      });
      if (list.length) {
        ctx.save();
        ctx.lineWidth = 0.85 * p.unit;
        ctx.lineJoin = "round";
        // 球缘淡出（R3.1）+ 合并描边（R5.1）：71 国 → ≤5 次 stroke；
        // 逐环视口筛：这些环同时是各国的岸线段，视口外的陆上段不进 path
        const buckets = limbBuckets(list, cam, (b) =>
          globeBoxOnScreen(cam, b, undefined, p.w, p.h)
        );
        for (let i = 1; i < buckets.length; i++) {
          if (!buckets[i].length) continue;
          ctx.strokeStyle = admin1Border((BORDER_ADMIN1_BASE * i) / 5);
          ctx.beginPath();
          for (const ring of buckets[i]) traceGlobeRing(ctx, ring, cam);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // 市界：与平面同一缩放门槛（5.5），球面深层缩放也不再缺界
  if (lv.admin2 && p.zoom >= 5.5 && p.zoom < 9 && !p.rotating) {
    if (!p.admin2 && !p.admin2Loading) p.ensureAdmin2();
    if (p.admin2) {
      ctx.save();
      ctx.strokeStyle = BORDER_ADMIN2;
      ctx.lineWidth = 0.6 * p.unit;
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const ring of p.admin2.rings) traceGlobeRing(ctx, ring, cam);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 县界（球面，⑥）：与平面同一缩放门槛；逐省按屏幕宽度分层——省窄于
  // MIN_PROVINCE_PX 时县界画了也是一团糊。数据在按需缓存里就有坐标环，
  // 2026-10-24 起 Admin3Block 保留 rings，球面才画得了（原先只有 Path2D）
  if (lv.admin3 && p.zoom >= 7.4 && !p.rotating) {
    if (!p.admin3 && !p.admin3Loading) p.ensureAdmin3();
    if (p.admin3) {
      ctx.save();
      ctx.strokeStyle = admin1Border(0.18);
      ctx.lineWidth = 0.5 * p.unit;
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
        for (const ring of pr.rings) traceGlobeRing(ctx, ring, cam);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // 海岸线：开「国」加粗，只开「省」细描（陆地不悬空）；全关不画
  if (lv.country || lv.admin1) {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
    if (lv.country) {
      ctx.strokeStyle = HALO_SOLID;
      ctx.lineWidth = 2.6 * p.unit;
      ctx.stroke();
      ctx.strokeStyle = COAST_CN;
      ctx.lineWidth = 1.5 * p.unit;
    } else {
      ctx.strokeStyle = "#a49b8b";
      ctx.lineWidth = 1.1 * p.unit;
    }
    ctx.stroke();
    ctx.restore();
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
  if (p.labelsOn && !p.rotating) {
    // 洋名 / 大洲名是地理名，任何年份都照画
    p.drawRegionLabels(ctx);
    if (modernOk) {
      p.drawCountryLabels(ctx);
      p.drawProvinceLabels(ctx);
      // G3：市名 / 区县名跟着「市」「县」档走，数据是内置离线包
      if (lv.admin2 && p.zoom >= 5.5) p.drawChinaAdmin2Labels(ctx);
      if (lv.admin3 && p.zoom >= 7.4) p.drawChinaAdmin3Labels(ctx);
      if (lv.admin1 && !fc) p.drawWorldForeignLabels(ctx);
    }
  }

  p.reportTile(p.zoom, 1, 0);
}
