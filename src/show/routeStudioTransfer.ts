/** 地图包里的骨架 → 当前图志：只增不覆盖，id 冲突就换新 id 并把皮肤/动画跟着搬。 */

import {
  cloneStudio, normalizeRouteStudio, type RouteStudioData,
} from "./routeStudioModel";

export interface PackedMergeResult {
  studio: RouteStudioData;
  added: number;
  renamed: number;
  presets: number;
}

/** 深拷贝 + 合并。`packed` 直接来自 manifest.routeStudio，先归一化再用。 */
export function mergePackedStudio(
  local: RouteStudioData,
  packed: unknown
): PackedMergeResult {
  const studio = cloneStudio(local);
  const incoming = normalizeRouteStudio(packed);
  const taken = new Set(studio.skeletons.map((s) => s.id));
  const presetMap = new Map<string, string>();
  let added = 0;
  let renamed = 0;

  for (const p of incoming.customPresets) {
    let id = p.id;
    if (studio.customPresets.some((x) => x.id === id)) {
      let n = 2;
      while (studio.customPresets.some((x) => x.id === `${p.id}_p${n}`)) n++;
      id = `${p.id}_p${n}`;
    }
    studio.customPresets.push({ ...p, id });
    presetMap.set(p.id, id);
  }

  for (const sk of incoming.skeletons) {
    let id = sk.id;
    if (taken.has(id)) {
      let n = 2;
      while (taken.has(`${sk.id}_p${n}`)) n++;
      id = `${sk.id}_p${n}`;
      renamed++;
    }
    taken.add(id);
    const presetId = presetMap.get(sk.presetId) ?? sk.presetId;
    studio.skeletons.push({ ...sk, id, presetId, points: sk.points.slice(), viaIds: sk.viaIds.slice() });
    const skins = incoming.skins[sk.id];
    studio.skins[id] = skins?.length ? skins.map((l) => ({ ...l })) : [];
    const anims = incoming.anims[sk.id];
    studio.anims[id] = anims ? anims.map((a) => ({ ...a })) : [];
    added++;
  }
  if (!studio.activeSkeleton && studio.skeletons.length) studio.activeSkeleton = studio.skeletons[0].id;
  return { studio, added, renamed, presets: incoming.customPresets.length };
}
