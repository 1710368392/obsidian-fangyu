/** 骨架引用体检：骨架引用的标点被删/改名后，画出来是幽灵线，途经点会静默失效。
 *
 *  这里只做纯计算与原地清理，不碰地图、不写盘；调用方负责进撤销栈。
 */

import type { RouteStudioData } from "./routeStudioModel";

export interface RouteHealthIssue {
  skeletonId: string;
  name: string;
  kind: "from" | "to" | "via";
  refId: string;
}

export interface RouteHealthReport {
  total: number;
  /** 端点或途经点指向已不存在的标点 */
  missing: RouteHealthIssue[];
  /** 端点失效的骨架 id：画出来没有落点 */
  brokenSkeletons: string[];
  /** 皮肤 / 动画挂在已不存在的骨架上 */
  orphanSkins: string[];
  orphanAnims: string[];
  clean: boolean;
}

/** `placeIds` 传当前图志可见（或全部）标点 id。 */
export function routeHealthOf(studio: RouteStudioData, placeIds: Iterable<string>): RouteHealthReport {
  const ids = placeIds instanceof Set ? placeIds : new Set(placeIds);
  const missing: RouteHealthIssue[] = [];
  const broken = new Set<string>();
  for (const sk of studio.skeletons) {
    if (sk.fromId && !ids.has(sk.fromId)) {
      missing.push({ skeletonId: sk.id, name: sk.name, kind: "from", refId: sk.fromId });
      broken.add(sk.id);
    }
    if (sk.toId && !ids.has(sk.toId)) {
      missing.push({ skeletonId: sk.id, name: sk.name, kind: "to", refId: sk.toId });
      broken.add(sk.id);
    }
    for (const via of sk.viaIds) {
      if (via && !ids.has(via)) missing.push({ skeletonId: sk.id, name: sk.name, kind: "via", refId: via });
    }
  }
  const alive = new Set(studio.skeletons.map((s) => s.id));
  const orphanSkins = Object.keys(studio.skins).filter((id) => !alive.has(id));
  const orphanAnims = Object.keys(studio.anims).filter((id) => !alive.has(id));
  return {
    total: studio.skeletons.length,
    missing,
    brokenSkeletons: [...broken],
    orphanSkins,
    orphanAnims,
    clean: !missing.length && !orphanSkins.length && !orphanAnims.length,
  };
}

export interface RouteCleanResult {
  droppedSkeletons: number;
  droppedVias: number;
  droppedOrphans: number;
}

/** 清理：端点失效的骨架整条删除（它没有落点），途经失效就摘掉，
 *  皮肤/动画只保留还活着的骨架。原地修改，返回删了多少。 */
export function cleanRouteHealth(studio: RouteStudioData, placeIds: Iterable<string>): RouteCleanResult {
  const ids = placeIds instanceof Set ? placeIds : new Set(placeIds);
  const before = studio.skeletons.length;
  const kept = studio.skeletons.filter((sk) => {
    const fromOk = !sk.fromId || ids.has(sk.fromId);
    const toOk = !sk.toId || ids.has(sk.toId);
    return fromOk && toOk;
  });
  let droppedVias = 0;
  for (const sk of kept) {
    const next = sk.viaIds.filter((v) => !v || ids.has(v));
    droppedVias += sk.viaIds.length - next.length;
    sk.viaIds = next;
  }
  studio.skeletons = kept;
  const alive = new Set(kept.map((s) => s.id));
  let droppedOrphans = 0;
  for (const id of Object.keys(studio.skins)) {
    if (!alive.has(id)) { delete studio.skins[id]; droppedOrphans++; }
  }
  for (const id of Object.keys(studio.anims)) {
    if (!alive.has(id)) { delete studio.anims[id]; droppedOrphans++; }
  }
  if (studio.activeSkeleton && !alive.has(studio.activeSkeleton)) {
    studio.activeSkeleton = kept[0]?.id;
  }
  return { droppedSkeletons: before - kept.length, droppedVias, droppedOrphans };
}

/** 骨架 id：优先用 crypto.randomUUID（同毫秒连续创建也不撞），否则退回时间 + 随机。 */export function newSkeletonId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `sk_${c.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  return `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
