// 第 109 组：II-1/II-2 点级名字开关、浓度、偏好锚位。
// 没写新字段的老笔记行为不变；选中/悬停仍强制出名字。
import { parsePlaceStyle, type Place } from "../src/index/placeIndex";
import { applyPlaceAppearance } from "../src/write/placeAppearance";
import { PlaceLabelCtx, planPlaceLabels } from "../src/map/render/placeLabels";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

{
  ok(parsePlaceStyle({}) === undefined, "空样式块仍是 undefined");
  const st = parsePlaceStyle({ 显示名字: "关", 名字透明度: 0.45, 名字锚位: "下" });
  ok(st?.showLabel === false, "显示名字：关");
  ok(st?.labelAlpha === 0.45, "名字透明度解析");
  ok(st?.labelAnchor === "bottom", "中文锚位解析");
  const en = parsePlaceStyle({ showLabel: "开", labelAlpha: 2, labelAnchor: "top" });
  ok(en?.showLabel === true, "英文键与「开」写法");
  ok(en?.labelAlpha === 1 && en?.labelAnchor === "top", "越界浓度钳到 1，英文锚位照认");
  const bad = parsePlaceStyle({ 显示名字: "也许", 名字透明度: "x", 名字锚位: "斜上" });
  ok(bad === undefined, "三个非法值全部丢弃，不渲染出怪东西");
}

{
  const raw = "---\n类型: 地点\n坐标: 34.62, 112.45\n---\n\n# 洛阳\n正文";
  const out = applyPlaceAppearance(raw, {
    kind: "replace",
    style: { showLabel: false, labelAlpha: 0.6, labelAnchor: "bottom" },
  });
  ok(!!out && out.includes("显示名字: 关"), "整块重写写出显示名字");
  ok(!!out && out.includes("名字透明度: 0.6"), "整块重写写出名字浓度");
  ok(!!out && out.includes("名字锚位: 下"), "整块重写写出中文锚位");
  ok(!!out && out.includes("坐标: 34.62, 112.45") && out.includes("# 洛阳"), "其余 frontmatter 与正文一字不动");
  const patched = applyPlaceAppearance(out!, { kind: "patch", patch: { showLabel: true } });
  ok(!!patched && patched.includes("显示名字: 开"), "单键补丁只改显示名字");
  ok(!!patched && patched.includes("名字锚位: 下"), "单键补丁不动其它新键");
}

function mk(id: string, x: number, y: number, style?: Place["style"]): Place {
  return { id, path: `${id}.md`, title: id, label: id, gLng: x, gLat: y, weight: 3, layer: id, style } as unknown as Place;
}
const measure = { width: (t: string, size: number) => t.length * size };
function ctxOf(places: Place[], over: Partial<PlaceLabelCtx> = {}): PlaceLabelCtx {
  return {
    w: 1000, h: 800, globeActive: false, playing: false, degraded: false, tier: 0,
    selectedId: null, hoverId: null,
    visiblePlaces: () => places,
    opacityOf: () => 1,
    labelOf: (p) => (p as Place).label || (p as Place).title,
    project: (p) => ({ x: p.gLng, y: p.gLat }),
    placed: [],
    ...over,
  };
}

{
  const hidden = mk("hidden", 100, 100, { showLabel: false });
  const normal = mk("normal", 600, 300);
  let plan = planPlaceLabels(ctxOf([hidden, normal]), measure);
  ok(plan.length === 1 && plan[0].place.id === "normal", "隐藏的名字不出，别的点照常");
  plan = planPlaceLabels(ctxOf([hidden, normal], { selectedId: "hidden" }), measure);
  ok(plan.some((L) => L.place.id === "hidden"), "选中仍强制出名字");
  plan = planPlaceLabels(ctxOf([hidden, normal], { hoverId: "hidden" }), measure);
  ok(plan.some((L) => L.place.id === "hidden"), "悬停仍强制出名字");
  const zero = mk("zero", 100, 100, { labelAlpha: 0 });
  plan = planPlaceLabels(ctxOf([zero]), measure);
  ok(plan.length === 0, "浓度 0 等于不显示名字");
}

{
  const full = mk("full", 200, 200);
  const half = mk("half", 800, 200, { labelAlpha: 0.5 });
  const plan = planPlaceLabels(ctxOf([full, half]), measure);
  const aFull = plan.find((L) => L.place.id === "full")!.alpha;
  const aHalf = plan.find((L) => L.place.id === "half")!.alpha;
  ok(Math.abs(aHalf / aFull - 0.5) < 0.01, "浓度 0.5 正好压掉一半", `${aHalf.toFixed(3)}/${aFull.toFixed(3)}`);
}

{
  const pref = mk("pref", 500, 400, { labelAnchor: "bottom" });
  const plan = planPlaceLabels(ctxOf([pref]), measure);
  ok(plan.length === 1 && plan[0].anchor === "bottom", "偏好锚位先生效");
  const blocked = mk("blocked", 500, 400, { labelAnchor: "bottom" });
  const other = mk("other", 500, 400, { labelAnchor: "bottom" });
  const plan2 = planPlaceLabels(ctxOf([blocked, other]), measure);
  ok(plan2.length === 2 && plan2[0].anchor === "bottom" && plan2[1].anchor !== "bottom", "偏好撞了仍换锚位，名字不丢");
}

console.log(`第 109 组：点级名字开关与锚位（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
