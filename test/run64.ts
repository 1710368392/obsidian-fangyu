// 第 64 组：可见点集合的按键缓存。
//
//  事故形态：`visiblePlaces()` 每帧被栈绘制、标签排布、状态栏各调一次，全库点被过滤三遍。
//  这里盯两件事：
//   ① 命中：输入一字不变时必须复用（只算一次）；
//   ② 失效矩阵：任何一个能改变可见性的状态动一下都必须重算，尤其是「就地改写」的
//      图层 hidden / 行级眼睛 / 时间区间 / 演出接管集合 —— 它们引用不变、内容变了；
//      以及图层规则/成员变化（layers 引用与 hidden 位都没变，只换点→层归属）。
//  再加一条等价断言：缓存返回的结果必须与「按同一状态现算」逐项相同。
import { VisibleCache, sameVisibleKey, type VisibleKey } from "../src/map/render/visibleCache";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// ── 键的构造 ─────────────────────────────────────────────────────────────
const placesA: readonly unknown[] = [];
const placesB: readonly unknown[] = [];
const layersA: readonly any[] = [{ id: "l1", hidden: false }, { id: "l2", hidden: false }];
const layersB: readonly any[] = [{ id: "l1", hidden: false }, { id: "l2", hidden: false }];
const rowA: Record<string, boolean> = { "p:1": true };
const rowB: Record<string, boolean> = {};

function makeKey(over: Partial<VisibleKey> = {}): VisibleKey {
  return {
    places: placesA,
    world: "主世界",
    exportMode: false,
    solo: null,
    rangeStart: null,
    rangeEnd: null,
    scene: "",
    holdKeys: "",
    holdLayers: "",
    holdHidden: "",
    exit: "",
    layersRef: layersA,
    layerHidden: "00",
    layerEpoch: 0,
    rowHiddenRef: rowA,
    rowKeys: "p:1",
    ...over,
  };
}

// ── 命中：同一份输入只算一次 ─────────────────────────────────────────────
const c = new VisibleCache<string[]>();
let calls = 0;
const compute = () => {
  calls++;
  return ["x"];
};
const k0 = makeKey();
c.get(k0, compute);
c.get(k0, compute);
c.get(makeKey(), compute);
ok(calls === 1, "同一输入连续三次取 → 只算一次", `实际计算 ${calls} 次`);
ok(c.hits === 2 && c.misses === 1, "命中/未命中计数正确", `hits=${c.hits} misses=${c.misses}`);

// ── 失效矩阵：逐字段改动都必须重算 ───────────────────────────────────────
const cases: Array<[string, Partial<VisibleKey>]> = [
  ["索引重建（places 换数组）", { places: placesB }],
  ["换世界", { world: "副世界" }],
  ["进入/退出导出态", { exportMode: true }],
  ["单独查看某点", { solo: "p:1" }],
  ["区间起点变化", { rangeStart: 100 }],
  ["区间终点变化", { rangeEnd: 200 }],
  ["换演出", { scene: "图志/故事.md" }],
  ["谱面素材增减", { holdKeys: "p:1\u0001p:2" }],
  ["上场层增减", { holdLayers: "l1" }],
  ["本场片段眼睛增减", { holdHidden: "p:1" }],
  ["出场淡出窗口开关", { exit: "1700000000000|l1" }],
  ["图层对象换数组", { layersRef: layersB }],
  ["图层显隐就地切换", { layerHidden: "10" }],
  ["图层规则/成员重算（归属版本 +1）", { layerEpoch: 1 }],
  ["行级眼睛对象换引用", { rowHiddenRef: rowB }],
  ["行级眼睛就地增删", { rowKeys: "p:1\u0001p:2" }],
];
for (const [name, over] of cases) {
  const before = calls;
  c.get(makeKey(over), compute);
  ok(calls === before + 1, `${name} → 必须重算`, `计算次数 ${before}→${calls}`);
}
ok(c.misses === 1 + cases.length, "失效矩阵每个字段都记一次未命中", `实际 ${c.misses}`);

// ── 同一个键原样比较 ─────────────────────────────────────────────────────
ok(sameVisibleKey(makeKey(), makeKey()), "同值键判定相等");
ok(!sameVisibleKey(makeKey(), makeKey({ solo: "p:9" })), "不同值键判定不等");
ok(!sameVisibleKey(makeKey(), makeKey({ layerEpoch: 1 })), "归属版本变化 → 键判定不等");

// ── 等价：缓存结果 == 按同一状态现算 ─────────────────────────────────────
// 用一个简化但同构的可见性模型：图层隐藏 + 行级眼睛 + 单独查看 + 区间 + 演出接管
type Item = { id: string; layer: string; start: number; end: number };
const items: Item[] = [
  { id: "p:1", layer: "l1", start: 100, end: 200 },
  { id: "p:2", layer: "l1", start: 300, end: 400 },
  { id: "p:3", layer: "l2", start: 150, end: 500 },
  { id: "p:4", layer: "l2", start: 600, end: 700 },
];
const layersLive = [
  { id: "l1", hidden: false },
  { id: "l2", hidden: false },
];
const rowLive: Record<string, boolean> = {};
type State = {
  hidden: Set<string>;
  solo: string | null;
  range: { start: number; end: number } | null;
};
const fresh = (s: State): string[] =>
  items
    .filter((p) => !layersLive.find((l) => l.id === p.layer)?.hidden)
    .filter((p) => !rowLive[p.id])
    .filter((p) => !s.solo || p.id === s.solo)
    .filter((p) => !s.range || (p.start <= s.range.end + 1e-9 && p.end >= s.range.start - 1e-9))
    .map((p) => p.id);
const stateKey = (s: State): VisibleKey =>
  makeKey({
    solo: s.solo,
    rangeStart: s.range ? s.range.start : null,
    rangeEnd: s.range ? s.range.end : null,
    holdKeys: [...s.hidden].sort().join("\u0001"),
    layerHidden: layersLive.map((l) => (l.hidden ? "1" : "0")).join(""),
    rowHiddenRef: rowLive,
    rowKeys: Object.keys(rowLive).join("\u0001"),
  });

const cache2 = new VisibleCache<string[]>();
const state: State = { hidden: new Set(), solo: null, range: null };
const want0 = fresh(state);
ok(same(cache2.get(stateKey(state), () => fresh(state)), want0), "初始状态：缓存 == 现算");
ok(same(want0, ["p:1", "p:2", "p:3", "p:4"]), "初始状态可见四项");

// 关掉 l2 图层（就地改 hidden，引用不变）
layersLive[1].hidden = true;
const want1 = fresh(state);
ok(same(cache2.get(stateKey(state), () => fresh(state)), want1), "关图层后：缓存 == 现算");
ok(same(want1, ["p:1", "p:2"]), "关图层后只剩 l1 两点");

// 行级眼睛就地增删
rowLive["p:1"] = true;
const want2 = fresh(state);
ok(same(cache2.get(stateKey(state), () => fresh(state)), want2), "行级眼睛后：缓存 == 现算");
ok(same(want2, ["p:2"]), "行级眼睛后只剩 p:2");

// 单独查看
state.solo = "p:2";
ok(same(cache2.get(stateKey(state), () => fresh(state)), fresh(state)), "单独查看后：缓存 == 现算");

// 单独查看换点
state.solo = "p:99";
ok(same(cache2.get(stateKey(state), () => fresh(state)), fresh(state)), "换单独查看点后：缓存 == 现算");
ok(same(fresh(state), []), "单独查看不存在的点 → 空集");

// 清单独查看、恢复 l2 图层；行级眼睛 p:1 仍在
state.solo = null;
state.range = null;
layersLive[1].hidden = false;
const want3 = fresh(state);
ok(same(cache2.get(stateKey(state), () => fresh(state)), want3), "恢复图层后：缓存 == 现算");
ok(same(want3, ["p:2", "p:3", "p:4"]), "恢复图层后只剩被眼睛藏掉的 p:1 不在");

// 区间（就地改 start/end）
state.range = { start: 250, end: 350 };
const want4 = fresh(state);
ok(same(cache2.get(stateKey(state), () => fresh(state)), want4), "加区间后：缓存 == 现算");
ok(same(want4, ["p:2", "p:3"]), "区间 250–350 命中 p:2 与 p:3");

state.range.end = 600;
const want5 = fresh(state);
ok(same(cache2.get(stateKey(state), () => fresh(state)), want5), "区间终点就地拉长后：缓存 == 现算");
ok(same(want5, ["p:2", "p:3", "p:4"]), "区间 250–600 剩 p:2/p:3/p:4");

// 恢复
delete rowLive["p:1"];
state.range = null;
ok(same(cache2.get(stateKey(state), () => fresh(state)), fresh(state)), "恢复原状后：缓存 == 现算");
ok(same(fresh(state), ["p:1", "p:2", "p:3", "p:4"]), "恢复后四项都可见");

// ── 演出接管：素材增减必须重算，且接管期间行级眼睛不参与 ─────────────────
const holdCache = new VisibleCache<string[]>();
const holdFresh = (keys: Set<string>, layers: Set<string> | null): string[] =>
  items.filter((p) => keys.has(p.id) && (!layers || layers.has(p.layer))).map((p) => p.id);
const holdKey = (keys: Set<string>, layers: Set<string> | null) =>
  makeKey({
    holdKeys: [...keys].sort().join("\u0001"),
    holdLayers: layers ? [...layers].sort().join("\u0001") : "",
  });
const hk1 = new Set(["p:1", "p:3"]);
const hw1 = holdFresh(hk1, null);
ok(same(holdCache.get(holdKey(hk1, null), () => holdFresh(hk1, null)), hw1), "接管：缓存 == 现算");
ok(same(hw1, ["p:1", "p:3"]), "接管谱面两点");
hk1.add("p:2");
ok(same(holdCache.get(holdKey(hk1, null), () => holdFresh(hk1, null)), holdFresh(hk1, null)), "谱面素材就地增加后：缓存 == 现算");
ok(same(holdFresh(hk1, new Set(["l1"])), ["p:1", "p:2"]), "接管按上场层过滤");
ok(!same(holdFresh(hk1, null), holdFresh(hk1, new Set(["l1"]))), "上场层不同 → 可见集不同");

console.log(`run64: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
