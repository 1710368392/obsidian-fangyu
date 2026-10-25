/**
 * 栈序（16 号仿 PS 图层面板 · 地基②）：标点与路线合并成一棵 z 序栈。
 *
 * z 值小 = 先画 = 在下。显式 stackOrder（批③面板拖行写入 settings.stackOrder）
 * 绝对优先；没有显式值走 legacy 秩——路线整体在下（沿用「先线后点」的现状）、
 * 标点按索引序在上，默认观感与改造前逐像素一致。
 * 纯函数，mapView 与单测共用。
 */

export interface StackItem<T> {
  z: number;
  /** 0 = 路线，1 = 标点 */
  kind: 0 | 1;
  ref: T;
  /** 同类内的原始索引（同 z 稳定次序用） */
  idx: number;
}

/** 标点 legacy 秩的基线：路线的 z 用组序/索引（远小于它），标点整体压在上面 */
export const MARKER_BASE = 1e9;

/**
 * 合并并排序。routeZ / placeZ 由调用方供给（显式 stackOrder ?? legacy 秩），
 * 这里只负责合并与稳定排序：同 z 路线先于标点、同类按索引——排序结果可复现。
 */
export function mergeStack<R, P>(
  routes: R[],
  places: P[],
  routeZ: (r: R, i: number) => number,
  placeZ: (p: P, i: number) => number
): Array<StackItem<R> | StackItem<P>> {
  const items: Array<StackItem<R> | StackItem<P>> = [];
  routes.forEach((r, i) => items.push({ z: routeZ(r, i), kind: 0, ref: r, idx: i }));
  places.forEach((p, i) => items.push({ z: placeZ(p, i), kind: 1, ref: p, idx: i }));
  items.sort((a, b) => a.z - b.z || a.kind - b.kind || a.idx - b.idx);
  return items;
}
