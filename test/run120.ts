// 第 120 组：路线工作台 B 第一版 P0（静态可测部分）。
//
//  覆盖：端点以命中标点投影为准 / curve 真实参与采样与形状 / snapPx 吸附半径 /
//        pointercancel 取消语义 / 球背拒绝 / activePreset 只活内存且写盘剥离 /
//        骨架提交字段。渲染与指针事件仍需真机验证，这里只锁纯函数契约。
import {
  activeDrawPreset, canCommitSketch, drawPathVisible, enterRouteDraw, exitRouteDraw,
  nearestSnapIndex, newRouteSkeleton, sampledByCurve, shapedByCurve, studioForSave,
  stripStaleDrawPreset, withSketchEndpoints,
} from "../src/show/routeStudioModel";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const p = (x: number, y: number) => ({ x, y });

// ① 端点：首尾一律换成命中点的投影中心，空轨迹/重复点都稳
{
  const s = p(1, 1);
  const e = p(20, 20);
  ok(eq(withSketchEndpoints([], s, e), [s, e]), "空采样补成起终点");
  const got = withSketchEndpoints([p(3, 3), p(10, 10)], s, e);
  ok(eq(got[0], s) && eq(got[got.length - 1], e), "起终点用投影中心，不取按下/松手像素");
  const dedup = withSketchEndpoints([p(1, 1), p(1.004, 1.004), p(2, 2)], s, p(2.002, 2.002));
  ok(dedup.length === 2 && eq(dedup[1], p(2.002, 2.002)), "重复采样被折叠，终点取投影值");
  ok(withSketchEndpoints([p(5, 5)], s, s).length === 1, "两端同点时只留一个");
}

// ② curve 参与采样：line 只留两端，poly/smooth 保留采样
{
  const pts = [p(0, 0), p(5, 1), p(10, 2)];
  ok(eq(sampledByCurve(pts, "line"), [p(0, 0), p(10, 2)]), "直线预设采样只留两端");
  ok(eq(sampledByCurve(pts, "poly"), pts), "折线预设保留手绘采样");
  ok(eq(sampledByCurve(pts, "smooth"), pts), "平滑预设保留采样，形状交给渲染");
  ok(sampledByCurve([], "line").length === 0, "空轨迹不凭空造点");
}

// ③ curve 参与形状：smooth 走 Chaikin 切角，首尾不动，结果确定
{
  const pts = [p(0, 0), p(10, 0), p(20, 0)];
  ok(eq(shapedByCurve(pts, "line"), pts), "直线形状原样");
  ok(eq(shapedByCurve(pts, "poly"), pts), "折线形状原样");
  const shaped = shapedByCurve(pts, "smooth");
  ok(shaped.length === 6 && eq(shaped[0], pts[0]) && eq(shaped[5], pts[2]), "平滑切角且不移动端点");
  ok(shaped[1].x === 2.5 && shaped[2].x === 7.5, "平滑点是相邻采样点的 1/4、3/4 插值");
  ok(eq(shaped, shapedByCurve(pts, "smooth")), "形状计算是确定性的");
  ok(eq(shapedByCurve([p(0, 0), p(1, 1)], "smooth"), [p(0, 0), p(1, 1)]), "两点不做平滑");
}

// ④ snapPx 真正生效：半径外不吸附，半径内取最近，非法半径有兜底
{
  const cands = [p(0, 0), p(10, 0), p(30, 0)];
  ok(nearestSnapIndex(cands, 11, 1, 5) === 1, "吸附半径内命中最近终点");
  ok(nearestSnapIndex(cands, 40, 0, 5) === -1, "半径外返回 -1");
  ok(nearestSnapIndex(cands, 9, 0, 0) === 1, "非法半径回落到默认值");
  ok(nearestSnapIndex([], 0, 0, 12) === -1, "没有候选不吸附");
}

// ⑤ 取消语义：pointercancel / 没终点 / 非绘制态都不提交
{
  const base = { cancelled: false, hasTarget: true, drawMode: true };
  ok(canCommitSketch(base), "绘制态松手在终点 → 提交");
  ok(!canCommitSketch({ ...base, cancelled: true }), "pointercancel 永远不提交");
  ok(!canCommitSketch({ ...base, hasTarget: false }), "没命中终点不提交");
  ok(!canCommitSketch({ ...base, drawMode: false }), "普通 Alt 连线不走工作台提交");
}

// ⑥ 球模式：任一样本落在背面就拒绝提交
{
  ok(drawPathVisible([true, true, true]), "全可见路径可提交");
  ok(!drawPathVisible([]) && !drawPathVisible([true]), "空/单点路径拒绝");
  ok(!drawPathVisible([true, false, true]), "跨背面路径拒绝");
}

// ⑦ activePreset：只在内存里，旧数据的残留值会被剥掉，写盘副本也干净
{
  ok(activeDrawPreset() === undefined, "初始不处于绘制态（Alt 语义不变）");
  enterRouteDraw("smooth");
  ok(activeDrawPreset() === "smooth", "显式选画笔才进绘制态");
  exitRouteDraw();
  ok(activeDrawPreset() === undefined, "退出绘制态清空内存标记");

  const settings = {
    activeScene: "故事/测试.md",
    routeStudio: {
      customPresets: [], skeletons: [], skins: {}, anims: {},
      activePreset: "smooth", activeSkeleton: "sk_1",
    },
  };
  const saved = studioForSave(settings);
  ok(!("activePreset" in saved.routeStudio), "写盘副本剥掉 activePreset");
  ok(saved.routeStudio.activeSkeleton === "sk_1" && saved.activeScene === "故事/测试.md", "其他字段原样保留");
  ok(settings.routeStudio.activePreset === "smooth", "写盘副本不改动内存对象");
  stripStaleDrawPreset(settings.routeStudio);
  ok(!("activePreset" in settings.routeStudio), "旧数据残留值被剥掉");
  const noStudio: { x: number } = { x: 1 };
  ok(studioForSave(noStudio).x === 1, "没有 routeStudio 的设置原样通过");
}

// ⑧ 提交字段：骨架单一组装入口
{
  const pts = [{ lng: 1, lat: 2 }, { lng: 3, lat: 4 }];
  const sk = newRouteSkeleton({
    id: "sk_1", fromId: "a", toId: "b", fromName: "甲", toName: "乙",
    presetId: "poly", points: pts, createdAt: 123,
  });
  ok(sk.id === "sk_1" && sk.fromId === "a" && sk.toId === "b", "骨架 id / 两端引用正确");
  ok(sk.name === "甲 → 乙" && sk.presetId === "poly" && sk.createdAt === 123, "名称 / 预设 / 时间正确");
  ok(eq(sk.viaIds, []) && eq(sk.points, pts), "途经与采样点原样带上");
}

console.log(fail ? `第 120 组：${pass} 项通过，${fail} 项失败` : `第 120 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
