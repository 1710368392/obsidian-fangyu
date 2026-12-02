// 第 124 组：删标点时的骨架联动（只断相连的一段；中间点整条消失）。
import { emptyRouteStudio, type RouteSkeleton } from "../src/show/routeStudioModel";
import { detachSkeletonsAtPlace, type DetachAnchor } from "../src/show/routeDetach";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const A: DetachAnchor = { id: "a", lng: 0, lat: 0, name: "甲" };
const M: DetachAnchor = { id: "m", lng: 5, lat: 0, name: "中途" };
const B: DetachAnchor = { id: "b", lng: 10, lat: 0, name: "乙" };
const anchors = new Map([A, M, B].map((x) => [x.id, x]));
const line = Array.from({ length: 11 }, (_, i) => ({ lng: i, lat: 0 }));

function path(fromId: string, toId: string, viaIds: string[] = []): RouteSkeleton {
  return {
    id: "sk", name: "甲 → 乙", presetId: "smooth", fromId, toId, viaIds,
    points: line.map((p) => ({ ...p })), createdAt: 1,
  };
}
function studioWith(sk: RouteSkeleton) {
  const s = emptyRouteStudio();
  s.skeletons.push(sk);
  s.skins[sk.id] = [{ id: "base", name: "主笔", color: "#1b3fa0", width: 2, opacity: 1, dash: "solid", on: true }];
  s.anims[sk.id] = [{ id: "an", mode: "travel", from: 1, to: 2 }];
  s.activeSkeleton = sk.id;
  return s;
}

// ① 两个端点：删一个 → 只剩一个点，没有线，整条删
{
  const s = studioWith(path("a", "b"));
  const r = detachSkeletonsAtPlace(s, "a", anchors);
  ok(r.changed && r.dropped === 1 && s.skeletons.length === 0, "两端骨架删端点后没有线");
  ok(!s.skins.sk && !s.anims.sk, "皮肤/动画跟着删");
  ok(s.activeSkeleton === undefined, "选中项被清空");
}

// ② 有途经：删起点 → 留下 中途→乙 的一段
{
  const s = studioWith(path("a", "b", ["m"]));
  const r = detachSkeletonsAtPlace(s, "a", anchors);
  ok(r.changed && r.trimmed === 1 && r.dropped === 0, "起点删除是截短，不是整条删");
  const sk = s.skeletons[0];
  ok(sk.fromId === "m" && sk.toId === "b", "新起点是原途经点");
  ok(eq(sk.viaIds, []), "已变成端点的途经点从 viaIds 移除");
  ok(sk.points.length === 6 && eq(sk.points[0], { lng: 5, lat: 0 }), "采样点从途经点开始");
  ok(sk.name === "中途 → 乙", "名称按新端点重算");
  ok(!!s.skins.sk && !!s.anims.sk, "皮肤/动画保留");
}

// ③ 删终点 → 留下 甲→中途 的一段
{
  const s = studioWith(path("a", "b", ["m"]));
  const r = detachSkeletonsAtPlace(s, "b", anchors);
  ok(r.trimmed === 1, "终点删除也是截短");
  const sk = s.skeletons[0];
  ok(sk.fromId === "a" && sk.toId === "m", "新终点是原途经点");
  ok(sk.points.length === 6 && eq(sk.points[5], { lng: 5, lat: 0 }), "采样点到途经点为止");
  ok(sk.name === "甲 → 中途", "名称重算");
}

// ④ 删中间途经点 → 两侧都断，整条消失
{
  const s = studioWith(path("a", "b", ["m"]));
  const r = detachSkeletonsAtPlace(s, "m", anchors);
  ok(r.changed && r.dropped === 1 && s.skeletons.length === 0, "中间点删除整条消失");
  ok(!s.skins.sk && !s.anims.sk, "皮肤/动画一起清掉");
}

// ⑤ 多个途经：删起点只砍到第一个途经，后面的途经保留
{
  const far: DetachAnchor = { id: "n", lng: 9, lat: 0, name: "末段" };
  const more = new Map(anchors).set("n", far);
  const s = studioWith(path("a", "b", ["m", "n"]));
  const r = detachSkeletonsAtPlace(s, "a", more);
  ok(r.trimmed === 1, "截短一条");
  const sk = s.skeletons[0];
  ok(sk.fromId === "m" && eq(sk.viaIds, ["n"]), "第一个途经变成起点，其余途经保留");
}

// ⑥ 不相干的点、空 id：不动
{
  const s = studioWith(path("a", "b", ["m"]));
  const before = JSON.stringify(s);
  ok(detachSkeletonsAtPlace(s, "zzz", anchors).changed === false, "不相干的点不改骨架");
  ok(JSON.stringify(s) === before, "对象完全没动");
}

// ⑦ 坐标查不到（索引已失效）：宁可整条删，不留幽灵线
{
  const s = studioWith(path("a", "b", ["m"]));
  const r = detachSkeletonsAtPlace(s, "a", new Map([B].map((x) => [x.id, x])));
  ok(r.changed && s.skeletons.length === 0, "无法定位截断点时整条删");
}

// ⑧ 端点为空的老数据：删途经点仍按中间点处理
{
  const s = studioWith(path("", "", ["m"]));
  const r = detachSkeletonsAtPlace(s, "m", anchors);
  ok(r.dropped === 1 && s.skeletons.length === 0, "老数据删途经点整条删");
}

console.log(fail ? `第 124 组：${pass} 项通过，${fail} 项失败` : `第 124 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
