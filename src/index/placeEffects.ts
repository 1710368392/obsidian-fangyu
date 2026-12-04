/** 标点特效子层的纯逻辑（2026-12-04 用户选 A）。
 *
 *  「特效」是点的子元素：像骨架的皮肤 / 动画一样挂在点上，有 id、开关、时间窗和参数。
 *  它不是演出素材，不进轨道；演出片段的关键帧仍然优先。
 *
 *  通道规则：appear / vanish → presence；pulse / flash → emphasis；
 *  motion（位移/缩放/错峰）→ presence 参数叠加。同通道同时只有一条生效，
 *  按列表顺序后写的覆盖先写的（用户可以用排序表达优先级）。
 */
import type { Place } from "./placeIndex";
import type { PlaceEffect, PlaceFx } from "../core/scene/types";
import { parseYearToken } from "../core/geo/year";
import { numOr, toStr } from "../core/util/str";

/** frontmatter `特效:` 列表的中文键。新字段不认英文别名（C3 口径）。 */
const F = {
  id: ["标识"], name: ["名称"], on: ["开"], prim: ["原语"],
  start: ["起"], end: ["止"], dur: ["时长"], delay: ["延迟"], ease: ["缓动"],
  aura: ["光环"], times: ["次数"], period: ["周期"], lift: ["位移"],
  scale: ["缩放"], stagger: ["错峰"],
} as const;

function pickField(o: Record<string, any>, keys: readonly string[]): any {
  for (const k of keys) {
    if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  }
  return undefined;
}

/** 解析 `特效:` 列表。坏项跳过；id 重复时按序号兜底，保证同一点内唯一。 */
export function parsePlaceEffects(v: any): PlaceEffect[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PlaceEffect[] = [];
  const seen = new Set<string>();
  v.forEach((raw, i) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const o = raw as Record<string, any>;
    const idRaw = toStr(pickField(o, F.id)).trim() || `fx${i + 1}`;
    const id = seen.has(idRaw) ? `${idRaw}_${i + 1}` : idRaw;
    seen.add(id);
    const onRaw = pickField(o, F.on);
    const on = onRaw === undefined ? undefined
      : onRaw === false || /^(关|否|false|off)$/i.test(String(onRaw)) ? false
      : onRaw === true || /^(开|是|true|on)$/i.test(String(onRaw)) ? true
      : undefined;
    const e: PlaceEffect = {
      id,
      name: toStr(pickField(o, F.name)).trim() || undefined,
      on,
      prim: toStr(pickField(o, F.prim)).trim().toLowerCase() || undefined,
      start: parseYearToken(toStr(pickField(o, F.start))),
      end: parseYearToken(toStr(pickField(o, F.end)), true),
    };
    const nums: Array<[keyof PlaceEffect, readonly string[]]> = [
      ["dur", F.dur], ["delay", F.delay], ["aura", F.aura], ["times", F.times],
      ["period", F.period], ["lift", F.lift], ["scale", F.scale], ["stagger", F.stagger],
    ];
    for (const [key, keys] of nums) {
      const n = numOr(pickField(o, keys));
      if (n !== undefined) (e as any)[key] = n;
    }
    const ease = toStr(pickField(o, F.ease)).trim();
    if (ease) e.ease = ease;
    out.push(e);
  });
  return out.length ? out : undefined;
}

/** 效果列表 → frontmatter `特效:` 的块行（写回用 setFieldBlock，保留 YAML 列表形态）。 */
export function effectFieldLines(effects: PlaceEffect[]): string[] {
  if (!effects.length) return [];
  const lines: string[] = [];
  const num = (k: string, v: unknown) => { if (typeof v === "number" && isFinite(v)) lines.push(`    ${k}: ${v}`); };
  effects.forEach((e) => {
    lines.push(`  - 标识: ${e.id}`);
    if (e.name) lines.push(`    名称: ${e.name}`);
    if (e.on === false) lines.push(`    开: false`);
    if (e.prim) lines.push(`    原语: ${e.prim}`);
    if (e.start != null) lines.push(`    起: ${e.start}`);
    if (e.end != null) lines.push(`    止: ${e.end}`);
    if (e.ease) lines.push(`    缓动: ${e.ease}`);
    num("时长", e.dur); num("延迟", e.delay); num("光环", e.aura);
    num("次数", e.times); num("周期", e.period); num("位移", e.lift);
    num("缩放", e.scale); num("错峰", e.stagger);
  });
  return lines;
}


export type EffectChannel = "presence" | "emphasis" | "motion";

export function effectChannelOf(e: PlaceEffect): EffectChannel {
  const p = (e.prim || "").toLowerCase();
  if (p === "pulse" || p === "flash") return "emphasis";
  if (p === "motion") return "motion";
  return "presence";
}

/** 某年是否落在特效窗口里；年份未定 = 不筛（让 NULL 年视图按列表顺序取一条）。 */
export function effectActiveAt(e: PlaceEffect, year: number | null | undefined): boolean {
  if (e.on === false) return false;
  if (year == null || !isFinite(year)) return true;
  if (e.start != null && year < e.start) return false;
  if (e.end != null && year > e.end) return false;
  return true;
}

/** 取某通道当前生效的一条：列表里**最后一条**命中的赢。 */
export function activeEffectOf(
  effects: PlaceEffect[] | undefined,
  channel: EffectChannel,
  year: number | null | undefined
): PlaceEffect | undefined {
  if (!effects?.length) return undefined;
  let hit: PlaceEffect | undefined;
  for (const e of effects) {
    if (effectChannelOf(e) !== channel || !effectActiveAt(e, year)) continue;
    hit = e;
  }
  return hit;
}

/** 把旧 `动效:` 无损转成一条「全时段」效果；只用于没有显式 `特效:` 的老笔记。 */
export function legacyEffectOf(fx: PlaceFx | undefined, id = "legacy"): PlaceEffect | undefined {
  if (!fx) return undefined;
  return {
    id,
    on: true,
    prim: fx.prim,
    start: null,
    end: null,
    dur: fx.dur, delay: fx.delay, ease: fx.ease, aura: fx.aura,
    times: fx.times, period: fx.period, lift: fx.lift, scale: fx.scale, stagger: fx.stagger,
  };
}

/** 运行时取一个点的特效列表：显式写了就用显式；否则把旧 `动效:` 当成一条全时段效果。 */
export function effectsOfPlace(p: Pick<Place, "effects" | "fx">): PlaceEffect[] {
  if (p.effects?.length) return p.effects;
  const legacy = legacyEffectOf(p.fx);
  return legacy ? [legacy] : [];
}

/** 效果 → 旧 PlaceFx 形状，供现有动画轨道消费。 */
export function fxOfEffect(e: PlaceEffect | undefined): PlaceFx | undefined {
  if (!e) return undefined;
  return {
    prim: e.prim, dur: e.dur, delay: e.delay, ease: e.ease, aura: e.aura,
    times: e.times, period: e.period, lift: e.lift, scale: e.scale, stagger: e.stagger,
  };
}
