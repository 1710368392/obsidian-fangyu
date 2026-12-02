/** 骨架作为演出素材：键、行信息与“本场是否接管”的判定。
 *
 *  数据形状：骨架本身仍存在图志的 routeStudios 里，演出只记 `sk:<骨架 id>` 这一条引用；
 *  皮肤层 / 动画以后按 `skin:` / `anim:` 继续拆，先打通骨架这一层。
 */

import {
  skeletonYearWindow, type RouteAnimClip, type RouteSkeleton, type RouteSkinLayer,
  type RouteStudioData, type YearRange,
} from "./routeStudioModel";

export const SKELETON_KEY_PREFIX = "sk:";
export const SKIN_KEY_PREFIX = "skin:";
export const ANIM_KEY_PREFIX = "anim:";

export function skeletonKey(id: string): string {
  return SKELETON_KEY_PREFIX + id;
}

export function isSkeletonKey(key: string): boolean {
  return key.startsWith(SKELETON_KEY_PREFIX);
}

export function skeletonIdOf(key: string): string {
  return isSkeletonKey(key) ? key.slice(SKELETON_KEY_PREFIX.length) : "";
}

export function skinKey(skeletonId: string, layerId: string): string {
  return `${SKIN_KEY_PREFIX}${skeletonId}:${layerId}`;
}

export function animKey(skeletonId: string, clipId: string): string {
  return `${ANIM_KEY_PREFIX}${skeletonId}:${clipId}`;
}

export interface RouteMaterialKey {
  kind: "skeleton" | "skin" | "anim";
  skeletonId: string;
  childId?: string;
}

/** `sk:x` / `skin:x:y` / `anim:x:y`。子 id 里即使再带冒号也不丢。 */
export function parseRouteMaterialKey(key: string): RouteMaterialKey | null {
  if (key.startsWith(SKELETON_KEY_PREFIX)) {
    const id = key.slice(SKELETON_KEY_PREFIX.length);
    return id ? { kind: "skeleton", skeletonId: id } : null;
  }
  for (const [prefix, kind] of [[SKIN_KEY_PREFIX, "skin"], [ANIM_KEY_PREFIX, "anim"]] as const) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const cut = rest.indexOf(":");
    if (cut <= 0) return null;
    return { kind, skeletonId: rest.slice(0, cut), childId: rest.slice(cut + 1) };
  }
  return null;
}

/** 某条骨架现在应该画什么：独立素材各画各的；只加了骨架就按“整条线”画。 */
export interface RouteMaterialVisibility {
  draw: boolean;
  skeleton: boolean;
  skins: RouteSkinLayer[];
  anims: RouteAnimClip[];
}

export function routeMaterialVisibility(
  studio: RouteStudioData,
  sk: RouteSkeleton,
  hold: { keys: Set<string>; hidden: Set<string> } | null
): RouteMaterialVisibility {
  const skins = studio.skins[sk.id] ?? [];
  const anims = studio.anims[sk.id] ?? [];
  if (!hold) return { draw: true, skeleton: true, skins, anims };

  const selfKey = skeletonKey(sk.id);
  const skinOn = (l: RouteSkinLayer) => hold.keys.has(skinKey(sk.id, l.id)) && !hold.hidden.has(skinKey(sk.id, l.id));
  const animOn = (a: RouteAnimClip) => hold.keys.has(animKey(sk.id, a.id)) && !hold.hidden.has(animKey(sk.id, a.id));
  const anySkin = skins.some((l) => hold.keys.has(skinKey(sk.id, l.id)));
  const anyAnim = anims.some((a) => hold.keys.has(animKey(sk.id, a.id)));
  const skeletonOn = hold.keys.has(selfKey) && !hold.hidden.has(selfKey);

  // 皮肤：单独加过就只画加进来的；只加了骨架就整条线一起画
  const visibleSkins = anySkin ? skins.filter(skinOn) : skeletonOn ? skins : [];
  // 动画：单独加过就只播加进来的；只加了骨架就沿用整条骨架的动画
  const visibleAnims = anyAnim ? anims.filter(animOn) : skeletonOn ? anims : [];
  return {
    draw: skeletonOn || visibleSkins.length > 0 || visibleAnims.length > 0,
    skeleton: skeletonOn,
    skins: visibleSkins,
    anims: visibleAnims,
  };
}

/** 骨架 / 皮肤 / 动画的全部键（给“全部加入本场”用）。 */
export function routeMaterialKeysOf(studio: RouteStudioData, sk: RouteSkeleton): string[] {
  return [
    skeletonKey(sk.id),
    ...(studio.skins[sk.id] ?? []).map((l) => skinKey(sk.id, l.id)),
    ...(studio.anims[sk.id] ?? []).map((a) => animKey(sk.id, a.id)),
  ];
}

/** 拖入演出台时用的时间窗：动画取自己的起止年，骨架/皮肤取骨架的年份窗。 */
export function materialYearWindow(
  studio: RouteStudioData,
  key: string,
  ranges: { fromRange?: YearRange | null; toRange?: YearRange | null; sceneRange?: YearRange | null }
): { start: number | null; end: number | null } {
  const parsed = parseRouteMaterialKey(key);
  if (!parsed) return { start: null, end: null };
  const sk = studio.skeletons.find((s) => s.id === parsed.skeletonId);
  if (!sk) return { start: null, end: null };
  if (parsed.kind === "anim") {
    const a = (studio.anims[sk.id] ?? []).find((x) => x.id === parsed.childId);
    return a ? { start: a.from, end: a.to } : { start: null, end: null };
  }
  if (parsed.kind === "skin" && !(studio.skins[sk.id] ?? []).some((l) => l.id === parsed.childId)) {
    return { start: null, end: null };
  }
  const info = skeletonRowInfo(sk, studio, ranges);
  return { start: info.start, end: info.end };
}

export interface SkeletonRowInfo {
  key: string;
  name: string;
  color: string;
  start: number | null;
  end: number | null;
}

/** 谱面/演出台需要的最小行信息：名字、颜色、时间窗（与地图同一套年份语义）。 */
export function skeletonRowInfo(
  sk: RouteSkeleton,
  studio: RouteStudioData | undefined,
  ranges: { fromRange?: YearRange | null; toRange?: YearRange | null; sceneRange?: YearRange | null }
): SkeletonRowInfo {
  const win = skeletonYearWindow(ranges);
  const skins = studio?.skins[sk.id] ?? [];
  const skin = skins.find((l) => l.on) ?? skins[0];
  return {
    key: skeletonKey(sk.id),
    name: sk.name,
    color: skin?.color || "#1b3fa0",
    start: win ? win.start : null,
    end: win ? win.end : null,
  };
}

/** 本场是否“接管”骨架：只有谱面里真的写了至少一条骨架/皮肤/动画键才接管。
 *  这样老演出不受影响，一旦加入过骨架，未加入的就按演出隔离规则隐藏。 */
export function showGatesSkeletons(lanes: string[][]): boolean {
  return lanes.some((lane) => lane.some((k) => !!parseRouteMaterialKey(k)));
}

/** 演出接管时的显隐：没进本场 = 不画；本场隐藏 = 不画。 */
export function skeletonVisibleInShow(
  key: string,
  hold: { keys: Set<string>; hidden: Set<string> } | null
): boolean {
  if (!hold) return true;
  return hold.keys.has(key) && !hold.hidden.has(key);
}

/** 把骨架键追加到最后一条非空轨；没有非空轨就新建一条。不重、不改原数组。 */
export function appendKeysToLanes(lanes: string[][], keys: string[]): string[][] {
  const next = lanes.map((lane) => [...lane]);
  const have = new Set(next.flat());
  const add = keys.filter((k) => k && !have.has(k));
  if (!add.length) return next;
  let target = -1;
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i].length) { target = i; break; }
  }
  if (target < 0) {
    const last = next.length - 1;
    if (last >= 0 && !next[last].length) next[last] = [...add];
    else next.push([...add]);
  } else next[target].push(...add);  return next;
}
