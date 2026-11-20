/** 演出模板：把“先讲故事”的第一版铺出来。
 *
 *  输出只是普通的 `文字:` / `运镜:` / `轨道:` / `调度:` 值，建完就能在演出台里改；
 *  模板不是新格式，也不碰文件。与预置包一样，风格值就是 `画面:` / `声场:` 已认识的五套。
 */

import type { CameraClip, CameraView, StoryLook, StorySchedule, StorySound, TextMaterial } from "../core/scene/types";
import type { FangyuRoute, Place } from "../index/placeIndex";
import { overlapsRange } from "./storyboard";

export type ShowTemplateId = "blank" | "battle" | "river" | "capital" | "march";

export interface ShowTemplateInfo {
  id: ShowTemplateId;
  name: string;
  kicker: string;
  body: string;
  look: StoryLook;
  sound: StorySound;
  /** 目标片长（秒）：只在非空白模板里用来推 1 秒 = N 年 */
  targetSec: number;
}

export const SHOW_TEMPLATES: ShowTemplateInfo[] = [
  {
    id: "blank",
    name: "空白",
    kicker: "从一张空谱面开始",
    body: "只建故事与年份；文字、运镜、轨道自己搭。",
    look: "auto",
    sound: "auto",
    targetSec: 0,
  },
  {
    id: "battle",
    name: "战役",
    kicker: "点出现 → 路线推进 → 会战 → 收束",
    body: "墨火画面 + 火声场；4 条文字、1 段推进运镜。",
    look: "inkFire",
    sound: "fire",
    targetSec: 36,
  },
  {
    id: "river",
    name: "水战",
    kicker: "水师集结 → 江面接战 → 火攻",
    body: "江河水师画面 + 河声场；横扫镜头与 4 条文字。",
    look: "river",
    sound: "river",
    targetSec: 32,
  },
  {
    id: "capital",
    name: "都邑 · 政权更替",
    kicker: "定都 → 更替 → 新秩序",
    body: "金石画面 + 石声场；慢镜推进与 3 条文字。",
    look: "goldStone",
    sound: "stone",
    targetSec: 28,
  },
  {
    id: "march",
    name: "北伐 · 行军",
    kicker: "出师 → 长线行军 → 受阻 → 班师",
    body: "铁骑尘土画面 + 风声场；长线扫过与 4 条文字。",
    look: "cavalry",
    sound: "wind",
    targetSec: 40,
  },
];

const INFO = new Map<ShowTemplateId, ShowTemplateInfo>(SHOW_TEMPLATES.map((t) => [t.id, t]));

export function templateInfo(id: ShowTemplateId): ShowTemplateInfo {
  return INFO.get(id) ?? SHOW_TEMPLATES[0];
}

export interface TemplateInput {
  id: ShowTemplateId;
  start: number;
  end: number;
  places: Place[];
  routes: FangyuRoute[];
}

export interface TemplateOutput {
  texts: TextMaterial[];
  cameras: CameraClip[];
  lanes: string[][];
  schedule: StorySchedule | null;
  timebase: number;
  look: StoryLook;
  sound: StorySound;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** 笔记标题常带 “02-长安” 这种编号；进字幕时只留地名。 */
const cleanName = (s: unknown): string =>
  String(s ?? "")
    .replace(/^\s*\d+\s*[-–—·.、_]\s*/, "")
    .trim();

interface Beat {
  f0: number;
  f1: number;
  text: string;
}

/** 素材与故事年段的贴合度：占自身存在区间的比例（0–1）。
 *  与故事同长的事件点最贴合；横跨几百年的地点分数低，默认勾选时排后面。 */
function relevanceOf(item: { start: number | null | undefined; end: number | null | undefined }, start: number, end: number): number {
  const s = item.start;
  if (s == null || !Number.isFinite(s)) return -1;
  const e = item.end == null || !Number.isFinite(item.end) ? s : item.end;
  if (e < start || s > end) return -1;
  if (e - s < 1e-6) return 1;
  const overlap = Math.max(0, Math.min(e, end) - Math.max(s, start));
  return overlap / (e - s);
}

function primaryOf<T extends { start: number | null | undefined; end: number | null | undefined }>(
  arr: T[],
  start: number,
  end: number
): T | undefined {
  return arr
    .slice()
    .sort((a, b) => relevanceOf(b, start, end) - relevanceOf(a, start, end) || (a.start ?? 1e9) - (b.start ?? 1e9))[0];
}

function latestOf<T extends { start: number | null | undefined }>(arr: T[]): T | undefined {
  const list = arr.filter((x) => x.start != null).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return list[list.length - 1];
}

function beatsFor(id: ShowTemplateId, start: number, end: number, places: Place[], routes: FangyuRoute[]): Beat[] {
  const p0 = primaryOf(places, start, end) ?? places[0];
  const latest = latestOf(places) ?? p0;
  const pLast = latest && latest.id !== p0?.id ? latest : null;
  const r0 = primaryOf(routes, start, end) ?? routes[0];
  const p0Name = cleanName(p0?.label || p0?.title);
  const pLastName = cleanName(pLast?.label || pLast?.title);
  const r0Name = cleanName(r0?.name);
  const range4: Array<[number, number]> = [
    [0, 0.18],
    [0.18, 0.55],
    [0.55, 0.82],
    [0.82, 1],
  ];
  const range3: Array<[number, number]> = [
    [0, 0.28],
    [0.28, 0.72],
    [0.72, 1],
  ];
  if (id === "battle") {
    return [
      { f0: range4[0][0], f1: range4[0][1], text: p0Name ? `${p0Name} · 战云压境` : "战云压境" },
      { f0: range4[1][0], f1: range4[1][1], text: r0Name ? `${r0Name} · 推进` : "主力推进" },
      { f0: range4[2][0], f1: range4[2][1], text: pLastName ? `${pLastName} · 决战` : "决战" },
      { f0: range4[3][0], f1: range4[3][1], text: "战局收束" },
    ];
  }
  if (id === "river") {
    return [
      { f0: range4[0][0], f1: range4[0][1], text: "水师集结" },
      { f0: range4[1][0], f1: range4[1][1], text: r0Name ? `${r0Name} · 江面推进` : "江面推进" },
      { f0: range4[2][0], f1: range4[2][1], text: pLastName ? `${pLastName} · 火攻` : "火攻" },
      { f0: range4[3][0], f1: range4[3][1], text: "江面归于平静" },
    ];
  }
  if (id === "capital") {
    return [
      { f0: range3[0][0], f1: range3[0][1], text: p0Name ? `${p0Name} · 定都` : "定都" },
      { f0: range3[1][0], f1: range3[1][1], text: "政权更替" },
      { f0: range3[2][0], f1: range3[2][1], text: "新秩序" },
    ];
  }
  return [
    { f0: range4[0][0], f1: range4[0][1], text: "出师" },
    { f0: range4[1][0], f1: range4[1][1], text: r0Name ? `${r0Name} · 长线行军` : "长线行军" },
    { f0: range4[2][0], f1: range4[2][1], text: pLastName ? `${pLastName} · 受阻` : "受阻" },
    { f0: range4[3][0], f1: range4[3][1], text: "班师" },
  ];
}

function buildTexts(id: ShowTemplateId, start: number, end: number, places: Place[], routes: FangyuRoute[]): TextMaterial[] {
  const span = Math.max(1e-6, end - start);
  const enter: TextMaterial["enter"] =
    id === "battle" ? "grow" : id === "capital" ? "fade" : "slide";
  return beatsFor(id, start, end, places, routes).map((b, i) => {
    const from = round2(start + span * b.f0);
    const to = round2(start + span * b.f1);
    return {
      id: `tp${i + 1}`,
      text: b.text,
      from,
      to: Math.max(from + 0.1, to),
      space: "screen",
      x: 0.5,
      y: i % 2 === 0 ? 0.78 : 0.84,
      size: 1.15,
      align: "center",
      enter,
    };
  });
}

function pointsOf(places: Place[], routes: FangyuRoute[]): Array<{ lat: number; lng: number }> {
  const out: Array<{ lat: number; lng: number }> = [];
  const push = (lat: unknown, lng: unknown) => {
    const a = Number(lat);
    const b = Number(lng);
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 85 && Math.abs(b) <= 180) out.push({ lat: a, lng: b });
  };
  for (const p of places) push(p.gLat ?? p.lat, p.gLng ?? p.lng);
  for (const r of routes) for (const s of r.stops ?? []) push(s.gLat, s.gLng);
  return out;
}

function viewFor(center: { lat: number; lng: number }, zoom: number): CameraView {
  return { lat: round3(clamp(center.lat, -85, 85)), lng: round3(clamp(center.lng, -180, 180)), zoom: round3(clamp(zoom, 1, 18)) };
}

function buildCamera(id: ShowTemplateId, start: number, end: number, places: Place[], routes: FangyuRoute[]): CameraClip[] {
  const pts = pointsOf(places, routes);
  if (!pts.length) return [];
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const center = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs));
  const wide = span > 30 ? 3.2 : span > 15 ? 4.2 : span > 6 ? 5.2 : span > 2 ? 6.4 : 7.6;
  const tight = clamp(wide + (id === "capital" ? 1.6 : id === "march" ? 0.5 : 0.9), 4, 9);
  const primary = primaryOf(places, start, end);
  const latest = latestOf(places);
  const focus = id === "capital" ? primary : latest ?? primary;
  const lastRouteStop = routes[routes.length - 1]?.stops?.slice(-1)[0];
  const endCenter = focus
    ? { lat: Number(focus.gLat ?? focus.lat), lng: Number(focus.gLng ?? focus.lng) }
    : lastRouteStop
    ? { lat: Number(lastRouteStop.gLat), lng: Number(lastRouteStop.gLng) }
    : center;
  const name =
    id === "river" ? "江面横扫" : id === "capital" ? "慢镜推进" : id === "march" ? "行军跟随" : "开场推进";
  return [
    {
      id: "cam1",
      name,
      from: round2(start),
      to: round2(end),
      start: viewFor(center, wide),
      end: viewFor(Number.isFinite(endCenter.lat) ? endCenter : center, tight),
      ease: "inOut",
    },
  ];
}

function buildLanes(texts: TextMaterial[], cameras: CameraClip[], places: Place[], routes: FangyuRoute[]): string[][] {
  const textKeys = texts.map((t) => `t:${t.id}`);
  const lanes: string[][] = [];
  if (textKeys.length) lanes.push(textKeys.slice(0, Math.ceil(textKeys.length / 2)));
  if (textKeys.length > Math.ceil(textKeys.length / 2)) lanes.push(textKeys.slice(Math.ceil(textKeys.length / 2)));
  if (routes.length) lanes.push(routes.map((r) => `r:${r.path}`));
  if (places.length) lanes.push(places.map((p) => `p:${p.id}`));
  if (cameras.length) lanes.push(cameras.map((c) => `c:${c.id}`));
  return lanes.filter((l) => l.length > 0);
}

function buildSchedule(places: Place[], routes: FangyuRoute[]): StorySchedule | null {
  const layers = Array.from(
    new Set([...places.map((p) => p.layer), ...routes.map((r) => r.layer)].filter((x): x is string => !!x))
  );
  return layers.length ? { layers } : null;
}

/** 从故事跨度推一个“看起来像成片”的时基：非空白模板按目标秒数折算。 */
export function suggestTimebase(id: ShowTemplateId, start: number, end: number): number {
  const info = templateInfo(id);
  const span = Math.max(1e-6, Math.abs(end - start));
  if (id === "blank" || info.targetSec <= 0) return 6;
  return Math.round(clamp(span / info.targetSec, 0.1, 40) * 100) / 100;
}

/** 新建向导的默认勾选：只挑与故事年段相交的素材，最多 6 个标点 / 3 条路线。
 *  没有相交素材就留空——宁可让用户自己勾，也不把几百年后的地点塞进第一版。 */
export function pickTemplateMaterials(
  places: Place[],
  routes: FangyuRoute[],
  start: number,
  end: number
): { places: Place[]; routes: FangyuRoute[] } {
  const ps = places
    .filter((p) => overlapsRange(p.start, p.end, start, end))
    .sort(
      (a, b) =>
        relevanceOf(b, start, end) - relevanceOf(a, start, end) ||
        (a.start ?? 1e9) - (b.start ?? 1e9) ||
        (a.label || a.title).localeCompare(b.label || b.title)
    )
    .slice(0, 6);
  const rs = routes
    .filter((r) => overlapsRange(r.start, r.end, start, end))
    .sort(
      (a, b) =>
        relevanceOf(b, start, end) - relevanceOf(a, start, end) ||
        (a.start ?? 1e9) - (b.start ?? 1e9) ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 3);
  return { places: ps, routes: rs };
}

/** 建一场演出的“第一版”。空白模板只给时间范围与默认时基。 */
export function buildShowTemplate(input: TemplateInput): TemplateOutput {
  const info = templateInfo(input.id);
  const start = Math.min(input.start, input.end);
  const end = Math.max(input.start, input.end);
  const timebase = suggestTimebase(input.id, start, end);
  const base: TemplateOutput = {
    texts: [],
    cameras: [],
    lanes: [],
    schedule: null,
    timebase,
    look: info.look,
    sound: info.sound,
  };
  if (input.id === "blank") return base;
  const places = input.places.slice();
  const routes = input.routes.slice();
  const texts = buildTexts(input.id, start, end, places, routes);
  const cameras = buildCamera(input.id, start, end, places, routes);
  return {
    ...base,
    texts,
    cameras,
    lanes: buildLanes(texts, cameras, places, routes),
    schedule: buildSchedule(places, routes),
  };
}
