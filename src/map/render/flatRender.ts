import { clamp, latToWorldY, lngToWorldX, TILE, worldXToLng, worldYToLat } from "../../geo/mercator";
import { lngBoxVisible, visibleWorldCopies } from "../../geo/wrap";
import { OutlineLevels } from "../../settings";
import { Outline } from "../outline";
import { Admin2Data, Admin3Block } from "../remoteOutline";
import { MIN_PROVINCE_PX, MODERN_YEAR } from "../lod";
import { BORDER_ADMIN1, BORDER_ADMIN2, COAST_CN, COAST_WORLD, HALO, HALO_SOLID, LAND, SEA, admin1Border } from "../palette";
import { visibleAdmin1Countries } from "../admin1";
import { countryZh } from "../countryNames";
import { WorldAdmin1, WorldAdmin1Area, WorldAdmin1Country, WorldOutline } from "../worldOutline";
import { WorldAdmin2 } from "../worldAdmin2";
import { drawSouthSeaInset } from "../inset";
import { drawTerrainLayers, type TerrainLayer } from "./terrain";
import { drawWaterFlat, type WaterData } from "./water";
import type { HistoryFeature, HistoryKeyframe, HistoryLegendEntry } from "../../history/pack";
import type { HistoryMaskStroke } from "../../history/mask";
import {
  drawHistoryAnnotationsFlat,
  drawHistoryFillsFlat,
  drawHistoryGhostFlat,
  drawHistoryLegend,
  drawHistoryLinesFlat,
} from "../../history/render";

/** 平面渲染的只读入口：与 GlobeRenderCtx 同构，只是几何后端换成 Path2D + 世界坐标平移。 */
export interface FlatRenderCtx {
  readonly w: number;
  readonly h: number;
  readonly zoom: number;
  readonly unit: number;
  readonly center: { lng: number; lat: number };
  readonly outline: Outline | null;
  readonly currentWorld: string;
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
  readonly rotating: boolean;
  readonly graticuleOn: boolean;
  readonly scaleBarOn: boolean;
  readonly labelsOn: boolean;
  readonly insetOn: boolean;
  /** 离线地形晕渲；null/空 = 不画 */
  readonly terrain?: TerrainLayer[] | null;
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
  ensureOutline(): void;
  ensureWorld(): void;
  ensureWorldAdmin1(): void;
  ensureWorldAdmin2(country: string): void;
  ensureAdmin2(): void;
  ensureAdmin3(): void;
  landTier(wd: WorldOutline): { rings: number[][]; boxes: number[][] };
  lodCountries(
    mode: "flat" | "globe",
    centerLng: number,
    halfLng: number,
    pxPerDeg: number,
    onScreen: (c: WorldAdmin1Country) => boolean
  ): WorldAdmin1Country[];
  centerOnScreen(lng: number, lat: number): boolean;
  foreignArea(country: string, areaName: string): { area: WorldAdmin1Area; path: Path2D } | null;
  drawGraticule(ctx: CanvasRenderingContext2D): void;
  drawScaleBar(ctx: CanvasRenderingContext2D, alignRight?: boolean): void;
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

/** R5.1 平面省界合并路径：按 outline 对象缓存（换库自动重建），34 省 → 1 次 stroke */
const mergedProvincePaths = new WeakMap<Outline, Path2D>();

/** 简图：陆地、省界、国界、省名、经纬网、比例尺。无道路无注记，不联网 */
export function renderFlat(ctx: CanvasRenderingContext2D, p: FlatRenderCtx): void {
  ctx.fillStyle = SEA;
  ctx.fillRect(0, 0, p.w, p.h);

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

  const scale = Math.pow(2, p.zoom);
  const ox = p.w / 2 - lngToWorldX(p.center.lng, 0) * scale;
  const oy = p.h / 2 - latToWorldY(p.center.lat, 0) * scale;
  // 水平无缝：视口跨世界边界时，几何按 360° 周期补拷贝。
  // 正常缩放下视口落在一个拷贝内，只画一份，零额外开销
  const copies = visibleWorldCopies(
    lngToWorldX(p.center.lng, 0) - p.w / 2 / scale,
    lngToWorldX(p.center.lng, 0) + p.w / 2 / scale
  );

  // —— 聚焦：底图只画选中的地域（数据笔记不受影响，那是「图志范围」的事）——
  const focus = p.focus;
  const fc = focus.country;
  const fa = focus.admin1;
  const lv = p.levels;

  if (fa) {
    // 聚焦到一级行政区：连国家都不画
    const prov = p.outline?.provinces.find((x) => x.name === fa);
    const foreignArea = fc && fc !== "中国" ? p.foreignArea(fc, fa) : undefined;
    const path = prov?.path ?? foreignArea?.path;
    if (p.graticuleOn) p.drawGraticule(ctx);
    if (path) {
      for (const k of copies) {
        ctx.save();
        ctx.translate(ox + k * TILE * scale, oy);
        ctx.scale(scale, scale);
        ctx.lineJoin = "round";
        ctx.fillStyle = LAND;
        ctx.fill(path, "evenodd");
        ctx.strokeStyle = COAST_CN;
        ctx.lineWidth = 1.6 * p.unit / scale;
        ctx.stroke(path);
        // 省内还想看市/县界：裁剪在省的范围里，省外的不会漏出来
        if (lv.admin3 && p.admin3) {
          const pr = p.admin3.find((x) => x.name === fa);
          if (pr) {
            ctx.save();
            ctx.clip(path, "evenodd");
            ctx.strokeStyle = admin1Border(0.18);
            ctx.lineWidth = 0.5 * p.unit / scale;
            ctx.stroke(pr.path);
            ctx.restore();
          }
        }
        if (lv.admin2) {
          if (!p.admin2 && !p.admin2Loading) p.ensureAdmin2();
          if (p.admin2) {
            ctx.save();
            ctx.clip(path, "evenodd");
            ctx.strokeStyle = admin1Border(0.3);
            ctx.lineWidth = 0.8 * p.unit / scale;
            ctx.stroke(p.admin2.path);
            ctx.restore();
          }
        }
        ctx.restore();
      }
    }
    if (p.scaleBarOn) p.drawScaleBar(ctx);
    p.reportTile(p.zoom, 1, 0);
    return;
  }

  if (fc && fc !== "中国") {
    // 聚焦到外国：只画这个国家
    const c = p.world?.byName.get(fc);
    // F2 LOD：聚焦时优先用该国 admin-1 的 10m 环做国土（填充 + 轮廓都细一档），
    // 不再拿 110m 国家环凑合——数据没到位才退回 110m
    if (!p.worldAdmin1 && !p.worldAdmin1Loading) p.ensureWorldAdmin1();
    const fc1 = p.worldAdmin1?.byCountry.get(fc);
    const shell = fc1?.areas?.length ? fc1.path : c?.path;
    if (p.graticuleOn) p.drawGraticule(ctx);
    if (c && shell) {
      for (const k of copies) {
        ctx.save();
        ctx.translate(ox + k * TILE * scale, oy);
        ctx.scale(scale, scale);
        ctx.lineJoin = "round";
        // 国土填充常驻（关档只关界线）；最外那圈国界只受「国」管
        ctx.fillStyle = LAND;
        ctx.fill(shell, "evenodd");
        if (lv.country) {
          ctx.strokeStyle = COAST_CN;
          ctx.lineWidth = 1.6 * p.unit / scale;
          ctx.stroke(shell);
        }
        if (fc1 && lv.admin1) {
          ctx.save();
          ctx.clip(shell, "evenodd");
          ctx.strokeStyle = "rgba(120,113,98,0.55)";
          ctx.lineWidth = 1.1 * p.unit / scale;
          ctx.stroke(fc1.path);
          ctx.restore();
        }
        // 外国二级区：按单元路径画，视口粗筛掉大半（加拿大/俄罗斯这类大包）
        if (lv.admin2 && p.zoom >= 5.5) {
          p.ensureWorldAdmin2(fc);
          const a2 = p.worldAdmin2For === fc ? p.worldAdmin2 : null;
          // ADM3 包（欧洲小国等）单元很密，放大到 z7.2 再画，避免中等缩放的头发丝
          const minZ = a2?.level === 3 ? 7.2 : 5.5;
          if (a2 && p.zoom >= minZ) {
            ctx.save();
            ctx.clip(shell, "evenodd");
            ctx.strokeStyle = BORDER_ADMIN2;
            ctx.lineWidth = 0.6 * p.unit / scale;
            if (copies.length === 1) {
              // 视口经纬度粗筛（多拷贝时几何会平移，直接画全量，不省这点）
              const cw = p.w / 2 / scale;
              const ch = p.h / 2 / scale;
              const cx = lngToWorldX(p.center.lng, 0);
              const cy = latToWorldY(p.center.lat, 0);
              const west = worldXToLng(cx - cw, 0) - 2;
              const east = worldXToLng(cx + cw, 0) + 2;
              const north = worldYToLat(cy - ch, 0) + 2;
              const south = worldYToLat(cy + ch, 0) - 2;
              for (const u of a2.units) {
                const b = u.box;
                if (b[2] < west || b[0] > east || b[3] < south || b[1] > north) continue;
                ctx.stroke(u.path);
              }
            } else {
              ctx.stroke(a2.path);
            }
            ctx.restore();
          }
        }
        ctx.restore();
      }
      // 外国一级区中文注记（F5）：大范围先标国名，放大到一级区尺度才换成区名。
      // 与一级区内界同受「省」开关管，再受「省名」开关管。G1 起不是硬切：
      // 两个注记函数各自按 zoomTier 的 5.4–6.2 交接区间淡入淡出。
      if (p.labelsOn) {
        p.drawCountryLabels(ctx, countryZh(fc));
        if (fc1) p.drawForeignLabels(ctx, fc1.areas);
      }
    }
    if (p.scaleBarOn) p.drawScaleBar(ctx);
    p.reportTile(p.zoom, 1, 0);
    return;
  }
  // 不聚焦 或 聚焦中国 → 走常规流程（聚焦中国时不画世界其他国家）

  // 全国尺度下：主图裁到 17.5°N，南海诸岛交给右下角小图。
  // 不裁的话同一批岛礁会同时出现在主图和小图里，像重影。
  // 什么时候该有小图：画面足够宽（看得出是全国）且底边已经伸到南海纬度带。
  // 用 zoom 判断不行——A4 竖版图版的 zoom 比屏幕高，但画面同样是全国。
  const pxPerDeg = (256 * Math.pow(2, p.zoom)) / 360;
  const spanLng = p.w / pxPerDeg;
  const bottomLat = worldYToLat(latToWorldY(p.center.lat, 0) + p.h / 2 / Math.pow(2, p.zoom), 0);
  const showInset =
    p.insetOn &&
    !p.currentWorld &&
    spanLng > 45 &&
    spanLng < 120 && // 世界视角（跨度几百上千度）不裁，否则整条南半球被切掉
    bottomLat < 20 &&
    !fa && // 聚焦到省时不裁不出小图
    // 中国得真在画面里：跨 180° 后用最短差值判断，中心拖到太平洋时不出小图
    lngBoxVisible(p.center.lng, spanLng / 2, [
      o.boundsMain.minLng,
      o.boundsMain.minLat,
      o.boundsMain.maxLng,
      o.boundsMain.maxLat,
    ]);
  const cutY = oy + latToWorldY(17.5, 0) * scale;

  if (showInset) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, p.w, Math.max(0, Math.min(p.h, cutY)));
    ctx.clip();
  }

  // 详细度只控制界线：全关时陆地与地形仍要铺底
  const lv0 = p.levels;

  // 世界底：洲（陆地轮廓）与国（国界）。中国另有更精确的一套，画在它上面。
  // 不设 zoom 上限：z>7 原来整层关掉（默认放大只看中国，外国交给空白），
  // 2026-10-24 用户反馈外国深层缩放「渲染失效」——视口逐环裁剪让深层缩放
  // 只 trace 画得见的几环，10m 底图全程跟着画
  let frameLand: Path2D | null = null;
  if (!p.currentWorld && !fc) {
    if (!p.world && !p.worldLoading) p.ensureWorld();
    const wd = p.world;
    if (wd) {
      // 视口范围，用来裁剪 176 个国家（经度用最短差值，跨日界线的国家不误裁）
      const halfLng = p.w / 2 / pxPerDeg;
      const zs = Math.pow(2, p.zoom);
      const maxLat = worldYToLat(latToWorldY(p.center.lat, 0) - p.h / 2 / zs, 0);
      const minLat = worldYToLat(latToWorldY(p.center.lat, 0) + p.h / 2 / zs, 0);

      // 陆地不再整份 Path2D 每帧 fill（10m 全份 ~12 万点，光走路径就不够快）：
      // 用档位环按视口现场拼一条（可见环只有几千点），所有拷贝共用同一条
      // path——拷贝差异只是 ctx 平移，几何是同一份世界坐标
      const { rings: landRings, boxes: landBoxes } = p.landTier(wd);
      frameLand = new Path2D();
      if (landBoxes.length === landRings.length) {
        const pxPerDegEq = (256 * Math.pow(2, p.zoom)) / 360;
        for (let i = 0; i < landRings.length; i++) {
          const b = landBoxes[i] as [number, number, number, number];
          if (!lngBoxVisible(p.center.lng, halfLng, b)) continue;
          if (b[3] < minLat || b[1] > maxLat) continue;
          // 亚像素环跳过（同球面：两条边都不可见才跳，短边判会误杀细长岛）
          if (Math.max(b[2] - b[0], b[3] - b[1]) < 8) {
            const latEdge = Math.min(Math.abs(b[1]), Math.abs(b[3]));
            const cosMax = Math.max(0.25, Math.cos(Math.min(88, latEdge) * DEG));
            const pxLng = (b[2] - b[0]) * pxPerDegEq * cosMax;
            const pxLat = (b[3] - b[1]) * pxPerDegEq;
            if (Math.max(pxLng, pxLat) < 1.5) continue;
          }
          const ring = landRings[i];
          for (let j = 0; j * 2 < ring.length; j++) {
            const x = lngToWorldX(ring[j * 2], 0);
            // 南极环有真正的 ±90° 顶点，Mercator 会算出 ±Infinity（见 worldOutline.buildRings）
            const y = latToWorldY(Math.max(-89.9, Math.min(89.9, ring[j * 2 + 1])), 0);
            if (j === 0) frameLand.moveTo(x, y);
            else frameLand.lineTo(x, y);
          }
          frameLand.closePath();
        }
      } else {
        frameLand.addPath(wd.land);
      }

      for (const k of copies) {
        ctx.save();
        ctx.translate(ox + k * TILE * scale, oy);
        ctx.scale(scale, scale);
        ctx.lineJoin = "round";
        ctx.fillStyle = LAND;
        ctx.fill(frameLand, "evenodd");

        if (lv0.continent) {
          // 世界海岸白衬底 + 加粗（同球面）
          ctx.strokeStyle = HALO;
          ctx.lineWidth = 2.1 * p.unit / scale;
          ctx.stroke(frameLand);
          ctx.strokeStyle = COAST_WORLD;
          ctx.lineWidth = 1.2 * p.unit / scale;
          ctx.stroke(frameLand);
        }
        if (lv0.country) {
          ctx.strokeStyle = admin1Border(0.7);
          ctx.lineWidth = 1.3 * p.unit / scale;
          // F2 世界层 LOD（平面）：够宽的国家换 10m 抽稀 Path2D（现成的，几乎免费）。
          // 底图本身已是 10m 时补丁歇菜（与球面同一判据）
          const lodList = (wd.precision ?? 110) <= 10
            ? []
            : p.lodCountries("flat", p.center.lng, halfLng, pxPerDeg, (c) =>
                p.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
              );
          const lodNames = new Set(lodList.map((c) => c.name));
          for (const c of wd.countries) {
            if (lodNames.has(c.name)) continue;
            // 中国由下面 DataV 分支覆盖（与球面同一跳过理由）
            if (c.name === "China" && p.outline) continue;
            const [, b, , y2] = c.box;
            if (!lngBoxVisible(p.center.lng, halfLng, c.box)) continue;
            if (y2 < minLat || b > maxLat) continue;
            ctx.strokeStyle = HALO;
            ctx.lineWidth = 1.9 * p.unit / scale;
            ctx.stroke(c.path);
            ctx.strokeStyle = BORDER_ADMIN1;
            ctx.lineWidth = 1.3 * p.unit / scale;
            ctx.stroke(c.path);
          }
          for (const c of lodList) {
            ctx.fillStyle = LAND;
            ctx.fill(c.midPath, "evenodd");
            if (lv0.country) {
              ctx.strokeStyle = HALO;
              ctx.lineWidth = 1.9 * p.unit / scale;
              ctx.stroke(c.midPath);
              ctx.strokeStyle = admin1Border(0.7);
              ctx.lineWidth = 1.3 * p.unit / scale;
              ctx.stroke(c.midPath);
            }
          }
        }
        ctx.restore();
      }
    }
  }

  {
    // 陆地（中国轮廓更准，压在世界底上）
    for (const k of copies) {
      ctx.save();
      ctx.translate(ox + k * TILE * scale, oy);
      ctx.scale(scale, scale);
      ctx.lineJoin = "round";
      ctx.fillStyle = LAND;
      ctx.fill(o.all, "evenodd");
      ctx.restore();
    }
  }

  // 地形位图自己有羽化 alpha；平面模式再用矢量陆地裁一次，避免羽化铺到海上形成灰边。
  if (p.terrain) {
    const land = frameLand ?? o.all;
    if (copies.length === 1) {
      const base = ctx.getTransform();
      ctx.save();
      ctx.translate(ox + copies[0] * TILE * scale, oy);
      ctx.scale(scale, scale);
      ctx.clip(land, "evenodd");
      ctx.setTransform(base);
      drawTerrainLayers(ctx, p.terrain, { w: p.w, h: p.h, zoom: p.zoom, center: p.center });
      ctx.restore();
    } else {
      const landClip = new Path2D();
      for (const k of copies) {
        const matrix = new DOMMatrix();
        matrix.translateSelf(ox + k * TILE * scale, oy);
        matrix.scaleSelf(scale);
        landClip.addPath(land, matrix);
      }
      ctx.save();
      ctx.clip(landClip, "evenodd");
      drawTerrainLayers(ctx, p.terrain, { w: p.w, h: p.h, zoom: p.zoom, center: p.center });
      ctx.restore();
    }
  }

  // 历史政区：地形之上、经纬网与界线之下；裁在陆地里。
  // 填色与界线拆两遍，水系插在中间。
  if (p.history) {
    const base = ctx.getTransform();
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.clip(p.world?.land ?? o.all, "evenodd");
    ctx.setTransform(base);
    drawHistoryFillsFlat(ctx, p.history, { w: p.w, h: p.h, zoom: p.zoom, center: p.center });
    ctx.restore();
  }
  // 水系：历史填色之上、历史界线/边界与注记之下；矢量按屏幕重画，放大不糊
  if (p.water) drawWaterFlat(ctx, p.water, { w: p.w, h: p.h, zoom: p.zoom, center: p.center }, p.unit);
  if (p.history) {
    const base = ctx.getTransform();
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.clip(p.world?.land ?? o.all, "evenodd");
    ctx.setTransform(base);
    drawHistoryLinesFlat(ctx, p.history, { w: p.w, h: p.h, zoom: p.zoom, center: p.center }, p.unit);
    if (p.historyGhost?.length) {
      drawHistoryGhostFlat(
        ctx,
        p.historyGhost,
        { w: p.w, h: p.h, zoom: p.zoom, center: p.center },
        p.unit,
        p.historyGhostAlpha ?? 1
      );
    }
    drawHistoryAnnotationsFlat(
      ctx,
      p.history,
      { w: p.w, h: p.h, zoom: p.zoom, center: p.center },
      p.unit,
      p.historyMask ?? []
    );
    ctx.restore();
  }
  if (p.history) drawHistoryLegend(ctx, p.historyLegend ?? undefined, p.unit, p.w, p.h);

  if (p.graticuleOn) p.drawGraticule(ctx);

  // 边界：按「详细度」开关决定画哪几层
  for (const k of copies) {
    ctx.save();
    ctx.translate(ox + k * TILE * scale, oy);
    ctx.scale(scale, scale);
    ctx.lineJoin = "round";

    if (lv.admin1) {
      ctx.strokeStyle = BORDER_ADMIN1;
      ctx.lineWidth = 0.85 * p.unit / scale;
      // R5.1：合并成一条 Path2D（34 → 1 次 stroke），按 outline 对象缓存
      let merged = mergedProvincePaths.get(o);
      if (!merged) {
        merged = new Path2D();
        for (const prov of o.provinces) merged.addPath(prov.path);
        mergedProvincePaths.set(o, merged);
      }
      ctx.stroke(merged);
    }

    // 外国一级区界：不用手动聚焦——一国在画面上够大就自动画。
    // 门槛见 MIN_COUNTRY_PX：世界全景只有大国够格，放大后更多国家「长出来」。
    if (lv.admin1 && !fc && p.zoom <= 12) {
      if (!p.worldAdmin1 && !p.worldAdmin1Loading) p.ensureWorldAdmin1();
      if (p.worldAdmin1) {
        const halfLng = p.w / 2 / pxPerDeg;
        const list = visibleAdmin1Countries(p.worldAdmin1, "flat", {
          centerLng: p.center.lng,
          halfLng,
          zoom: p.zoom,
          pxPerDeg,
        });
        if (list.length) {
          ctx.strokeStyle = BORDER_ADMIN1;
          ctx.lineWidth = 0.85 * p.unit / scale;
          for (const c of list) ctx.stroke(c.path);
        }
      }
    }

    // 县级：按省分块 + 视口裁剪，只画看得见的省
    if (lv.admin3 && p.zoom >= 7.4 && !p.rotating) {
      if (!p.admin3 && !p.admin3Loading) p.ensureAdmin3();
      if (p.admin3) {
        const halfLng3 = p.w / 2 / pxPerDeg;
        const zs3 = Math.pow(2, p.zoom);
        const maxLat3 = worldYToLat(latToWorldY(p.center.lat, 0) - p.h / 2 / zs3, 0);
        const minLat3 = worldYToLat(latToWorldY(p.center.lat, 0) + p.h / 2 / zs3, 0);
        ctx.strokeStyle = admin1Border(0.18);
        ctx.lineWidth = 0.5 * p.unit / scale;
        for (const pr of p.admin3) {
          const [, b, , y2] = pr.box;
          if (!lngBoxVisible(p.center.lng, halfLng3, pr.box)) continue;
          if (y2 < minLat3 || b > maxLat3) continue;
          // 分层（对齐外国判宽那套）：省在画面上窄于 MIN_PROVINCE_PX，县界画了也是一团糊
          if ((pr.box[2] - pr.box[0]) * pxPerDeg < MIN_PROVINCE_PX) continue;
          ctx.stroke(pr.path);
        }
      }
    }

    // 市级：内置离线包；z<5.5 画了也是糊成一团，z≥9 让位给区县界
    if (lv.admin2 && p.zoom >= 5.5 && p.zoom < 9) {
      if (!p.admin2 && !p.admin2Loading) p.ensureAdmin2();
      if (p.admin2) {
        ctx.strokeStyle = BORDER_ADMIN2;
        ctx.lineWidth = 0.6 * p.unit / scale;
        ctx.stroke(p.admin2.path);
      }
    }

    // 海岸线：开「国」时加粗；只开「省」时细描（否则陆地悬空）；全关不画
    if (lv.country) {
      // 中国海岸：白衬底 3.4→2.6、线 1.7→1.5（R4.2 收敛）——
      // 强调靠颜色深浅，不靠粗细硬压；与外国海岸 1.0 在 1.0–1.5 汇合
      ctx.strokeStyle = HALO_SOLID;
      ctx.lineWidth = 2.6 * p.unit / scale;
      ctx.stroke(o.country);
      ctx.strokeStyle = COAST_CN;
      ctx.lineWidth = 1.5 * p.unit / scale;
      ctx.stroke(o.country);
    } else if (lv.admin1) {
      ctx.strokeStyle = "#a49b8b";
      ctx.lineWidth = 1.1 * p.unit / scale;
      ctx.stroke(o.country);
    }
    ctx.restore();
  }

  // 历史政区开启时收起现代国名/省名，避免「中国」等现代标签压住战国政权名。
  // G1 起国名与一级区名在 5.4–6.2 交叉淡入淡出，不再按 z6 硬切；各注记函数
  // 自己读 zoomTier 决定淡出/淡入，这里只管调用顺序（国名先占位）。
  // 现代国名 / 省名：历史年份拨到 1900 之后才放出来。
  // 古代没有「河北省」这种名字，硬叠上去会压住当时的政权名。
  const modernOk = !p.history || (p.historyYear ?? 0) >= MODERN_YEAR;
  if (p.labelsOn) {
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

  if (showInset) ctx.restore();

  // 比例尺在裁剪之外，否则会被一起裁掉；画了南海小图就让到右边，别和小图打架
  if (p.scaleBarOn) p.drawScaleBar(ctx, showInset);

  // 南海诸岛小图：主图裁掉的部分在这里完整出现（国标要求南海必须在图上）
  if (showInset && lv.country) drawSouthSeaInset(ctx, o, p.w, p.h);

  p.reportTile(p.zoom, 1, 0);
}
