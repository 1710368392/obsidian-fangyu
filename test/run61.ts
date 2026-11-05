// 第 61 组：路线含缺失站时，写操作要按「原文停靠序号」（srcIndex）定位。
//
//  事故形态：站点表按 stopSlots（含缺失站）显示，写操作却拿 stops（只含已解析站）
//  的数组下标，一站缺就会错行——删错站、改错坐标，是写坏用户数据。
//
//  这里用「地点 + 缺失站 + 内联坐标站 + 缺失站 + 地点」的混合路线，逐项断言
//  笔记原文与路线册对象写回后**逐字一致**；并保留一条「旧逻辑会删错」的回归对照。
import { routeStopSlots, type FangyuRoute, type RouteStop, type RouteStopSlot } from "../src/index/placeIndex";
import { moveListBlockItem } from "../src/ai/extract";
import { STOP_KEYS, removeStopItem, updateInlineStopCoord } from "../src/index/routeStops";
import {
  insertStopInItem,
  moveStopInItem,
  removeStopInItem,
  updateInlineStopInItem,
} from "../src/index/routeOps";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}
function eq(actual: unknown, expected: unknown, msg: string) {
  const a = typeof actual === "string" ? actual : JSON.stringify(actual);
  const e = typeof expected === "string" ? expected : JSON.stringify(expected);
  ok(a === e, msg, `\n实际: ${a}\n期望: ${e}`);
}

// ── 夹具：原文 5 行 = 地点 / 缺失 / 坐标 / 缺失 / 地点 ─────────────────────
const NOTE = [
  "---",
  "名称: 混合",
  "停靠:",
  "  - 长安 | 194.0, 108.9",
  "  - 坏站甲",
  "  - 成都 | 30.6, 104.0",
  "  - 坏站乙",
  "  - 洛阳",
  "---",
  "",
].join("\n");

const L1 = "  - 长安 | 194.0, 108.9";
const L2 = "  - 坏站甲";
const L3 = "  - 成都 | 30.6, 104.0";
const L4 = "  - 坏站乙";
const L5 = "  - 洛阳";
const noteOf = (...lines: string[]) =>
  ["---", "名称: 混合", "停靠:", ...lines, "---", ""].join("\n");

// ── ① 原文写回：删站按 srcIndex，而不是 stops 下标 ─────────────────────────
{
  eq(removeStopItem(NOTE, 1), noteOf(L1, L3, L4, L5), "删中间缺失站（srcIndex 1）：只去掉那一条原文");
  eq(removeStopItem(NOTE, 0), noteOf(L2, L3, L4, L5), "删首个（srcIndex 0）：去掉地点行，其余原样");
  eq(removeStopItem(NOTE, 4), noteOf(L1, L2, L3, L4), "删末个（srcIndex 4）：去掉地点行，其余原样");
  ok(removeStopItem(NOTE, 5) == null, "越界 srcIndex 不写：返回 null，调用方拒绝写入");
  ok(removeStopItem(NOTE, -1) == null, "负 srcIndex 不写：返回 null");
}

// ── ② 原文写回：拖动换序按 srcIndex，缺失站整行原样搬 ─────────────────────
{
  // 坏站甲（srcIndex 1）挪到坏站乙之后：移走后插到下标 3
  eq(
    moveListBlockItem(NOTE, STOP_KEYS, 1, 3),
    noteOf(L1, L3, L4, L2, L5),
    "上移/下移：移动缺失站只搬原文行，不补成地点、不改坐标"
  );
  eq(
    moveListBlockItem(NOTE, STOP_KEYS, 0, 2),
    noteOf(L2, L3, L1, L4, L5),
    "移动地点站：按 srcIndex 定位，跳过缺失站"
  );
  eq(
    moveListBlockItem(NOTE, STOP_KEYS, 4, 0),
    noteOf(L5, L1, L2, L3, L4),
    "末站移到最前：插在下标 0（移除之后的下标语义）"
  );
}

// ── ③ 原文写回：改内联坐标只动那一行；缺失站不改成坐标 ───────────────────
{
  const out = updateInlineStopCoord(NOTE, 2, 30.1234, 104.5678);
  eq(
    out,
    noteOf(L1, L2, "  - 成都 | 30.1234, 104.5678", L4, L5),
    "改内联坐标（srcIndex 2）：只改成都那一行的坐标段"
  );
  ok(updateInlineStopCoord(NOTE, 1, 1, 2) == null, "缺失站没有坐标段：返回 null，绝不把它补成坐标站");
  ok(updateInlineStopCoord(NOTE, 3, 1, 2) == null, "另一条缺失站同样拒绝写入");
  const q = updateInlineStopCoord(noteOf('  - "成都 | 30.6, 104.0"'), 0, 31, 105);
  eq(q, noteOf('  - "成都 | 31.0000, 105.0000"'), "带引号的坐标行保留引号，只换坐标段");
}

// ── ④ 错位回归：旧逻辑（拿 stops 下标）会删错的那条，现在不动 ─────────────
{
  // 已解析站 = [长安(0), 成都(1), 洛阳(2)]；旧代码删「第 2 站」（成都）会传 stops 下标 1
  const oldStyle = removeStopItem(NOTE, 1);
  const newStyle = removeStopItem(NOTE, 2); // 成都的 srcIndex = 2
  ok(oldStyle !== newStyle, "旧下标（1）与新 srcIndex（2）落点不同：错位确实存在");
  ok(oldStyle!.includes(L2) === false, "旧逻辑删掉的是坏站甲（错行）");
  ok(newStyle!.includes(L3) === false && newStyle!.includes(L2), "新逻辑删掉成都，坏站甲原样保留");
}

// ── ⑤ 路线册对象写回：同一套 srcIndex 语义 ──────────────────────────────
function bookItem() {
  return {
    名称: "混合",
    停靠: ["长安 | 194.0, 108.9", "坏站甲", "成都 | 30.6, 104.0", "坏站乙", "洛阳"],
    线段样式: [{}, {}, {}, {}],
  };
}
{
  const it = bookItem();
  ok(removeStopInItem(it, 1), "路线册：删缺失站返回 true");
  eq(it.停靠, ["长安 | 194.0, 108.9", "成都 | 30.6, 104.0", "坏站乙", "洛阳"], "路线册：删源 1 只去掉坏站甲");
  ok(removeStopInItem(it, 9) === false, "路线册：越界 srcIndex 返回 false");

  const it2 = bookItem();
  ok(removeStopInItem(it2, 0), "路线册：删首个返回 true");
  eq(it2.停靠, ["坏站甲", "成都 | 30.6, 104.0", "坏站乙", "洛阳"], "路线册：删源 0 只去掉长安");

  const it3 = bookItem();
  ok(removeStopInItem(it3, 4), "路线册：删末个返回 true");
  eq(it3.停靠, ["长安 | 194.0, 108.9", "坏站甲", "成都 | 30.6, 104.0", "坏站乙"], "路线册：删源 4 只去掉洛阳");

  const it4 = bookItem();
  ok(moveStopInItem(it4, 1, 3), "路线册：移动缺失站返回 true");
  eq(it4.停靠, ["长安 | 194.0, 108.9", "成都 | 30.6, 104.0", "坏站乙", "坏站甲", "洛阳"], "路线册：缺失站整段搬走，文本不变");

  const it5 = bookItem();
  ok(moveStopInItem(it5, 0, 4), "路线册：首站移到末尾返回 true");
  eq(it5.停靠, ["坏站甲", "成都 | 30.6, 104.0", "坏站乙", "洛阳", "长安 | 194.0, 108.9"], "路线册：首站落到原文末尾");

  const it6 = bookItem();
  ok(updateInlineStopInItem(it6, 2, 30.1234, 104.5678), "路线册：改内联坐标返回 true");
  eq(it6.停靠, ["长安 | 194.0, 108.9", "坏站甲", "成都 | 30.1234, 104.5678", "坏站乙", "洛阳"], "路线册：只改源 2 那一项的坐标");
  eq(it6.线段样式, [{}, {}, {}, {}], "路线册：改坐标不动线段样式");

  const it7 = bookItem();
  ok(updateInlineStopInItem(it7, 1, 1, 2) === false, "路线册：缺失站拒绝改坐标（不补成地点）");
  eq(it7.停靠, bookItem().停靠, "路线册：拒绝写入时对象原样不动");

  const it8 = bookItem();
  ok(insertStopInItem(it8, 3, "汉中 | 33.0, 107.0"), "路线册：按 srcIndex 插站返回 true");
  eq(it8.停靠, ["长安 | 194.0, 108.9", "坏站甲", "成都 | 30.6, 104.0", "汉中 | 33.0, 107.0", "坏站乙", "洛阳"], "路线册：插到源 3 之前");
  eq(it8.线段样式, [{}, {}, {}, {}, {}], "路线册：插站同步在该段位补空档（段样式约定不变）");
}

// ── ⑥ stopSlots → 原文序号映射：编辑条序号必须等于 srcIndex ────────────────
{
  const stops: RouteStop[] = [
    { name: "长安", lat: 34.3, lng: 108.9, gLat: 34.3, gLng: 108.9, kind: "place", srcIndex: 0 },
    { name: "成都", lat: 30.6, lng: 104.0, gLat: 30.6, gLng: 104.0, kind: "coord", srcIndex: 2 },
    { name: "洛阳", lat: 34.6, lng: 112.4, gLat: 34.6, gLng: 112.4, kind: "place", srcIndex: 4 },
  ];
  const slots: RouteStopSlot[] = [
    { kind: "place", srcIndex: 0, name: "长安", placeId: "p1" },
    { kind: "missing", srcIndex: 1, name: "坏站甲", raw: "坏站甲" },
    { kind: "coord", srcIndex: 2, name: "成都" },
    { kind: "missing", srcIndex: 3, name: "坏站乙", raw: "坏站乙" },
    { kind: "place", srcIndex: 4, name: "洛阳", placeId: "p3" },
  ];
  const route = { stops, stopSlots: slots } as unknown as FangyuRoute;
  const got = routeStopSlots(route);
  eq(got.map((s) => s.srcIndex), [0, 1, 2, 3, 4], "编辑条序号 = 原文行号 srcIndex（不是 stops 数组下标）");
  eq(got.map((s) => s.kind), ["place", "missing", "coord", "missing", "place"], "缺失站占位不丢");
  ok(got[1].kind === "missing" && got[3].kind === "missing", "两条缺失站都在原位");

  // 选中成都（地图手柄命中返回 srcIndex 2）→ 写操作删的就是原文第 3 行
  const chengduSrc = stops[1].srcIndex;
  ok(chengduSrc === 2, "已解析站的下标 1 ≠ 原文序号 2（错位来源）");
  eq(removeStopItem(NOTE, chengduSrc), noteOf(L1, L2, L4, L5), "按 srcIndex 2 删站：删掉成都，两条缺失站原样");

  // 无 stopSlots 的老对象：降级到 stops，但序号仍是 srcIndex（不会被 0..n 覆盖）
  const legacy = { stops } as unknown as FangyuRoute;
  eq(routeStopSlots(legacy).map((s) => s.srcIndex), [0, 2, 4], "老对象没有 stopSlots 时按 stops.srcIndex 降级");
}

console.log(`run61: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
