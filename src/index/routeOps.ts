/** 路线批量操作的纯逻辑：反向 / 插入 / 复制 / 拆分 / 合并。
 *
 *  全部作用在**路线册的路线对象**上（`Record<string, any>`，键是中文），不碰
 *  视图、不碰文件——写盘与撤销由 PropertiesPanel 的 editBookRoutes 统一负责，
 *  一次操作 = 一次文件写入 = 一条 Ctrl+Z。
 *
 *  两个容易踩的点，函数里都处理了：
 *  ① `线段样式` 是**按段**索引的（第 i 项 = 站 i → 站 i+1）。反向必须整表反转、
 *     插入要在切开的段位补空档、拆分/合并要按段切片，否则逐段样式会错位到别的段上；
 *  ② `箭头` 的 终点/起点 是相对行进方向的，反向时要互换，不然「进攻」会变成「撤退」。
 *
 *  旧「一条路线一篇笔记」不支持这组操作：入口在 UI 层挡掉，提示先整理进路线册。
 */

import { newRouteId } from "./routeBook";
import { updateInlineStopValue } from "./routeStops";

const STOP_KEYS = ["停靠", "途经", "stops", "路线点", "站点"];
const SEG_KEYS = ["线段样式", "segStyles"];
const NAME_KEYS = ["名称", "路线", "name"];
const ARROW_KEYS = ["箭头", "arrow"];

export function routeStopKey(item: Record<string, any>): string | null {
  return STOP_KEYS.find((k) => Array.isArray(item?.[k])) ?? null;
}

export function routeSegKey(item: Record<string, any>): string | null {
  return SEG_KEYS.find((k) => Array.isArray(item?.[k])) ?? null;
}

function routeNameKey(item: Record<string, any>): string {
  return NAME_KEYS.find((k) => item?.[k] != null && String(item[k]).trim()) ?? "名称";
}

export function stopsOf(item: Record<string, any>): any[] {
  const k = routeStopKey(item);
  return k ? (item[k] as any[]) : [];
}

function copy(v: any): any {
  if (Array.isArray(v)) return v.map(copy);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)]));
  return v;
}

/** 复制对象但换掉 id（新路线用）；保留原名的键写法 */
function cloneWithNewId(item: Record<string, any>, name?: string): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(item)) out[k] = copy(v);
  out["id"] = newRouteId();
  if (name != null) out[routeNameKey(item)] = name;
  return out;
}

/** 整条反向：站序反转 + 逐段样式反转 + 箭头方向互换。返回是否有改动。 */
export function reverseRouteItem(item: Record<string, any>): boolean {
  const k = routeStopKey(item);
  const stops = k ? (item[k] as any[]) : null;
  if (!stops || stops.length < 2) return false;
  item[k!] = [...stops].reverse();
  const sk = routeSegKey(item);
  if (sk) item[sk] = [...(item[sk] as any[])].reverse();
  const ak = ARROW_KEYS.find((x) => item[x] != null);
  if (ak) {
    const v = String(item[ak]);
    if (v === "end") item[ak] = "start";
    else if (v === "start") item[ak] = "end";
  }
  return true;
}

/** 在第 at 个位置插一站（0 = 最前，length = 最后）。返回是否写入。 */
export function insertStopInItem(item: Record<string, any>, at: number, value: any): boolean {
  const k = routeStopKey(item);
  const stops = k ? (item[k] as any[]) : null;
  if (!stops) return false;
  const i = Math.max(0, Math.min(stops.length, at));
  stops.splice(i, 0, value);
  const sk = routeSegKey(item);
  if (sk) {
    const segs = item[sk] as any[];
    segs.splice(Math.min(segs.length, i), 0, {});
  }
  return true;
}

/** 删原文停靠第 srcIndex 项（缺失站同样按原文删掉那一条，不补成地点）。
 *  srcIndex 是**原文行号**，不是已解析站的下标。 */
export function removeStopInItem(item: Record<string, any>, srcIndex: number): boolean {
  const stops = stopsOf(item);
  if (srcIndex < 0 || srcIndex >= stops.length) return false;
  stops.splice(srcIndex, 1);
  return true;
}

/** 移动原文停靠项：from/to 都是 srcIndex，to 是「移除之后」的下标。
 *  缺失站按整段原样搬走，不经过解析。 */
export function moveStopInItem(item: Record<string, any>, fromSrc: number, toSrc: number): boolean {
  const stops = stopsOf(item);
  if (fromSrc < 0 || fromSrc >= stops.length) return false;
  const [moved] = stops.splice(fromSrc, 1);
  stops.splice(Math.max(0, Math.min(stops.length, toSrc)), 0, moved);
  return true;
}

/** 改原文停靠第 srcIndex 项的内联坐标；引用站 / 缺失站返回 false（不改别人的坐标）。 */
export function updateInlineStopInItem(item: Record<string, any>, srcIndex: number, lat: number, lng: number): boolean {
  const stops = stopsOf(item);
  if (srcIndex < 0 || srcIndex >= stops.length) return false;
  const next = updateInlineStopValue(String(stops[srcIndex]), lat, lng);
  if (next == null) return false;
  stops[srcIndex] = next;
  return true;
}

/** 复制一条路线（新 id、默认「X 副本」）。返回新对象，调用方决定插到数组哪里。 */
export function cloneRouteItem(item: Record<string, any>, name?: string): Record<string, any> {
  const base = String(item[routeNameKey(item)] ?? "路线").trim() || "路线";
  return cloneWithNewId(item, name ?? `${base} 副本`);
}

/** 拆分：原对象改成前半（保住 id 与选中态），返回需要追加到册里的后半。
 *  切点站**两边都留**（在洛阳拆成「长安→洛阳」和「洛阳→成都」），两侧各至少 2 站；
 *  段样式随之劈开：前半拿 0..at-1 段，后半拿 at.. 段，总数不变。 */
export function splitRouteItem(
  item: Record<string, any>,
  at: number
): Record<string, any> | null {
  const k = routeStopKey(item);
  const stops = k ? (item[k] as any[]) : null;
  if (!stops || at <= 0 || at >= stops.length - 1) return null;
  const base = String(item[routeNameKey(item)] ?? "路线").trim() || "路线";
  const tail = cloneWithNewId(item, `${base} · 后半`);
  const sk = routeSegKey(item);
  if (sk) {
    const segs = (item[sk] as any[]) ?? [];
    tail[sk] = segs.slice(at);
    item[sk] = segs.slice(0, at);
  }
  tail[k!] = stops.slice(at);
  item[k!] = stops.slice(0, at + 1);
  item[routeNameKey(item)] = `${base} · 前半`;
  return tail;
}

/** 合并：把 b 接到 a 尾巴上（首尾同站则并掉那一站），返回是否需要删掉 b。
 *  a 的 id / 名字 / 年代等其余字段原样保留——合并的是路径，不是元数据。 */
export function mergeRouteItems(
  a: Record<string, any>,
  b: Record<string, any>
): { droppedShared: boolean } | null {
  const ka = routeStopKey(a);
  const kb = routeStopKey(b);
  if (!ka || !kb) return null;
  const sa = a[ka] as any[];
  const sb = b[kb] as any[];
  if (sa.length < 2 || sb.length < 2) return null;
  const droppedShared = String(sa[sa.length - 1]).trim() === String(sb[0]).trim();
  const added = droppedShared ? sb.slice(1) : sb;
  const sk = routeSegKey(a);
  const skb = routeSegKey(b);
  a[ka] = [...sa, ...added];
  if (sk) {
    const cur = (a[sk] as any[]) ?? [];
    const other = skb ? ((b[skb] as any[]) ?? []) : [];
    // 首尾不是同一站时，中间多出一段「桥接段」；它没有来源样式，补空档
    const bridge: any[] = droppedShared ? [] : [{}];
    const expect = (a[ka] as any[]).length - 1;
    let next = [...cur, ...bridge, ...other];
    if (next.length < expect) next = next.concat(Array.from({ length: expect - next.length }, () => ({}) as any));
    if (next.length > expect) next = next.slice(0, expect);
    a[sk] = next;
  }
  return { droppedShared };
}

/** 合并结果的稳定校验：合并后段数恒等于站数 - 1（拆分/插入同理），用来兜住索引错位 */
export function segCountConsistent(item: Record<string, any>): boolean {
  const sk = routeSegKey(item);
  if (!sk) return true;
  return (item[sk] as any[]).length === Math.max(0, stopsOf(item).length - 1);
}
