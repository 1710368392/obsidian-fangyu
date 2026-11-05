/** 演出画面特效的数据层：只把「当前故事谱面」翻译成屏幕特效计划。
 *
 *  - 不碰 Pixi、不碰 canvas：纯函数，可在测试/诊断里单独调用；
 *  - 只认故事 `轨道:` 里真实存在的标点 / 路线，不额外发明事件；
 *  - 事件时间全部是世界年，所以拖动时间轴、暂停、逐帧都得到同一套画面。 */

import type { FangyuRoute, Place } from "../index/placeIndex";
import type { RangeV1 } from "../core/schema/types";
import { effectiveRangeAt } from "../show/effectiveRange";

export type FxStyleKey = "inkFire" | "goldStone" | "river" | "cavalry";

export interface FxStyleSpec {
  key: FxStyleKey;
  name: string;
  en: string;
  /** 主色：朱砂 / 铜金 / 江水 / 赭石 */
  accent: string;
  /** 亮色：火星 / 金屑 / 浪花 / 尘光 */
  accent2: string;
  gold: string;
  water: string;
  ink: string;
  paper: string;
  seal: string;
  /** rgba 前缀，渲染器自己补 alpha 与 ")" */
  glow: string;
  haze: string;
}

export const FX_STYLES: Record<FxStyleKey, FxStyleSpec> = {
  inkFire: {
    key: "inkFire",
    name: "墨火",
    en: "INK & FIRE",
    accent: "#b13a2d",
    accent2: "#d58a4a",
    gold: "#b08a4f",
    water: "#5f7f87",
    ink: "#2a221b",
    paper: "#f1e6d2",
    seal: "#a8382c",
    glow: "rgba(220,90,40,",
    haze: "rgba(80,48,32,",
  },
  goldStone: {
    key: "goldStone",
    name: "金石",
    en: "GOLD & STONE",
    accent: "#7d5a2f",
    accent2: "#b8893e",
    gold: "#b58a45",
    water: "#7a8c88",
    ink: "#2c2924",
    paper: "#f1ece0",
    seal: "#6f4528",
    glow: "rgba(194,162,106,",
    haze: "rgba(92,76,54,",
  },
  river: {
    key: "river",
    name: "江河水师",
    en: "RIVERS & FLEETS",
    accent: "#3f7c88",
    accent2: "#8fb6b8",
    gold: "#9aa88d",
    water: "#3f7c88",
    ink: "#25343a",
    paper: "#edf0eb",
    seal: "#3d6470",
    glow: "rgba(98,168,172,",
    haze: "rgba(53,80,86,",
  },
  cavalry: {
    key: "cavalry",
    name: "铁骑尘土",
    en: "HORSES & DUST",
    accent: "#8a5a3b",
    accent2: "#c99a63",
    gold: "#b58a55",
    water: "#77856f",
    ink: "#30261d",
    paper: "#f2e7d2",
    seal: "#7f4c32",
    glow: "rgba(201,154,99,",
    haze: "rgba(95,70,44,",
  },
};

export type FxStyleChoice = FxStyleKey | "auto";
export const FX_STYLE_OPTIONS: Array<{ value: FxStyleChoice; label: string }> = [
  { value: "auto", label: "跟随故事自动" },
  { value: "inkFire", label: "墨火 · 战役 / 火攻" },
  { value: "goldStone", label: "金石 · 都邑 / 更替" },
  { value: "river", label: "江河水师 · 水战 / 航路" },
  { value: "cavalry", label: "铁骑尘土 · 北伐 / 奔袭" },
];

export type FxPlaceKind = "capital" | "battle" | "pass" | "city";
export type FxRouteKind = "army" | "navy" | "cavalry";
export type FxEventKind = "spawn" | "launch" | "clash";

export interface FxPlace {
  place: Place;
  kind: FxPlaceKind;
  color: number;
  /** 出现年；null = 没有年代，不做出生特效 */
  at: number | null;
}

export interface FxRoute {
  route: FangyuRoute;
  kind: FxRouteKind;
  color: number;
  width: number;
  start: number | null;
  end: number | null;
}

export interface FxEvent {
  /** 稳定键：同一份谱面重建后仍相同，用于粒子种子 */
  key: string;
  kind: FxEventKind;
  at: number;
  gLng: number;
  gLat: number;
  /** 0.4–1.5：影响环半径 / 粒子数 / 闪光强度 */
  strength: number;
  glyph: string;
  seed: number;
  /** 归属素材：行级隐藏 / 图层隐藏时事件一起消失 */
  placeId?: string;
  routePath?: string;
}

export interface FxPlan {
  id: string;
  storyPath: string;
  storyName: string;
  style: FxStyleKey;
  places: FxPlace[];
  routes: FxRoute[];
  events: FxEvent[];
  from: number;
  to: number;
}

export interface FxPlanInput {
  storyPath: string;
  storyName: string;
  range?: { start: number; end: number } | null;
  lanes: string[][];
  places: Place[];
  routes: FangyuRoute[];
  /** 本场片段覆盖（key → range）；缺省 = 全部跟随素材笔记 */
  ranges?: Record<string, RangeV1>;
  colorOfPlace: (p: Place) => string;
  colorOfRoute: (r: FangyuRoute) => string;
  styleOverride?: FxStyleChoice;
}

export function cssColorToInt(hex: string, fallback = 0xb13a2d): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return fallback;
  return parseInt(m[1], 16);
}

/** 仅在深色主题用它提亮文字 / 细线；色相不变。 */
export function lightenHex(hex: string, amount: number): string {
  const n = cssColorToInt(hex, 0xb13a2d);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const k = Math.max(0, Math.min(1, amount));
  const mix = (v: number) => Math.round(v + (255 - v) * k);
  return `#${((1 << 24) + (mix(r) << 16) + (mix(g) << 8) + mix(b)).toString(16).slice(1)}`;
}

function placeKindOf(p: Place): FxPlaceKind {
  const blob = `${p.layer ?? ""} ${p.icon ?? ""}`;
  if (/关|隘|pass|mountain|gate/i.test(blob)) return "pass";
  if (/战|役|battle|event|war|火/i.test(blob)) return "battle";
  if (/都|邑|城|京|capital|seat/i.test(blob)) return "capital";
  return "city";
}

export function routeKindOf(r: FangyuRoute): FxRouteKind {
  const sides = (r.engagements ?? []).flatMap((e) => e.sides);
  if (sides.some((s) => s.kind === "navy")) return "navy";
  if (sides.some((s) => s.kind === "cavalry")) return "cavalry";
  const blob = `${r.name} ${r.style ?? ""} ${r.brushId ?? ""} ${r.texture ?? ""}`;
  if (/水|江|河|湖|海|船|航|吴|水师|canal|navy|wake/i.test(blob)) return "navy";
  if (/骑|奔|袭|追|铁骑|sprint|cavalry|horse/i.test(blob)) return "cavalry";
  return "army";
}

/** 风格推断：故事名 + 实际路线/标点。匹配不到热门词就落回墨火。 */
export function inferFxStyle(
  storyName: string,
  routes: FangyuRoute[],
  places: Place[],
  override: FxStyleChoice = "auto"
): FxStyleKey {
  if (override && override !== "auto" && FX_STYLES[override]) return override;
  const score: Record<FxStyleKey, number> = {
    inkFire: 1,
    goldStone: 0,
    river: 0,
    cavalry: 0,
  };
  const name = storyName || "";
  // 名字是作者最强的意图；权重高于素材类型。
  // 「战 / 役」这种通用字只给一点点——不然《赤壁之战》会被「战」拉去墨火，
  // 反而盖过「赤壁」本应指向的江河水师。
  if (/赤壁|水战|水师|江|湖|海|船|吴|航/i.test(name)) score.river += 3;
  if (/官渡|乌巢|火|夜|黄巾|战|役|兵|乱/i.test(name)) score.inkFire += 1;
  if (/北伐|五丈原|祁山|街亭|关|山|铁骑|骑|奔|袭/i.test(name)) score.cavalry += 2.5;
  if (/归晋|受禅|称帝|都邑|陵|洛阳|长安|晋|魏|三分|更替/i.test(name)) score.goldStone += 2.5;

  for (const r of routes) {
    const kind = routeKindOf(r);
    if (kind === "navy") score.river += 0.8;
    else if (kind === "cavalry") score.cavalry += 0.8;
    else if (r.engagements?.length) score.inkFire += 0.45;
    if (/受禅|称帝|都邑|陵|礼/i.test(`${r.name} ${r.style}`)) score.goldStone += 0.6;
  }
  for (const p of places) {
    const k = placeKindOf(p);
    if (k === "battle") score.inkFire += 0.12;
    else if (k === "pass") score.cavalry += 0.12;
    else if (k === "capital") score.goldStone += 0.12;
  }
  let best: FxStyleKey = "inkFire";
  for (const k of Object.keys(score) as FxStyleKey[]) {
    if (score[k] > score[best] + 1e-9) best = k;
  }
  return best;
}

function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function inRange(y: number, a: number | null, b: number | null): boolean {
  if (!Number.isFinite(y)) return false;
  if (a != null && y < a - 1e-6) return false;
  if (b != null && y > b + 1e-6) return false;
  return true;
}

/** 故事谱面 → 特效计划。没有轨道 = 没有计划（浏览地图不会平白冒特效）。 */
export function buildFxPlan(input: FxPlanInput): FxPlan {
  const keys = new Set(input.lanes.flat());
  const placeByKey = new Map<string, Place>();
  for (const p of input.places) placeByKey.set("p:" + p.id, p);
  const routeByKey = new Map<string, FangyuRoute>();
  for (const r of input.routes) routeByKey.set("r:" + r.path, r);

  const places: FxPlace[] = [];
  for (const key of keys) {
    if (!key.startsWith("p:")) continue;
    const p = placeByKey.get(key);
    if (!p) continue;
    const eff = effectiveRangeAt(key, p, input.ranges);
    places.push({
      place: p,
      kind: placeKindOf(p),
      color: cssColorToInt(input.colorOfPlace(p)),
      at: eff.start != null && Number.isFinite(eff.start) ? eff.start : null,
    });
  }
  const routes: FxRoute[] = [];
  for (const key of keys) {
    if (!key.startsWith("r:")) continue;
    const r = routeByKey.get(key);
    if (!r) continue;
    const eff = effectiveRangeAt(key, r, input.ranges);
    routes.push({
      route: r,
      kind: routeKindOf(r),
      color: cssColorToInt(input.colorOfRoute(r)),
      width: Math.max(1, r.width || 2),
      start: eff.start != null && Number.isFinite(eff.start) ? eff.start : null,
      end: eff.end != null && Number.isFinite(eff.end) ? eff.end : null,
    });
  }

  // 时间范围：故事自己写了 `存在:` 就以它为准，不能被素材的绝对年代撑大——
  // 否则一条 184..280 的故事会把 -150 年的素材拉进时间域，开场就放一堆旧事件。
  const hasStoryRange = !!(input.range && Number.isFinite(input.range.start) && Number.isFinite(input.range.end));
  let from = hasStoryRange ? input.range!.start : Infinity;
  let to = hasStoryRange ? input.range!.end : -Infinity;
  if (!hasStoryRange) {
    for (const p of places) {
      if (p.at == null) continue;
      from = Math.min(from, p.at);
      to = Math.max(to, p.place.end ?? p.at);
    }
    for (const r of routes) {
      if (r.start == null) continue;
      from = Math.min(from, r.start);
      to = Math.max(to, r.end ?? r.start);
    }
  }
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(to > from)) {
    const texts = input.lanes.flat().filter((k) => k.startsWith("t:")).length;
    if (!texts || (!places.length && !routes.length)) {
      return {
        id: `${input.storyPath}|empty`,
        storyPath: input.storyPath,
        storyName: input.storyName,
        style: inferFxStyle(input.storyName, [], [], input.styleOverride),
        places: [],
        routes: [],
        events: [],
        from: 0,
        to: 0,
      };
    }
    from = Number.isFinite(from) ? from : 0;
    to = Number.isFinite(to) && to > from ? to : from + 1;
  }

  const events: FxEvent[] = [];
  const seen = new Set<string>();
  const push = (e: Omit<FxEvent, "key" | "seed">) => {
    if (!inRange(e.at, from, to)) return;
    const key = `${e.kind}:${e.at.toFixed(3)}:${e.gLng.toFixed(3)}:${e.gLat.toFixed(3)}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push({ ...e, key, seed: hashString(key) });
  };

  for (const p of places) {
    if (p.at == null) continue;
    const strength = p.kind === "battle" ? 0.85 : p.kind === "pass" ? 0.7 : p.kind === "capital" ? 0.65 : 0.5;
    push({
      kind: "spawn",
      at: p.at,
      gLng: p.place.gLng,
      gLat: p.place.gLat,
      strength,
      glyph: "",
      placeId: p.place.id,
    });
  }

  const style = inferFxStyle(input.storyName, routes.map((r) => r.route), places.map((p) => p.place), input.styleOverride);
  const fireStory = style === "inkFire" || /赤壁|火|乌巢|焚/i.test(input.storyName);

  for (const r of routes) {
    if (r.start == null) continue;
    const first = r.route.stops[0];
    if (first) {
      push({
        kind: "launch",
        at: r.start,
        gLng: first.gLng,
        gLat: first.gLat,
        strength: r.kind === "navy" ? 0.7 : 0.6,
        glyph: "",
        routePath: r.route.path,
      });
    }
    for (const eng of r.route.engagements ?? []) {
      const side = [...eng.sides].reverse().find((s) => s.path.length);
      const end = side?.path[side.path.length - 1];
      if (!end) continue;
      const glyph = fireStory ? "火" : r.kind === "navy" ? "潮" : r.kind === "cavalry" ? "突" : "破";
      push({
        kind: "clash",
        at: eng.clash,
        gLng: end.gLng,
        gLat: end.gLat,
        strength: Math.min(1.5, 0.9 + (eng.sides.length - 1) * 0.22),
        glyph,
        routePath: r.route.path,
      });
    }
  }

  events.sort((a, b) => a.at - b.at);
  // 同地同时的「出生 + 出发 + 会战」只留最强的一个：官渡和乌巢相距不到半度、
  // 又在同一年，三套光环叠在一起会变成一团糊住地图的同心圆。
  const priority: Record<FxEventKind, number> = { clash: 3, spawn: 2, launch: 1 };
  const merged: FxEvent[] = [];
  for (const e of events) {
    const near = merged.find(
      (m) => Math.abs(m.at - e.at) <= 0.35 && Math.abs(m.gLng - e.gLng) <= 0.75 && Math.abs(m.gLat - e.gLat) <= 0.75
    );
    if (!near) {
      merged.push({ ...e });
      continue;
    }
    if (priority[e.kind] > priority[near.kind]) {
      near.kind = e.kind;
      near.glyph = e.glyph;
      near.gLng = e.gLng;
      near.gLat = e.gLat;
      near.key = e.key;
      near.seed = e.seed;
      near.placeId = e.placeId;
      near.routePath = e.routePath;
    }
    near.strength = Math.min(1.5, Math.max(near.strength, e.strength) * 1.04);
  }
  events.length = 0;
  events.push(...merged);

  const laneSig = input.lanes
    .map((lane) => lane.join(","))
    .join("|");
  const rangeSig = input.ranges
    ? Object.keys(input.ranges)
        .sort()
        .map((k) => `${k}:${input.ranges![k].start ?? ""}-${input.ranges![k].end ?? ""}`)
        .join(",")
    : "";
  return {
    id: `${input.storyPath}|${style}|${laneSig}|${rangeSig}`,
    storyPath: input.storyPath,
    storyName: input.storyName,
    style,
    places,
    routes,
    events,
    from,
    to,
  };
}
