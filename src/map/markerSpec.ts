/** 一个标点从数据到像素的全部常量，集中在这一个文件里。
 *
 *  为什么要有这份清单：这些数散在 `marker.ts` / `marks.ts` 的字面量里时，
 *  「这个点为什么长这样」只能靠读代码逐行猜。收拢之后，问"一个标点的长相由
 *  哪些数决定"有一处可查，改任何一处也知道自己动的是全局观感。
 *
 *  这里**只放数与来历，不放逻辑**。逻辑仍在 `marker.ts`（画法）与
 *  `marks.ts`（装配与聚合）；灰影系数 `GHOST_ALPHA` 属于时间轨，留在 `mapView.ts`。
 */

/** 单个标记：半径、状态增幅、降级闸、图标尺寸下限、白盘、状态环 */
export const MARKER = {
  /** 半径 = radiusBase + radiusPerWeight × 权重，钳在 [radiusMin, radiusMax]。
   *  权重 ≥ 3.45 就顶到上限 12px——所以"权重"实际只有约 3.5 档有效。 */
  radiusBase: 4.4,
  radiusPerWeight: 2.2,
  radiusMin: 4.4,
  radiusMax: 12,
  /** 选中 / 拖动时半径先长这么多 px，再乘动画缩放（不是只加描边） */
  stateGrow: 3,

  /** α ≤ skipAlpha 干脆不画（R2.1：0.004 → 0.02，淡成 1% 的点本来就看不见） */
  skipAlpha: 0.02,
  /** α < degradeAlpha 且未选中未拖动 → 只画一个小实心圆，白盘/阴影/图标/光环/描边全省。
   *  R2.1 的"东部一团灰"就是这条治掉的；选中与拖动不降级，因为那是状态必须看得见。 */
  degradeAlpha: 0.28,
  degradeRatio: 0.55,

  /** 光环：aura 与 auraAlpha 双双过闸且未降级才画 */
  auraMin: 0.01,
  auraAlphaMin: 0.004,
  auraLineRatio: 0.2,
  auraLineMin: 0.9,

  /** 图标不再按半径设闸：低权重点也能有图标。白盘半径按 discRatio 自适应，
   *  但剪影字号有下限 iconMinGlyph，保证最小的点也看得见。 */
  iconMinGlyph: 10,
  /** 白底盘：半径 = max(r × discRatio, iconMinGlyph / glyphRatio)，
   *  实心剪影 = 盘半径 × glyphRatio（剪影会略微压出盘外） */
  discRatio: 1.42,
  discAlpha: 0.97,
  discShadow: "rgba(60,52,40,0.16)",
  discShadowBlur: 3,
  discShadowY: 0.8,
  discRingAlpha: 0.45,
  discRingWidth: 1,
  glyphRatio: 1.2,

  /** 没有图标时的实心形状：填充后同路径描白边 */
  plateStroke: "#ffffff",
  plateStrokeWidth: 2,
  dragStrokeWidth: 2.5,

  /** 选中 / 拖动的状态环：r + stateRingGap，同色半透明（不是蓝色） */
  stateRingGap: 7,
  stateRingAlpha: 0.5,
  stateRingWidth: 1.5,
  /** 拖动时整枚转蓝：图标、彩环、描边都用它 */
  dragColor: "#185FA5",

  /** 球面投影下标记整体缩一档（R6.5：球缘处一个点不该看着像一座城） */
  globeScale: 0.8,
} as const;

/** 涟漪：`存在` 起点后若干年内向外扩三圈。图版导出态不画（同年出图必须一样）。 */
export const RIPPLE = {
  /** 年龄窗口，单位是**世界年**，不是毫秒 */
  ageYears: 6,
  rings: 3,
  /** 第 k 圈延迟 k × spacingYears 年，整圈在 spanYears 年内跑完 */
  spacingYears: 0.55,
  spanYears: 3.2,
  /** 半径 = base + gapPx + t × (growPx + base × growPerBase) */
  gapPx: 3,
  growPx: 16,
  growPerBase: 1.6,
  alpha: 0.4,
  floorFresh: 0.35,
  freshGain: 0.65,
  width: 1.1,
  /** ⚠ 这里的 base 取 `样式.大小 ?? 层大小 ?? baseFallback`，**不吃权重**；
   *  而标记半径吃权重。所以大点和小点的涟漪起点相同——已知不一致，待拍。 */
  baseFallback: 6,
} as const;

/** 聚合气泡：按 `层级` 分段合并后的那枚。
 *  活泡的填充色与文字描边是**主题变量**（`palette.ts` 的 `HALO_BUBBLE` / `HALO_TEXT` /
 *  `BUBBLE_TEXT`），不在这里；这里只有不随主题变的死值。 */
export const BUBBLE = {
  /** 半径 = min(radiusMax, radiusMin + √存活数 × radiusSqrt) */
  radiusMin: 11,
  radiusSqrt: 3.2,
  radiusMax: 26,
  /** 计数只报**存活**成员数（α > aliveMin 算活）；全灭时才报总数 */
  aliveMin: 0.5,
  /** 整组淡到这个程度就不画泡了（与散点的 skipAlpha 不同档） */
  skipAlpha: 0.004,
  countFontMax: 12,
  countFontRatio: 0.92,
  /** 层没设 labelSize 时的段名字号 */
  labelFontDefault: 12,
  strokeWidthAlive: 1.2,
  strokeWidthDead: 1,
  strokeAlpha: 0.9,
  labelGap: 3,
  haloWidth: 3,
  deadFill: "rgba(150,148,142,0.25)",
  deadStroke: "rgba(150,148,142,0.5)",
  deadCount: "rgba(90,90,88,0.75)",
  deadLabel: "rgba(90,90,88,0.8)",
} as const;

/** 灰雾量化分桶（进截图 JSON 的 `markers.alphaHist`），早退之前先计数 */
export const ALPHA_BUCKETS = [0.02, 0.1, 0.28, 0.6, 0.9] as const;

/** 名字上图（2026-11-02 拍：A 散点态按权重 + B 聚合态破格，破格只给权重 3）。
 *
 *  这是**视图类**，不是长相——它说的是"这张图现在要让谁露名字"，
 *  所以不进笔记、不进层样式，只在状态章的「名字」开关下按权重自动分配。 */
export const LABEL = {
  /** 权重 ≥ mustWeight：必出（真挤不下才让位），**并且**在聚合态破格单独画点带名 */
  mustWeight: 3,
  /** 权重 ≥ tryWeight：参与避让，挤不下就安静消失 */
  tryWeight: 2,
  /** 正常名字的下限；低于它进入「灰影名字」档（2026-11-16 改拍：灰影点也要带名字） */
  minAlpha: 0.35,
  /** 灰影名字的生死线：有效透明度低于它才真的不画（点自己画到 skipAlpha 0.02） */
  ghostAlpha: 0.12,
  /** 灰影名字再压一档，明确比正常名字淡，免得灰影区堆成字墙 */
  ghostDim: 0.7,
  /** 播放中压暗一档（与底图注记的 dim 0.3 同档） */
  playDim: 0.35,
  /** 字号 = min(sizeMax, sizeBase + sizePerWeight × 权重)。权重 1 的点本来不配名字，
   *  只有选中/悬停时才画，那时用 sizeBase */
  sizeBase: 11,
  sizePerWeight: 0.6,
  sizeMax: 13,
  /** 点级手写字号的钳位区间（笔记 `样式:字号` / 图层「点名字号」） */
  sizeMinPoint: 8,
  sizeMaxPoint: 24,
  /** 名字与点（或图标白盘）外缘的间距 px */
  gap: 3,
  /** 候选锚位（对标 MapLibre `text-variable-anchor`）：右 → 左 → 下 → 上，取第一个不撞的 */
  anchors: ["right", "left", "bottom", "top"] as const,
  /** 占位矩形在文字外再扩这么多 px（对标 `text-padding`：名字之间要有呼吸，别字压字） */
  pad: 2,
  /** 离画面边缘不足这个数就换锚位，别留半截字 */
  edgePad: 6,
  /** 名字要让开的是**图标白盘**而不是光点。盘 = r × marker.discRatio，
   *  但注记侧不该再算一遍盘的几何（那又是一处独立入口），所以给固定余量。 */
  discSlack: 5,
  /** 主次靠浓度不靠字号：权重 3 与权重 2 各一档文字浓度 */
  alphaMust: 0.95,
  alphaTry: 0.82,
  /** 白色描边衬底宽度，与省名/气泡组名同一档 */
  haloWidth: 3,
} as const;

/** 权重（或层/笔记给的固定大小）→ 标记半径 px。
 *  `marker.ts` 画它，`overlay.ts` 与注记避让也量它——**一个公式一处写**，
 *  以前注记那边抄了一份 `clamp(4.4 + 2.2 × w, 4.4, 12)`，改这里就会两边对不上。 */
export function markerRadius(weight: number, size?: number): number {
  return size ?? Math.max(MARKER.radiusMin, Math.min(MARKER.radiusMax, MARKER.radiusBase + MARKER.radiusPerWeight * weight));
}

/** 绘制、命中与名字避让共用的标点几何：状态放大、球面缩放和图标白盘只算一次。 */
export function markerGeometry(
  weight: number,
  size?: number,
  scale = 1,
  stateGrow = 0,
  hoverGrow = 0,
  hasIcon = false
): { r: number; discR: number; outerR: number } {
  const r = (markerRadius(weight, size) + stateGrow + hoverGrow) * scale;
  const discR = hasIcon ? Math.max(r * MARKER.discRatio, MARKER.iconMinGlyph / MARKER.glyphRatio) : 0;
  return { r, discR, outerR: Math.max(r, discR) };
}

/** 本帧实际聚合档：播放、年份过滤和显式散点态一律返回 0。 */
export function markerTierFor(tier: number, playing: boolean, year: number | null): number {
  return tier > 0 && !playing && year == null ? tier : 0;
}

/** 权重 → 名字字号 px；`size` 给了就用它（钳在 [sizeMinPoint, sizeMaxPoint]）。 */
export function labelSize(weight: number, size?: number): number {
  if (size != null) return Math.max(LABEL.sizeMinPoint, Math.min(LABEL.sizeMaxPoint, size));
  return Math.min(LABEL.sizeMax, LABEL.sizeBase + LABEL.sizePerWeight * Math.max(1, weight));
}

/** 这个权重的点在聚合态要不要**破格**：不进气泡、单独画点并带名字。
 *  `marks.ts` 的分组与注记计划的候选集都调它，别各写一份 `>= 3`。 */
export function breaksOut(weight: number): boolean {
  return weight >= LABEL.mustWeight;
}

/** 交互反馈四档（2026-11-02 拍：可调档；图版导出态永远关）。
 *
 *  每档三个数，都是**加在算好的样式之上**的增量，不改长相本身：
 *  `grow` 悬停放大的 px · `press` 按下再多加的 px · `ring` 悬停环浓度系数。
 *  名字一律会出（`LABEL` 那套豁免），只有 `off` 档连悬停都不认。 */
export const FEEDBACK = {
  off: { grow: 0, press: 0, ring: 0 },
  subtle: { grow: 0.8, press: 1.6, ring: 0.35 },
  medium: { grow: 1.8, press: 3, ring: 0.6 },
  strong: { grow: 3, press: 4.5, ring: 0.9 },
} as const;

export type FeedbackLevel = keyof typeof FEEDBACK;

/** 反馈的渐变时长 ms：进快出慢（对标 MapLibre `feature-state` 的 transition 思路）。
 *  画布不吃 CSS 动效令牌，只能自己按帧推进度。 */
export const FEEDBACK_MS = { in: 120, out: 220 } as const;

/** 悬停环画在 r + stateRingGap × 这个比例处（比选中环更贴近点，才分得开两种状态） */
export const HOVER_RING_RATIO = 0.55;

/** 聚合态散开（spiderfy，2026-11-02 拍：点气泡把成员摊开成可点的一圈）。
 *  对标 Leaflet.markercluster 的 spiderfy：它解决的是「气泡把可点的东西吞了」。
 *  布局是一圈一圈的环带，不是螺线——环带好算、相邻两颗的间距有下限。 */
export const SPIDER = {
  /** 第一圈的半径 px。真机第一版给 30，摊开后第一圈的名字与气泡注记挤成一团，
   *  提到 40 才有"腿 + 名字"的呼吸 */
  ring0: 40,
  /** 每多一圈半径加这么多 px */
  ringGap: 26,
  /** 一圈最多几颗（超过就换下一圈）。8 颗时第一圈相邻两颗差 23px，
   *  再密就会互相压住——环带宁多一圈，不要点叠点。 */
  perRing: 8,
  /** 起始角：正上方，顺时针 */
  startAngle: -Math.PI / 2,
  /** 腿：从气泡中心到成员点的一条细线 */
  legAlpha: 0.3,
  legWidth: 1,
  /** 命中半径 = 点半径 + 这么多 px（散开的点比画布上的孤点更好点，给小一点） */
  hitPad: 11,
  /** 散开成员不超过这个数时全带名字；再多就只给权重够格的与悬停的那个，免得变成字墙 */
  nameCap: 8,
} as const;



