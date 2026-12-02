// 第 126 组：骨架作为演出素材（键 / 行信息 / 接管判定 / 入轨）。
import { emptyRouteStudio } from "../src/show/routeStudioModel";
import {
  appendKeysToLanes, isSkeletonKey, skeletonIdOf, skeletonKey, skeletonRowInfo,
  skeletonVisibleInShow, showGatesSkeletons,
} from "../src/show/routeMaterials";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const sk = {
  id: "sk_1", name: "甲 → 乙", presetId: "smooth", fromId: "a", toId: "b",
  viaIds: [], createdAt: 1, points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }],
};

// ① 键：可读回、不误判别的类型
{
  ok(skeletonKey("sk_1") === "sk:sk_1", "键前缀固定");
  ok(isSkeletonKey("sk:sk_1") && !isSkeletonKey("p:sk_1") && !isSkeletonKey("skin:sk_1"), "只认 sk:");
  ok(skeletonIdOf("sk:sk_1") === "sk_1" && skeletonIdOf("p:x") === "", "能取回 id");
}

// ② 行信息：年份窗与皮肤颜色跟地图同口径
{
  const studio = emptyRouteStudio();
  studio.skins.sk_1 = [{ id: "base", name: "主笔", color: "#b04a35", width: 2, opacity: 1, dash: "solid", on: false },
    { id: "b2", name: "副笔", color: "#1b3fa0", width: 1, opacity: 1, dash: "solid", on: true }];
  const row = skeletonRowInfo(sk, studio, { fromRange: { start: 200, end: 280 }, toRange: { start: 250, end: 300 } });
  ok(row.key === "sk:sk_1" && row.name === "甲 → 乙", "键与名字");
  ok(row.start === 250 && row.end === 280, "时间窗取两端交集");
  ok(row.color === "#1b3fa0", "取第一个开启的皮肤颜色");
  const noSkin = skeletonRowInfo(sk, undefined, {});
  ok(noSkin.start === null && noSkin.end === null, "没有区间就常显");
  ok(noSkin.color === "#1b3fa0", "没有皮肤给默认色");
}

// ③ 接管判定：只有谱面里真写了 sk: 才接管
{
  ok(!showGatesSkeletons([]), "空谱面不接管");
  ok(!showGatesSkeletons([["p:a", "r:x"], []]), "只有标点/路线不接管（老演出不受影响）");
  ok(showGatesSkeletons([["p:a"], ["sk:sk_1"]]), "出现骨架就开始接管");
  const hold = { keys: new Set(["sk:sk_1"]), hidden: new Set<string>() };
  ok(skeletonVisibleInShow("sk:sk_1", null), "没有演出时全部可见");
  ok(skeletonVisibleInShow("sk:sk_1", hold), "进了本场就可见");
  ok(!skeletonVisibleInShow("sk:other", hold), "没进本场不画");
  ok(!skeletonVisibleInShow("sk:sk_1", { keys: hold.keys, hidden: new Set(["sk:sk_1"]) }), "本场隐藏不画");
}

// ④ 入轨：去重、放最后一条非空轨、全空就新建、不改入参
{
  const lanes = [["p:a"], ["r:x"], []];
  const next = appendKeysToLanes(lanes, ["sk:sk_1", "sk:sk_2"]);
  ok(eq(next[1], ["r:x", "sk:sk_1", "sk:sk_2"]), "追加到最后一条非空轨");
  ok(eq(lanes[1], ["r:x"]), "不改原数组");
  const dup = appendKeysToLanes([["sk:sk_1"]], ["sk:sk_1"]);
  ok(eq(dup, [["sk:sk_1"]]), "已在轨里不重复加");
  const empty = appendKeysToLanes([[]], ["sk:sk_1"]);
  ok(eq(empty, [["sk:sk_1"]]), "全空时新建一条");
  ok(eq(appendKeysToLanes([], ["sk:sk_1"]), [["sk:sk_1"]]), "空谱表也能加");
}

console.log(fail ? `第 126 组：${pass} 项通过，${fail} 项失败` : `第 126 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
