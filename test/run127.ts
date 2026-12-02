// 第 127 组：骨架 / 皮肤 / 动画作为三种独立演出素材（键、可见性、全量键）。
import { emptyRouteStudio } from "../src/show/routeStudioModel";
import {
  animKey, parseRouteMaterialKey, routeMaterialKeysOf, routeMaterialVisibility,
  showGatesSkeletons, skeletonKey, skinKey,
} from "../src/show/routeMaterials";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function studio() {
  const s = emptyRouteStudio();
  s.skeletons.push({ id: "sk1", name: "甲 → 乙", presetId: "smooth", fromId: "a", toId: "b", viaIds: [],
    createdAt: 1, points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] });
  s.skins.sk1 = [
    { id: "l1", name: "主笔", color: "#1b3fa0", width: 2, opacity: 1, dash: "solid", on: true },
    { id: "l2", name: "副笔", color: "#b04a35", width: 1, opacity: 1, dash: "dashed", on: true },
  ];
  s.anims.sk1 = [
    { id: "a1", mode: "travel", from: 1, to: 2 },
    { id: "a2", mode: "grow", from: 3, to: 4 },
  ];
  return s;
}
const holdOf = (keys: string[], hidden: string[] = []) => ({ keys: new Set(keys), hidden: new Set(hidden) });

// ① 键：三种前缀互不误判，子 id 里的冒号保留
{
  ok(skinKey("sk1", "l1") === "skin:sk1:l1", "皮肤键格式");
  ok(animKey("sk1", "a1") === "anim:sk1:a1", "动画键格式");
  const p1 = parseRouteMaterialKey("skin:sk1:l1");
  ok(!!p1 && p1.kind === "skin" && p1.skeletonId === "sk1" && p1.childId === "l1", "皮肤键可解析");
  const p2 = parseRouteMaterialKey("anim:sk1:a:2");
  ok(!!p2 && p2.kind === "anim" && p2.childId === "a:2", "子 id 带冒号不丢");
  ok(parseRouteMaterialKey("sk:") === null, "空骨架 id 拒绝");
  ok(parseRouteMaterialKey("skin:onlysk") === null, "缺子 id 拒绝");
  ok(parseRouteMaterialKey("p:x") === null && parseRouteMaterialKey("r:x") === null, "非路线素材不误判");
}

// ② 全部键：骨架 + 每个皮肤 + 每段动画
{
  const s = studio();
  const keys = routeMaterialKeysOf(s, s.skeletons[0]);
  ok(eq(keys, ["sk:sk1", "skin:sk1:l1", "skin:sk1:l2", "anim:sk1:a1", "anim:sk1:a2"]), "全量键顺序与内容");
}

// ③ 没有演出：全部照画
{
  const s = studio();
  const v = routeMaterialVisibility(s, s.skeletons[0], null);
  ok(v.draw && v.skeleton && v.skins.length === 2 && v.anims.length === 2, "无演出时全画");
}

// ④ 本场只加了骨架：整条线（皮肤 + 动画）一起画
{
  const s = studio();
  const v = routeMaterialVisibility(s, s.skeletons[0], holdOf(["sk:sk1"]));
  ok(v.draw && v.skeleton, "骨架可见");
  ok(v.skins.length === 2 && v.anims.length === 2, "只加骨架时皮肤动画跟着来");
}

// ⑤ 单独加了皮肤：只画那一层，动画不跟着
{
  const s = studio();
  const v = routeMaterialVisibility(s, s.skeletons[0], holdOf(["skin:sk1:l2"]));
  ok(v.draw && !v.skeleton, "骨架本身没加就不算加入");
  ok(v.skins.length === 1 && v.skins[0].id === "l2", "只画加进来的那层");
  ok(v.anims.length === 0, "动画不跟着皮肤");
}

// ⑥ 单独加了动画：只播那一段，皮肤不画
{
  const s = studio();
  const v = routeMaterialVisibility(s, s.skeletons[0], holdOf(["anim:sk1:a2"]));
  ok(v.draw && !v.skeleton && v.skins.length === 0, "只有动画素材");
  ok(v.anims.length === 1 && v.anims[0].id === "a2", "只播加进来的那段");
}

// ⑦ 本场隐藏：隐藏的皮耦/动画不画
{
  const s = studio();
  const v = routeMaterialVisibility(s, s.skeletons[0], holdOf(["sk:sk1", "skin:sk1:l1", "skin:sk1:l2"], ["skin:sk1:l1"]));
  ok(v.skins.length === 1 && v.skins[0].id === "l2", "本场眼睛关掉的皮肤不画");
  const hiddenAll = routeMaterialVisibility(s, s.skeletons[0], holdOf(["sk:sk1"], ["sk:sk1"]));
  ok(!hiddenAll.draw, "骨架被本场隐藏且没有单独皮肤时不画");
}

// ⑧ 接管判定：三种键都算，标点/路线不算
{
  ok(!showGatesSkeletons([]), "空谱面不接管");
  ok(showGatesSkeletons([["skin:sk1:l1"]]), "皮肤键也触发接管");
  ok(showGatesSkeletons([["anim:sk1:a1"]]), "动画键也触发接管");
  ok(!showGatesSkeletons([["p:a", "r:x"]]), "普通素材不触发");
}

console.log(fail ? `第 127 组：${pass} 项通过，${fail} 项失败` : `第 127 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
