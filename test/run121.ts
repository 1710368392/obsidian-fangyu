// 第 121 组：路线工作台 P1（按图志隔离 / 归一化 / 年份语义 / 途经点 / 撤销快照）。
//
//  纯函数契约：DOM、地图投影与指针事件仍需真机验证，这里只锁数据行为。
import {
  captureVias, cloneStudio, defaultAnimWindow, emptyRouteStudio, inYearWindow,
  newRouteSkeleton, normalizeRouteStudio, normalizeRouteStudios, replaceStudio,
  routeStudioOf, skeletonYearWindow, snapVias, studioForSave, DEFAULT_ATLAS_ID,
  type RouteStudioData,
} from "../src/show/routeStudioModel";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pt = (x: number, y: number) => ({ x, y });

// ① 归一化：坏点/空骨架/缺皮肤/脏 activeSkeleton 都被挡住
{
  const raw = {
    customPresets: [
      { id: "p1", name: "自定义", curve: "smooth", spacing: 999, snapPx: -5 },
      { id: "", name: "无 id" },
      { id: "p2", curve: "???" },
    ],
    skeletons: [
      { id: "sk1", fromId: "a", toId: "b", points: [{ lng: 1, lat: 2 }, { lng: 3, lat: 4 }], viaIds: ["v1", 2, ""] },
      { id: "sk2", points: [{ lng: 1, lat: 2 }] },
      { id: "sk3", points: [{ lng: "x", lat: 2 }, { lng: 3, lat: 4 }] },
      null,
    ],
    skins: { sk1: [{ id: "base", color: "红色", width: 99, opacity: 9, dash: "wavy" }] },
    anims: { sk1: [{ id: "a1", mode: "??", from: 30, to: 10 }] },
    activeSkeleton: "nope",
    activePreset: "smooth",
  };
  const n = normalizeRouteStudio(raw);
  ok(n.skeletons.length === 1 && n.skeletons[0].id === "sk1", "点不足/非数值坐标/空项被丢弃");
  ok(eq(n.skeletons[0].viaIds, ["v1"]), "途经 id 只留字符串");
  ok(n.customPresets.length === 2, "无 id 的预设被丢弃");
  ok(n.customPresets[0].spacing === 120 && n.customPresets[0].snapPx === 0, "数字夹进有意义范围");
  ok(n.customPresets[1].curve === "smooth" && n.customPresets[1].name === "自定义笔刷", "缺字段回落默认");
  ok(n.skins.sk1[0].color === "#1b3fa0" && n.skins.sk1[0].width === 16 && n.skins.sk1[0].opacity === 1, "皮肤层坏值消毒");
  ok(n.anims.sk1[0].from === 10 && n.anims.sk1[0].to === 30, "动画区间自动正序");
  ok(n.anims.sk1[0].mode === "travel", "未知动画模式回落点沿线走");
  ok(n.activeSkeleton === "sk1", "activeSkeleton 失效时回落到第一条");
  ok(!("activePreset" in n), "归一化时剥掉仅内存态的 activePreset");
  ok(eq(normalizeRouteStudio(emptyRouteStudio()), emptyRouteStudio()), "空数据往返不变");
}

// ② 按图志隔离：旧全局一份只迁移给第一个取用的图志
{
  const settings: { activeAtlasId?: string; routeStudio?: RouteStudioData; routeStudios?: Record<string, RouteStudioData> } = {
    activeAtlasId: "atlas_a",
    routeStudio: { customPresets: [], skeletons: [], skins: {}, anims: {}, activeSkeleton: "sk_old" },
  };
  const a = routeStudioOf(settings);
  ok(a !== undefined && settings.routeStudios?.atlas_a === a, "首次取用把旧数据迁到当前图志");
  ok(!("routeStudio" in settings), "迁移后旧字段被移除，不会二次迁移");
  a.skeletons.push(newRouteSkeleton({
    id: "sk_a", fromId: "a", toId: "b", fromName: "甲", toName: "乙",
    presetId: "smooth", points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }], createdAt: 1,
  }));
  settings.activeAtlasId = "atlas_b";
  const b = routeStudioOf(settings);
  ok(b.skeletons.length === 0, "换图志看不到别人的骨架");
  ok(settings.routeStudios?.atlas_a.skeletons.length === 1, "原图志数据仍在");
  settings.activeAtlasId = undefined as unknown as string;
  ok(routeStudioOf(settings) === b || !!settings.routeStudios?.["atlas_system_earth"], "没有 activeAtlasId 时落到系统图志键");
}

// ③ 启动归一化：没变化就不改，有脏数据才改
{
  const good = { routeStudios: { atlas_a: emptyRouteStudio() } };
  ok(normalizeRouteStudios(good) === false, "干净数据不触发写盘");
  const dirty = { routeStudios: { atlas_a: { skeletons: [{ id: "sk", points: [] }] } as unknown as RouteStudioData } };
  ok(normalizeRouteStudios(dirty) === true, "脏数据被标记为需要写盘");
  ok(dirty.routeStudios.atlas_a.skeletons.length === 0, "启动消毒真正生效");
  const legacy = { routeStudio: { skeletons: [{ id: "x", points: [] }] } as unknown as RouteStudioData };
  ok(normalizeRouteStudios(legacy) === true, "旧全局字段也会被消毒");
}

// ④ 写盘副本：两类存储里的 activePreset 都剥掉，其余字段不动
{
  const settings = {
    routeStudio: { ...emptyRouteStudio(), activePreset: "smooth" },
    routeStudios: {
      atlas_a: { ...emptyRouteStudio(), activePreset: "poly", activeSkeleton: "sk1" },
      atlas_b: emptyRouteStudio(),
    },
  };
  const saved = studioForSave(settings);
  ok(!("activePreset" in (saved.routeStudio as RouteStudioData)), "旧字段写盘剥掉 activePreset");
  ok(!("activePreset" in saved.routeStudios!.atlas_a), "按图志存储同样剥掉");
  ok(saved.routeStudios!.atlas_a.activeSkeleton === "sk1" && !!saved.routeStudios!.atlas_b, "其余字段原样保留");
  ok(settings.routeStudios.atlas_a.activePreset === "poly", "不改内存对象");
  ok(studioForSave({ x: 1 }).x === 1, "没有工作台数据的设置原样通过");
}

// ⑤ 年份语义：素材区间优先，其次本场，最后当前年份 +30
{
  ok(eq(skeletonYearWindow({ fromRange: { start: 200, end: 280 }, toRange: { start: 250, end: 300 } }), { start: 250, end: 280 }), "两端区间取交集");
  ok(eq(skeletonYearWindow({ fromRange: { start: 200, end: 210 }, toRange: { start: 260, end: 280 } }), { start: 200, end: 280 }), "无交集退化为并集");
  ok(eq(skeletonYearWindow({ fromRange: { start: 300, end: 200 } }), { start: 200, end: 300 }), "倒序区间自动正序");
  ok(eq(skeletonYearWindow({ sceneRange: { start: 618, end: 907 } }), { start: 618, end: 907 }), "没有素材区间时用本场");
  ok(skeletonYearWindow({}) === null, "三者都没有 = 不按年份裁剪");
  ok(eq(defaultAnimWindow({ fromRange: { start: 200, end: 260 }, toRange: { start: 210, end: 300 } }), { start: 210, end: 260 }), "动画默认取素材交集");
  ok(eq(defaultAnimWindow({ currentYear: 190 }), { start: 190, end: 220 }), "没有区间时从当前年份起 30 年");
  const fallback = defaultAnimWindow({});
  ok(fallback.start !== 0 || fallback.end !== 10, "不再回落到 0–10 的占位值");
  ok(inYearWindow(null, { start: 1, end: 2 }), "未选年代时常显");
  ok(inYearWindow(5, null), "没有窗口时常显");
  ok(inYearWindow(5, { start: 1, end: 10 }) && !inYearWindow(11, { start: 1, end: 10 }), "窗口边界内才画");
}

// ⑥ 途经点：抓取按沿线顺序去重，吸附把路径钉到标点上
{
  const path = [pt(0, 0), pt(10, 0), pt(20, 0), pt(30, 0)];
  const cands = [
    { id: "v1", ...pt(10.5, 0.5) },
    { id: "v2", ...pt(20, 4) },
    { id: "far", ...pt(60, 60) },
    { id: "end", ...pt(30, 0) },
  ];
  const ids = captureVias(path, cands, 6, ["end"]);
  ok(eq(ids, ["v1", "v2"]), "吸附半径内按沿线顺序去重，端点排除");
  ok(eq(captureVias(path, cands, 0.5, ["end"]), []), "半径外不抓取");
  ok(eq(captureVias([], cands, 6, []), []), "空轨迹不抓取");

  const snapped = snapVias(path, [pt(10.2, 0.4), pt(20, 3.5)], 6);
  ok(eq(snapped[1], pt(10.2, 0.4)) && eq(snapped[2], pt(20, 3.5)), "路径经过途经点");
  ok(eq(snapped[0], path[0]) && eq(snapped[3], path[3]), "首尾不被途经点搬走");
  const untouched = snapVias(path, [pt(0, 500)], 6);
  ok(eq(untouched, path), "离路径太远的途经点不扭曲几何");
  const ordered = snapVias(path, [pt(30, 0), pt(10, 0)], 6);
  ok(eq(ordered[1], pt(10, 0)) && eq(ordered[3], pt(30, 0)), "多个途经点按顺序各自吸附");
}

// ⑦ 撤销快照：深拷贝，回填保留外部引用
{
  const live = emptyRouteStudio();
  live.skeletons.push(newRouteSkeleton({
    id: "sk", fromId: "a", toId: "b", fromName: "甲", toName: "乙",
    presetId: "smooth", points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }], createdAt: 1, viaIds: ["v"],
  }));
  live.skins.sk = [{ id: "base", name: "主笔", color: "#1b3fa0", width: 2.4, opacity: 1, dash: "solid", on: true }];
  const snap = cloneStudio(live);
  live.skeletons[0].viaIds.push("v2");
  live.skins.sk = [];
  ok(snap.skeletons[0].viaIds.length === 1 && snap.skins.sk.length === 1, "快照与活对象互不影响");
  replaceStudio(live, snap);
  ok(live.skeletons[0].viaIds.length === 1 && live.skins.sk.length === 1, "回填恢复快照内容");
  ok(eq(live, snap), "回填后与快照一致");
  ok(DEFAULT_ATLAS_ID === "atlas_system_earth", "默认图志 id 与 atlasStore 对齐");
}

console.log(fail ? `第 121 组：${pass} 项通过，${fail} 项失败` : `第 121 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
