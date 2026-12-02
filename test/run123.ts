// 第 123 组：骨架引用体检与清理（坏引用、孤儿皮肤/动画、id 唯一性）。
import { emptyRouteStudio } from "../src/show/routeStudioModel";
import { cleanRouteHealth, newSkeletonId, routeHealthOf } from "../src/show/routeHealth";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function studio() {
  const s = emptyRouteStudio();
  s.skeletons.push(
    { id: "sk_ok", name: "甲 → 乙", presetId: "smooth", fromId: "p1", toId: "p2", viaIds: ["p3"], createdAt: 1,
      points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] },
    { id: "sk_bad_from", name: "断头", presetId: "smooth", fromId: "gone1", toId: "p2", viaIds: [], createdAt: 2,
      points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] },
    { id: "sk_bad_to", name: "断尾", presetId: "smooth", fromId: "p1", toId: "gone2", viaIds: [], createdAt: 3,
      points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] },
  );
  s.skins.sk_ok = [{ id: "base", name: "主笔", color: "#1b3fa0", width: 2.4, opacity: 1, dash: "solid", on: true }];
  s.anims.sk_ok = [{ id: "a1", mode: "travel", from: 1, to: 2 }];
  s.skins.sk_ghost = [{ id: "base", name: "孤儿", color: "#1b3fa0", width: 2, opacity: 1, dash: "solid", on: true }];
  s.anims.sk_ghost = [{ id: "a2", mode: "grow", from: 1, to: 2 }];
  return s;
}
const ids = new Set(["p1", "p2", "p3"]);

// ① 体检：端点、途经、孤儿分别报出来
{
  const s = studio();
  s.skeletons[0].viaIds = ["p3", "gone3"];
  const r = routeHealthOf(s, ids);
  ok(r.total === 3, "总数正确");
  ok(eq(r.brokenSkeletons.sort(), ["sk_bad_from", "sk_bad_to"]), "两个端点失效的骨架被标出");
  ok(r.missing.filter((m) => m.kind === "from").length === 1, "起点缺失记一条");
  ok(r.missing.filter((m) => m.kind === "to").length === 1, "终点缺失记一条");
  ok(r.missing.filter((m) => m.kind === "via").map((m) => m.refId).join(",") === "gone3", "途经缺失只报真没的");
  ok(eq(r.orphanSkins, ["sk_ghost"]) && eq(r.orphanAnims, ["sk_ghost"]), "孤儿皮肤/动画各自报出");
  ok(r.clean === false, "有问题时 clean=false");
  const okOnly = routeHealthOf(studio(), new Set(["p1", "p2", "p3", "gone1", "gone2"]));
  ok(okOnly.clean === false, "孤儿皮肤也算不干净");
}

// ② 清理：删断头断尾、摘失效途经、清孤儿，健康骨架保留
{
  const s = studio();
  s.skeletons[0].viaIds = ["p3", "gone3"];
  const r = cleanRouteHealth(s, ids);
  ok(r.droppedSkeletons === 2, "两条端点失效的骨架被删");
  ok(r.droppedVias === 1, "失效途经被摘掉");
  ok(r.droppedOrphans === 2, "孤儿皮肤与动画都被清掉");
  ok(s.skeletons.length === 1 && s.skeletons[0].id === "sk_ok", "健康骨架保留");
  ok(eq(s.skeletons[0].viaIds, ["p3"]), "有效途经保留");
  ok(!!s.skins.sk_ok && !s.skins.sk_ghost, "皮肤只留活骨架的");
  ok(routeHealthOf(s, ids).clean === true, "清理后体检通过");
}

// ③ 边界：没有骨架、端点为空、activeSkeleton 失效
{
  const empty = emptyRouteStudio();
  ok(routeHealthOf(empty, ids).clean, "空工作台是干净的");
  const legacy = emptyRouteStudio();
  legacy.skeletons.push({ id: "sk_x", name: "老数据", presetId: "smooth", fromId: "", toId: "", viaIds: [], createdAt: 0,
    points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] });
  ok(routeHealthOf(legacy, ids).clean, "没写端点（老数据）不算坏引用");
  legacy.activeSkeleton = "sk_x";
  cleanRouteHealth(legacy, ids);
  ok(legacy.activeSkeleton === "sk_x", "存活的骨架不会被顺手取消选中");
  const gone = studio();
  gone.activeSkeleton = "sk_bad_from";
  cleanRouteHealth(gone, ids);
  ok(gone.activeSkeleton === "sk_ok", "选中项被删后回落到第一条存活骨架");
}

// ④ id 唯一性：连续 500 次不重复
{
  const seen = new Set<string>();
  for (let i = 0; i < 500; i++) seen.add(newSkeletonId());
  ok(seen.size === 500, "500 次生成无重复", String(seen.size));
  ok([...seen].every((id) => id.startsWith("sk_")), "id 前缀稳定");
}

console.log(fail ? `第 123 组：${pass} 项通过，${fail} 项失败` : `第 123 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
