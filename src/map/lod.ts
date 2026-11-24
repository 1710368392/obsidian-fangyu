/** 分层渲染（LOD）统一门槛 —— 中国与外国用同一套哲学。
 *
 *  设计原则（2026-10-24 定，对齐中国原有的分层设计）：
 *    ① **层级开关决定「画哪几类」**（洲/国/省/市/县），用户可关；
 *    ② **屏幕尺寸决定「这一类里画到多细」**（宽不过门槛的单元直接不画），不用再叠一层开关；
 *    ③ **缩放决定「这一级值不值得出现」**（市 5.5、县 7、10m 轮廓 4.5），
 *       避免在看不见细节的尺度上白烧像素；
 *    ④ **注记比线条更保守**（线条画了至少是纹理，字挤在一起就没法读）。
 *
 *  所有门槛的单位都是「投影到屏幕后的 CSS 像素」，与中国那套省名分层、
 *  MIN_COUNTRY_PX 判宽是同一个尺子。
 */

/** 外国：国家窄于这么多像素，不画它的一级区内部界（画了也是一团糊）。
 *  原来是 90，世界全景下够格的太少，欧亚非腹地一片空白；降到 60 后中等国家也长出来。 */
export const MIN_COUNTRY_PX = 60;

/** 外国：国家宽于这么多像素时，国土轮廓从 110m 环换成 10m 抽稀环。
 *  比 MIN_COUNTRY_PX（60）严得多——实测 60px 时 z4.6 一屏十几个国家全换上，
 *  帧时 16→37ms。150px 只放行「真的看得出海岸糙不糙」的那几个。 */
export const LOD_COUNTRY_PX = 150;

/** LOD 每帧最多 trace 多少点（按国家屏幕宽度从大到小累计）：点数预算的硬闸。
 *  实测 1 万点 ≈ +3ms；按「国家个数」限不住——俄罗斯一国就 1.2 万点，
 *  6 国上限下它一家就把预算吃光，真正在画面中央的日本反而挤不进来。 */
export const LOD_POINT_BUDGET = 12000;

/** 低于这个缩放不启用 10m 轮廓。
 *  为什么是 5.2：z4.6 那一档视野跨 106°，一屏有十几个国家「在画面里」，
 *  10m 环的点数预算被边缘国家吃光（实测 16.6→22.6ms），真正该细的反而挤不进来。
 *  z≥5.2 视野只跨 30–50°，候选 1–3 个，预算自然够；z<5.2 时 110m 的差别不到几像素。 */
export const ZOOM_LOD = 5.2;

/** 世界底图升级到 10m 的缩放门槛（回落再加 WORLD_HIRES_HYST 档滞回防抖）。
 *
 *  10m 数据修好抽稀（2026-10-24）后，屏幕在 z≥4.8 直接换 10m 底图（屏幕档
 *  landLod + 逐环视口裁剪），不再依赖「110m 打底 + midRings 补丁」——那套补丁
 *  有三个洞：俄罗斯主集群中心在屏外、韩国宽度不足 150px、中国压根不在 admin1
 *  数据里，用户截图里的三处坏岸全是这三个洞漏出来的 110m 弦。
 *  4.8 是「110m 的 2° 海岸弦 ≈ 15px、肉眼已明显」的档位；更低的缩放 110m 够用，
 *  10m 的内存与逐帧成本没必要付。 */
export const WORLD_HIRES_ZOOM = 4.8;
/** 降档滞回：缩回去 0.25 档才真回落 110m，防止门槛附近来回缩放反复换底图 */
export const WORLD_HIRES_HYST = 0.25;

/** 陆地屏幕档（landLod，RDP 0.035°）的上限缩放：z≥5.8 直接用全量 10m 环。
 *
 *  landLod 的 0.035° 抽稀在 z≥5.6 后开始肉眼可见（z6.5 时偏差 ~2.2px，长直海岸
 *  出现多边形棱角），而聚焦态用的是全量 10m——来回缩放会看到「精度跳变」。
 *  R5.3 预烘焙后投影便宜了一个量级，高缩放时视口内环少（逐环视口裁剪），
 *  全量环付得起：5.8 时全量档帧时与屏幕档相当，形状却是真海岸。 */
export const WORLD_LOD_MAX_ZOOM = 5.8;

/** 中国：省窄于这么多像素，不画它的市/县界（球面县界暂无数据，平面用）。 */
export const MIN_PROVINCE_PX = 90;

/** 国名注记：国家在画面上窄于这么多像素不标（比省名严——国名是最大一号字，
 *  一屏最多七八个，宁可少标也不挤） */
export const MIN_COUNTRY_LABEL_PX = 150;

/** 国名 → 一级区名的交接区间（G1，2026-11-23）。
 *
 *  原来是 z6 一刀切：国名整层消失、省名整层出现，中间没有过渡。
 *  现在两套注记在同一区间交叉淡入淡出：5.4 之前国名全显、一级区名全隐；
 *  5.4–6.2 两者按 smoothstep 互为补集；6.2 之后国名退场、一级区名接手。
 *  交接期间共用同一张占位表，后来的避开先来的，不会叠字。 */
export const LABEL_HANDOFF_FROM = 5.4;
export const LABEL_HANDOFF_TO = 6.2;

/** 中国区县名交接（G3）：省名 → 市名 → 区县名，逐档淡入淡出。
 *  外国没有区县级数据，仍停在 admin1；所以 `admin1Label` 本身不降，
 *  另给 `chinaAdmin1` 专门管中国省名的退场。 */
export const ADMIN2_LABEL_FROM = 6.8;
export const ADMIN2_LABEL_TO = 7.8;
export const ADMIN3_LABEL_FROM = 8.8;
export const ADMIN3_LABEL_TO = 9.8;

/** 统一缩放层级表：所有「这一档显示什么」的唯一出处（G1）。
 *
 *  以前阈值散在 lod / water / terrain / render 各处，改一档要顺着几个文件看；
 *  现在底图精度、注记交接、水系细节、地形区域层都从这里读。
 *  底图 110m/10m 的滞回单独走 landPrecision（它需要带上一次的状态）。 */
/** 历史年份拨到这一年之后，才允许现代国名 / 省名出现。
 *  古代没有「河北省」，硬叠上去只会压住当时的政权名（战国七雄、宋辽金…）。 */
export const MODERN_YEAR = 1900;

/** 名字档位：同一时刻只显示一级，避免两级名字各半透明地叠在一起（2026-11-24）。 */
export type LabelLevel = "ocean" | "continent" | "country" | "admin1" | "admin2" | "admin3";

interface LabelBand {
  level: LabelLevel;
  from: number;
  to: number;
}

/** 六档：板块（大洋）→ 大洲 → 国家 → 省 → 市 → 区县。
 *
 *  切点按「视野每档大约减半」定，不按行政区面积：
 *    z1–2.8  整球在画面里，只能容纳洋名
 *    z2.8–4.3 一个洲，标大洲名
 *    z4.3–5.9 一国或数国，标国名（中国全境 z4.6 落在这档）
 *    z5.9–7.5 一省，标省名（省视角 z7.2 落在这档）
 *    z7.5–9.2 一市
 *    z9.2+   区县
 */
const LABEL_BANDS: LabelBand[] = [
  { level: "ocean", from: 1.0, to: 2.8 },
  { level: "continent", from: 2.8, to: 4.3 },
  { level: "country", from: 4.3, to: 5.9 },
  { level: "admin1", from: 5.9, to: 7.5 },
  { level: "admin2", from: 7.5, to: 9.2 },
  { level: "admin3", from: 9.2, to: 14.0 },
];

/** 交班：旧名在边界前 0.15 档退完，新名在边界后 0.13 档才登场。
 *  中间留 0.02 档空窗——宁可短暂没有名字，也不让两级名字叠字。 */
const BAND_FADE_OUT = 0.15;
const BAND_FADE_IN = 0.13;

function bandAlpha(zoom: number, band: LabelBand): number {
  const first = band.from <= 1.001;
  const last = band.to >= 13.999;
  const inn = first ? 1 : ramp(band.from + 0.02, band.from + 0.02 + BAND_FADE_IN, zoom);
  const out = last ? 1 : 1 - ramp(band.to - BAND_FADE_OUT, band.to - 0.02, zoom);
  return Math.max(0, Math.min(1, inn * out));
}

/** 当前 zoom 落在哪一档（名字互斥的唯一判据）。 */
export function labelLevelAt(zoom: number): LabelLevel {
  for (const b of LABEL_BANDS) if (zoom < b.to) return b.level;
  return "admin3";
}

export interface ZoomTier {
  /** 国名注记不透明度 0–1（小国兜底的点/名同档） */
  countryLabel: number;
  /** 一级区名不透明度 0–1（中国省名 + 外国一级区名） */
  admin1Label: number;
  /** 中国省名自己的退场系数：档位互斥后恒为 1（保留字段避免调用点大改） */
  chinaAdmin1: number;
  /** 中国市名（地级）不透明度 */
  admin2Label: number;
  /** 中国区县名不透明度 */
  admin3Label: number;
  /** 大洋名不透明度（z1–2.8 那一档） */
  oceanLabel: number;
  /** 大洲名不透明度（z2.8–4.3 那一档） */
  continentLabel: number;
  /** 当前档位只显示这一级名字 */
  labelLevel: LabelLevel;
  /** 水系 scalerank 上限：越小越少，先粗后细 */
  waterRank: number;
  /** 地形区域细节层（非全球 wrap 层）的 alpha 系数 */
  terrainDetail: number;
}

function ramp(from: number, to: number, z: number): number {
  if (to === from) return z >= to ? 1 : 0;
  const t = Math.max(0, Math.min(1, (z - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** 地形细节层淡入：3.2 开始、4.4 全显（全球层不受它影响） */
export function terrainDetailAlpha(zoom: number): number {
  return ramp(3.2, 4.4, zoom);
}

/** 水系细节档：2.6 / 3.6 / 5.2 三档，与注记、底图同一张表 */
export function waterRankLimit(zoom: number): number {
  if (zoom < 2.6) return 2;
  if (zoom < 3.6) return 4;
  if (zoom < 5.2) return 7;
  return 10;
}

export function zoomTier(zoom: number): ZoomTier {
  const a = (level: LabelLevel): number => {
    const band = LABEL_BANDS.find((b) => b.level === level);
    return band ? bandAlpha(zoom, band) : 0;
  };
  return {
    countryLabel: a("country"),
    admin1Label: a("admin1"),
    // 档位互斥后省名不再需要「让位给市名」的额外系数
    chinaAdmin1: 1,
    admin2Label: a("admin2"),
    admin3Label: a("admin3"),
    oceanLabel: a("ocean"),
    continentLabel: a("continent"),
    labelLevel: labelLevelAt(zoom),
    waterRank: waterRankLimit(zoom),
    terrainDetail: terrainDetailAlpha(zoom),
  };
}

/** 世界底图屏幕精度：z≥4.8 换 10m；已经是 10m 时要缩到 4.55 以下才退回
 *  110m（滞回 0.25 档，防止门槛附近来回缩放反复换底图）。 */
export function landPrecision(zoom: number, current: 110 | 10): 110 | 10 {
  if (current === 10) return zoom >= WORLD_HIRES_ZOOM - WORLD_HIRES_HYST ? 10 : 110;
  return zoom >= WORLD_HIRES_ZOOM ? 10 : 110;
}

/** 环抽稀：按「离上一个保留点 ≥ eps 度（欧氏，经纬度近似）」保留顶点。
 *  用于把 10m 国界环压到约 1/3 点数（世界层逐帧 trace 的预算）。
 *  保首点与末点，闭合环不变形。 */
export function decimateRing(ring: number[], eps = 0.02): number[] {
  if (ring.length <= 4) return ring;
  const e2 = eps * eps;
  const out: number[] = [ring[0], ring[1]];
  let lx = ring[0];
  let ly = ring[1];
  for (let i = 2; i + 1 < ring.length; i += 2) {
    const dx = ring[i] - lx;
    const dy = ring[i + 1] - ly;
    if (dx * dx + dy * dy >= e2) {
      out.push(ring[i], ring[i + 1]);
      lx = ring[i];
      ly = ring[i + 1];
    }
  }
  const last = ring.length - 2;
  if (out[out.length - 2] !== ring[last] || out[out.length - 1] !== ring[last + 1]) {
    out.push(ring[last], ring[last + 1]);
  }
  return out;
}
