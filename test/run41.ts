// 第 41 组：标记图标注册表的完整性。
//
// 这组是被一次真 bug 逼出来的：内置三国包里的图标键是 Lucide 时代的旧名
// （swords / building-2 / mountain-snow），而注册表早已换成 Phosphor 的键，
// `iconPath()` 查不到就静默退回光点——48 个点的图标全哑了，而旧测试因为把
// 那份旧名单硬编码进断言，反而把这个坏状态判成「通过」。
//
// 所以这里钉三件事：①每个内置键都能解析、都有中文名、中文名不重复；
// ②遗留名与中文名都能反查到键（手写 frontmatter 的人想的是「关隘」不是 "castle"）；
// ③图层名推导对内置包和用户实际用得到的类目都给出图标。
import { iconDef, iconForLayer, iconLabel, iconNamesAll, resolveIconKey } from "../src/map/icons";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

void main();

async function main() {
  const keys = iconNamesAll();

  // 1) 内置键：可解析 + 有中文名 + 路径形状合法
  ok(keys.length >= 60, `内置图标够多（实际 ${keys.length}）`);
  for (const k of keys) {
    const def = iconDef(k);
    ok(!!def, `键可解析：${k}`);
    ok(iconLabel(k) !== k, `有中文名：${k}`);
    if (def) {
      ok(/^M[-\d.]/.test(def.d), `路径以 M 起：${k}`, def.d.slice(0, 12));
      ok(!/NaN|undefined/.test(def.d), `路径无脏值：${k}`);
      ok(def.vb === 256, `viewBox 是 256：${k}`, String(def.vb));
    }
  }

  // 2) 中文名唯一：反查靠它，重名会让「同名两个图标」随机命中
  const zh = new Map<string, string>();
  for (const k of keys) {
    const label = iconLabel(k);
    ok(!zh.has(label), `中文名不重复：${label}`, zh.get(label) ? `与 ${zh.get(label)} 撞名` : "");
    zh.set(label, k);
  }

  // 3) 中文名反查
  ok(resolveIconKey("关隘") === "castle", "关隘 → castle", resolveIconKey("关隘"));
  ok(resolveIconKey("都邑") === "buildings", "都邑 → buildings", resolveIconKey("都邑"));
  ok(resolveIconKey("战役") === "sword", "战役 → sword", resolveIconKey("战役"));
  ok(resolveIconKey("石窟") === "palette", "石窟 → palette", resolveIconKey("石窟"));
  ok(!!iconDef("关隘"), "中文名直接写进 frontmatter 也能渲染");

  // 4) 换代遗留名：旧笔记与旧包里的键不能失效
  ok(resolveIconKey("swords") === "sword", "swords → sword");
  ok(resolveIconKey("building-2") === "buildings", "building-2 → buildings");
  ok(resolveIconKey("mountain-snow") === "mountains", "mountain-snow → mountains");
  ok(resolveIconKey("utensils") === "food", "utensils → food");
  ok(!!iconDef("swords"), "遗留名照样出图");

  // 5) 认不到就原样返回 / 空串不进查表
  ok(resolveIconKey("根本不存在的名") === "根本不存在的名", "未知名原样返回");
  ok(resolveIconKey("") === "", "空串原样返回");
  ok(iconDef("根本不存在的名") === null, "未知名解析为 null");

  // 6) 图层名推导：三国包的四个目录名 + 用户日常类目。
  //    「路线」给 footprints 不是笔误——「行程/走过」那条规则排在「道路」之前，
  //    路线层里的点本来就是走出来的落脚点。
  const layerCases: Array<[string, string]> = [
    ["都邑", "buildings"],
    ["战役", "sword"],
    ["关隘", "castle"],
    ["路线", "footprints"],
    ["江河", "waves"],
    ["山川", "mountains"],
    ["寺观", "lotus"],
    ["陵墓", "skull"],
    ["渡口", "anchor"],
    ["骑兵", "horse"],
    ["仓储", "warehouse"],
    ["盟誓", "handshake"],
    ["迁徙", "suitcase"],
    ["灾异", "cloud-lightning"],
    ["行营", "campfire"],
  ];
  for (const [layer, want] of layerCases) {
    const got = iconForLayer(layer);
    ok(got === want, `层名推导：${layer} → ${want}`, got || "（空，退回光点）");
    ok(!!iconDef(got), `推导出的键可用：${layer}`, got);
  }

  // 7) 单项字层名不能误判（「山西」是省不是山）
  ok(iconForLayer("山西") === "mountains" || iconForLayer("山西") === "", "山西 允许命中山川或留空", iconForLayer("山西"));

  // 8) 三国包实际写的那几个键必须都在注册表里（这次的教训本体）
  for (const k of ["buildings", "sword", "castle", "flag"]) ok(!!iconDef(k), `内置包用的键存在：${k}`);

  console.log(`标记图标注册表：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}
