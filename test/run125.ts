// 第 125 组：皮肤表达力（箭头 / 锥度 / 衬底 / 发光）与风格预设。
import {
  emptyRouteStudio, normalizeRouteStudio, SKIN_PRESETS, skinLayersFromPreset,
} from "../src/show/routeStudioModel";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

// ① 归一化：新字段保留并夹进范围，未知枚举回落
{
  const s = normalizeRouteStudio({
    skeletons: [{ id: "sk", fromId: "a", toId: "b", points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] }],
    skins: {
      sk: [
        { id: "l1", color: "#112233", width: 2, opacity: 1, dash: "solid", on: true, arrow: "along", taper: 9, casing: -3, glow: 2 },
        { id: "l2", color: "#112233", width: 2, opacity: 1, dash: "solid", on: true, arrow: "??" },
      ],
    },
  });
  const [a, b] = s.skins.sk;
  ok(a.arrow === "along", "箭头枚举保留");
  ok(a.taper === 1 && a.casing === 0 && a.glow === 1, "锥度/衬底/发光夹进 0–1 / 0–8");
  ok(b.arrow === "none" && b.taper === 0 && b.casing === 0 && b.glow === 0, "缺失/非法字段回落默认");
}

// ② 预设：六套、id 唯一、颜色/箭头与声明一致
{
  ok(SKIN_PRESETS.length >= 6, "至少六套风格预设");
  ok(new Set(SKIN_PRESETS.map((p) => p.id)).size === SKIN_PRESETS.length, "预设 id 不重复");
  const all = SKIN_PRESETS.flatMap((p) => skinLayersFromPreset(p.id));
  ok(new Set(all.map((l) => l.id)).size === all.length, "套用后的层 id 全不重复");
  const march = skinLayersFromPreset("march");
  ok(march.length === 1 && march[0].color === "#1b3fa0" && march[0].arrow === "end", "行军预设带末端箭头");
  const border = skinLayersFromPreset("border");
  ok(border[0].casing === 3, "疆界预设带衬底");
  const beacon = skinLayersFromPreset("beacon");
  ok(beacon[0].glow === 0.8, "烽火预设带发光");
  ok(march[0].on === true, "套用后默认开启");
}

// ③ 未知预设回落第一套；套用不改动其他数据
{
  const s = emptyRouteStudio();
  s.skeletons.push({ id: "sk", name: "甲 → 乙", presetId: "smooth", fromId: "a", toId: "b", viaIds: [], createdAt: 1,
    points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }] });
  s.skins.sk = skinLayersFromPreset("border");
  const before = JSON.stringify(s.skeletons);
  s.skins.sk = skinLayersFromPreset("no-such-preset");
  ok(s.skins.sk[0].name === SKIN_PRESETS[0].layers[0].name, "未知预设回落到第一套");
  ok(JSON.stringify(s.skeletons) === before, "换皮肤不动骨架");
}

console.log(fail ? `第 125 组：${pass} 项通过，${fail} 项失败` : `第 125 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
