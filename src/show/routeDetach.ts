/** 标点被删时，骨架只断与它相连的那一段。
 *
 *  规则（用户 2026-12-02 拍板）：
 *   - 删端点：只砍掉该端点连出去的一段，剩下的段保留（新的端点变成下一个锚点）；
 *   - 删中间途经点：两侧都断，整条骨架删除（不留下两截孤儿线）；
 *   - 只被当作途经点引用：同上，按中间点处理。
 *
 *  纯函数：不改地图、不写盘；锚点坐标由调用方在删除前提供（索引里还能查到）。
 */

import type { RouteSkeleton, RouteStudioData } from "./routeStudioModel";

export interface DetachAnchor {
  id: string;
  lng: number;
  lat: number;
  name: string;
}

export interface DetachResult {
  changed: boolean;
  dropped: number;
  trimmed: number;
}

const dist2 = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => {
  const dx = a.lng - b.lng;
  const dy = a.lat - b.lat;
  return dx * dx + dy * dy;
};

/** 离某个锚点最近的采样点下标；没有采样点返回 -1。 */
function nearestIndex(sk: RouteSkeleton, anchor: DetachAnchor): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < sk.points.length; i++) {
    const d = dist2(sk.points[i], anchor);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export function detachSkeletonsAtPlace(
  studio: RouteStudioData,
  placeId: string,
  anchors: Map<string, DetachAnchor>
): DetachResult {
  let changed = false;
  let dropped = 0;
  let trimmed = 0;
  const kept: RouteSkeleton[] = [];

  for (const sk of studio.skeletons) {
    const isFrom = sk.fromId === placeId;
    const isTo = sk.toId === placeId;
    const isVia = sk.viaIds.includes(placeId);

    if (!isFrom && !isTo && !isVia) {
      kept.push(sk);
      continue;
    }
    // 中间途经点：两侧都断，整条删
    if (isVia && !isFrom && !isTo) {
      dropped++;
      changed = true;
      continue;
    }

    const self = anchors.get(placeId);
    const cut = self ? nearestIndex(sk, self) : -1;
    if (cut < 0) {
      // 没有采样点可依据：宁可整条删，也不留一条指向空处的线
      dropped++;
      changed = true;
      continue;
    }

    // 从被删端点往内找下一个仍存在的锚点：先途经（按顺序），再另一端
    const newSk: RouteSkeleton = {
      ...sk,
      points: sk.points.slice(),
      viaIds: sk.viaIds.slice(),
    };
    if (isFrom) {
      let anchorIdx = -1;
      let anchorId = "";
      for (const viaId of sk.viaIds) {
        const a = anchors.get(viaId);
        if (!a || viaId === placeId) continue;
        const at = nearestIndex(sk, a);
        if (at > cut) { anchorIdx = at; anchorId = viaId; break; }
      }
      if (anchorIdx < 0) {
        const a = anchors.get(sk.toId);
        if (a) { anchorIdx = nearestIndex(sk, a); anchorId = sk.toId; }
      }
      if (anchorIdx < 0 || anchorIdx >= sk.points.length) {
        dropped++;
        changed = true;
        continue;
      }
      newSk.points = sk.points.slice(anchorIdx);
      newSk.fromId = anchorId;
      newSk.viaIds = sk.viaIds.filter((v) => v !== anchorId && v !== placeId);
    } else {
      let anchorIdx = -1;
      let anchorId = "";
      for (let i = sk.viaIds.length - 1; i >= 0; i--) {
        const viaId = sk.viaIds[i];
        const a = anchors.get(viaId);
        if (!a || viaId === placeId) continue;
        const at = nearestIndex(sk, a);
        if (at >= 0 && at < cut) { anchorIdx = at; anchorId = viaId; break; }
      }
      if (anchorIdx < 0) {
        const a = anchors.get(sk.fromId);
        if (a) { anchorIdx = nearestIndex(sk, a); anchorId = sk.fromId; }
      }
      if (anchorIdx < 0) {
        dropped++;
        changed = true;
        continue;
      }
      newSk.points = sk.points.slice(0, anchorIdx + 1);
      newSk.toId = anchorId;
      newSk.viaIds = sk.viaIds.filter((v) => v !== anchorId && v !== placeId);
    }

    // 只剩一个点 = 没有线可画
    if (newSk.points.length < 2) {
      dropped++;
      changed = true;
      continue;
    }
    const fromName = anchors.get(newSk.fromId)?.name;
    const toName = anchors.get(newSk.toId)?.name;
    if (fromName && toName) newSk.name = `${fromName} → ${toName}`;
    kept.push(newSk);
    trimmed++;
    changed = true;
  }

  if (!changed) return { changed, dropped, trimmed };

  studio.skeletons = kept;
  const alive = new Set(kept.map((s) => s.id));
  for (const id of Object.keys(studio.skins)) if (!alive.has(id)) delete studio.skins[id];
  for (const id of Object.keys(studio.anims)) if (!alive.has(id)) delete studio.anims[id];
  if (studio.activeSkeleton && !alive.has(studio.activeSkeleton)) studio.activeSkeleton = kept[0]?.id;
  return { changed, dropped, trimmed };
}
