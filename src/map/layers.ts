/** 图层栈（方案 B）的纯逻辑：匹配与归属解析。
 *
 *  这里不碰视图、不碰设置对象——mapView 负责「什么时候算、算完怎么用」，
 *  本文件只回答「一个点归谁、一个层收什么」，方便单测（见 test/run6.ts）。
 *
 *  两条设计约束（来自 11-图层与路线大改-实现清单）：
 *  ① B1 上层优先：同一批点被多层匹配时，只归 order 最大的那层，只画一次；
 *  ② 内容永远来自笔记——filter 只是「取哪些」，插件不另存一份数据。
 */

import type { DockLayer } from "../settings";
import type { Place } from "../index/placeIndex";

/** 路线的挂靠层：先按层名，其次按「类型筛选名」（旧档把分组写成类型名的写法）。
 *  没挂靠、或挂靠名已经找不到层 → null（此时路线不受层的显隐/锁定约束）。 */
export function routeLayerOf(layers: DockLayer[], layerName?: string): DockLayer | null {
  if (!layerName) return null;
  return (
    layers.find((l) => l.name === layerName) ??
    layers.find((l) => l.filter.type === layerName) ??
    null
  );
}

/** 挂靠层是否锁定了这条路线（锁定 = 地图上选不中、站点拖不动；面板改样式不受限） */
export function isRouteLocked(layers: DockLayer[], layerName?: string): boolean {
  return !!routeLayerOf(layers, layerName)?.locked;
}

/** 层是否匹配这个点：filter 内各条件是 AND；**没有规则 = 空层，谁也不收**。
 *  显式成员表（members）与规则并存：在表里就算本层（PS 式收纳）。
 *
 *  2026-10-24 修：早先写的是「空 filter 匹配全部」，于是新建的空层（filter: {}）
 *  一放到栈顶就把全库的点全抢走（用户实测：新建图层 3 直接 59 点）。
 *  空规则现在只表示「没有筛选条件」，内容只能来自成员表——新建层永远是空的。 */
export function layerMatches(f: DockLayer["filter"], p: Place, members?: string[]): boolean {
  if (members?.length && members.includes(p.path)) return true;
  if (!f.type && !f.tag && !f.dir) return false;
  if (f.type && p.layer !== f.type) return false;
  if (f.tag && !(p.tags || []).includes(f.tag)) return false;
  if (f.dir && !p.path.startsWith(f.dir)) return false;
  return true;
}

/** 点 → 层：按 order 从高到低取第一个命中的层（B1 上层优先）。没有命中返回 null。
 *  调用方按需缓存结果（索引重建后算一次），别每帧调。 */
export function resolveLayerOf(layers: DockLayer[], p: Place): DockLayer | null {
  // 不原地 sort（settings.layers 是共享对象）；order 相同按数组序，稳定可复现
  let best: DockLayer | null = null;
  for (const l of layers) {
    if (!best || l.order > best.order) {
      if (layerMatches(l.filter, p, l.members)) best = l;
    }
  }
  return best;
}

/** 首次迁移 / 新类型补层：每个「没有专属层」的类型补一个 filter.type 层。
 *  返回新补层的 id 列表（调用方拿去打「新」角标）；直接改传入数组。 */
export function ensureTypeLayers(
  layers: DockLayer[],
  typeNames: string[],
  makeId: () => string
): string[] {
  const added: string[] = [];
  // 是不是「首次迁移」要在进循环前定：循环里 layers 会变长，
  // 拿 layers.length === 0 当条件会让第二层起落进 maxOrder+1 分支——order 变成
  // 递增，最后一个类型反倒压到栈顶（和旧面板顺序相反）。踩过，测试盯着（run6）
  const firstBatch = layers.length === 0;
  for (let i = 0; i < typeNames.length; i++) {
    const name = typeNames[i];
    if (layers.some((l) => l.filter.type === name && !l.filter.tag && !l.filter.dir)) continue;
    const maxOrder = layers.reduce((m, l) => Math.max(m, l.order), 0);
    const id = makeId();
    layers.push({
      id,
      name,
      // 首次迁移：按传入顺序（一般是数量从多到少）从栈顶往下排——第一个类型在最上面，
      // 和用户原来的面板顺序一致；之后新增的类型才补到栈顶
      order: firstBatch ? typeNames.length - i : maxOrder + 1,
      filter: { type: name },
      style: {},
      alpha: 1,
      hidden: false,
      locked: false,
      // 迁移自动生成的层：自愈重排只动这些；用户自建/拖排序/改样式后应清掉
      // （P1 拖排序记得清，否则自愈会和用户的手排打架）
      auto: true,
    });
    added.push(id);
  }
  return added;
}

/** 自愈重排：auto 层按当前 stats 顺序归位。
 *
 *  为什么需要：早期迁移有个顺序 bug（首层之后落进 maxOrder+1 分支，order 递增、
 *  最后一个类型压到栈顶），bug 已修但修之前迁移过的旧档带着反掉的 order。
 *  只动 auto 层——用户自建的层、以后 P1 手排过的层都不碰；幂等（重排后
 *  min/max 不变，再跑一遍结果一致）。返回是否有改动。 */
export function reorderAutoLayers(layers: DockLayer[], statsNames: string[]): boolean {
  const auto = layers.filter((l) => l.auto);
  if (auto.length < 2) return false;
  const rank = new Map(statsNames.map((n, i) => [n, i]));
  const sorted = [...auto].sort((a, b) => (rank.get(a.name) ?? 1e9) - (rank.get(b.name) ?? 1e9));
  const orders = auto.map((l) => l.order);
  const lo = Math.min(...orders);
  const hi = Math.max(...orders);
  const step = (hi - lo) / (auto.length - 1);
  let changed = false;
  // order 大 = 更靠上 → stats 第一个（数量最多）拿 block 内最高 order
  sorted.forEach((l, i) => {
    const want = hi - step * i;
    if (l.order !== want) {
      l.order = want;
      changed = true;
    }
  });
  return changed;
}

/** 拖拽落点里的「层引用」既可能是层名（成员行传 name），也可能是层 id（骨架行传 id）。
 *  两种都认：早先只比 `l.id === ref`，成员拖动时永远匹配不到层，
 *  disp 为空 → 找不到落点 → 整次拖动被静默吃掉（2026-12-03 定位）。 */
export function findLayerByRef<T extends { id: string; name: string }>(layers: T[], ref: string): T | undefined {
  if (!ref) return undefined;
  return layers.find((l) => l.id === ref) ?? layers.find((l) => l.name === ref);
}
