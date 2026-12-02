// 第 128 组：拖入演出台时线素材的时间窗。
import { emptyRouteStudio } from "../src/show/routeStudioModel";
import { materialYearWindow } from "../src/show/routeMaterials";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

const s = emptyRouteStudio();
s.skeletons.push({
  id: "sk1", name: "甲 → 乙", presetId: "smooth", fromId: "a", toId: "b", viaIds: [],
  createdAt: 1, points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }],
});
s.skins.sk1 = [{ id: "l1", name: "主笔", color: "#1b3fa0", width: 2, opacity: 1, dash: "solid", on: true }];
s.anims.sk1 = [{ id: "a1", mode: "travel", from: 200, to: 210 }];

const ranges = { fromRange: { start: 190, end: 196 }, toRange: { start: 184, end: 280 }, sceneRange: { start: 1, end: 2 } };

// 骨架与皮肤取骨架年份窗（两端交集）
{
  const skWin = materialYearWindow(s, "sk:sk1", ranges);
  ok(skWin.start === 190 && skWin.end === 196, "骨架取两端交集");
  const skinWin = materialYearWindow(s, "skin:sk1:l1", ranges);
  ok(skinWin.start === 190 && skinWin.end === 196, "皮肤跟骨架同窗");
}

// 动画取自己的起止年
{
  const animWin = materialYearWindow(s, "anim:sk1:a1", ranges);
  ok(animWin.start === 200 && animWin.end === 210, "动画用自己的起止年");
}

// 没有区间 / 找不到：返回空窗，让调用方回落落点
{
  const noRange = materialYearWindow(s, "sk:sk1", {});
  ok(noRange.start === null && noRange.end === null, "没有区间时返回空窗");
  ok(materialYearWindow(s, "sk:nope", ranges).start === null, "未知骨架返回空窗");
  ok(materialYearWindow(s, "skin:sk1:nope", ranges).start === null, "未知皮肤返回空窗");
  ok(materialYearWindow(s, "p:abc", ranges).start === null, "非线素材返回空窗");
  ok(materialYearWindow(s, "anim:sk1:nope", ranges).start === null, "未知动画返回空窗");
}

console.log(fail ? `第 128 组：${pass} 项通过，${fail} 项失败` : `第 128 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
