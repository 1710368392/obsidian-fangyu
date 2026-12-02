// 第 122 组：骨架的笔记层镜像与包导入合并。
//
//  覆盖：笔记往返（坐标取 5 位、皮肤/动画跟随）、类型校验、笔记为真源的合并、
//        包导入只增不覆盖与 id 冲突改名。
import { emptyRouteStudio, normalizeRouteStudio, type RouteStudioData } from "../src/show/routeStudioModel";
import { mergeSkeletonNote, parseSkeletonNote, skeletonNotePath, skeletonNoteText } from "../src/show/routeSkeletonNote";
import { mergePackedStudio } from "../src/show/routeStudioTransfer";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function studioWith(): RouteStudioData {
  const s = emptyRouteStudio();
  s.skeletons.push({
    id: "sk_1", name: "甲 → 乙", presetId: "smooth", fromId: "p1", toId: "p2",
    viaIds: ["v1", "v2"], createdAt: 100,
    points: [{ lng: 116.123456789, lat: 39.987654321 }, { lng: 117, lat: 40 }],
  });
  s.skins.sk_1 = [{ id: "base", name: "主笔", color: "#1b3fa0", width: 2.4, opacity: 0.8, dash: "dashed", on: true }];
  s.anims.sk_1 = [{ id: "a1", mode: "grow", from: 190, to: 280 }];
  s.activeSkeleton = "sk_1";
  return s;
}

// ① 路径与往返：坐标取 5 位，其余字段原样
{
  ok(skeletonNotePath("atlas_system_earth") === "方舆/骨架/atlas_system_earth.md", "笔记路径按图志 id 生成");
  ok(skeletonNotePath("bad/id:name") === "方舆/骨架/bad_id_name.md", "非法字符被替换");
  const text = skeletonNoteText("atlas_x", studioWith());
  const parsed = parseSkeletonNote(text);
  ok(!!parsed, "导出文本能被读回");
  const p = parsed!;
  ok(p.atlasId === "atlas_x", "图志 id 保留");
  ok(p.studio.skeletons.length === 1, "骨架数一致");
  const sk = p.studio.skeletons[0];
  ok(sk.id === "sk_1" && sk.name === "甲 → 乙" && sk.presetId === "smooth", "骨架身份字段一致");
  ok(eq(sk.viaIds, ["v1", "v2"]), "途经点一致");
  ok(sk.points[0].lng === 116.12346 && sk.points[0].lat === 39.98765, "坐标取 5 位");
  ok(p.studio.skins.sk_1[0].color === "#1b3fa0" && p.studio.skins.sk_1[0].dash === "dashed", "皮肤跟随骨架");
  ok(p.studio.anims.sk_1[0].mode === "grow" && p.studio.anims.sk_1[0].to === 280, "动画跟随骨架");
}

// ② 类型与坏数据：不是骨架表 / 没有 frontmatter 一律拒绝
{
  ok(parseSkeletonNote("# 没有 frontmatter") === null, "没有 frontmatter 返回 null");
  ok(parseSkeletonNote("---\n类型: 路线册\n图志: a\n骨架: []\n---\n") === null, "类型不对返回 null");
  ok(parseSkeletonNote("---\n类型: 骨架表\n骨架: []\n---\n") === null, "缺图志返回 null");
  const bad = parseSkeletonNote("---\n类型: 骨架表\n图志: a\n骨架:\n  - id: sk\n    采样: [[1]]\n---\n");
  ok(bad !== null && bad.studio.skeletons.length === 0, "采样点不足的骨架被丢掉");
}

// ③ 笔记为真源：同 id 覆盖、缺失补入、设置里多出来的保留
{
  const local = studioWith();
  local.skeletons.push({
    id: "sk_local", name: "本地未导出", presetId: "poly", fromId: "p3", toId: "p4",
    viaIds: [], createdAt: 200, points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }],
  });
  const incoming = normalizeRouteStudio({
    skeletons: [
      { id: "sk_1", name: "笔记里的新名字", presetId: "poly", fromId: "p1", toId: "p2",
        points: [{ lng: 1, lat: 1 }, { lng: 2, lat: 2 }, { lng: 3, lat: 3 }], viaIds: ["v9"] },
      { id: "sk_new", name: "笔记新增", presetId: "smooth", fromId: "p5", toId: "p6",
        points: [{ lng: 4, lat: 4 }, { lng: 5, lat: 5 }] },
    ],
    skins: { sk_1: [{ id: "base", color: "#b04a35", width: 3, opacity: 1, dash: "solid", on: true }] },
    anims: { sk_1: [{ id: "a1", mode: "travel", from: 10, to: 20 }] },
  });
  const r = mergeSkeletonNote(local, incoming);
  ok(r.added === 1 && r.updated === 1, "新增 1 / 更新 1");
  const sk1 = r.studio.skeletons.find((s) => s.id === "sk_1")!;
  ok(sk1.name === "笔记里的新名字" && sk1.points.length === 3 && sk1.presetId === "poly", "同 id 以笔记为准");
  ok(r.studio.skins.sk_1[0].color === "#b04a35" && r.studio.anims.sk_1[0].to === 20, "皮肤/动画一起覆盖");
  ok(!!r.studio.skeletons.find((s) => s.id === "sk_local"), "设置里未导出的骨架保留");
  ok(!!r.studio.skeletons.find((s) => s.id === "sk_new"), "笔记新增的骨架补入");
  ok(local.skeletons.find((s) => s.id === "sk_1")!.name === "甲 → 乙", "合并不改入参");
}

// ④ 包导入：只增不覆盖，id 冲突改名，皮肤/动画/预设跟着搬
{
  const local = studioWith();
  local.customPresets.push({ id: "p_custom", name: "本地笔刷", curve: "smooth", spacing: 14, snapPx: 18 });
  const packed = {
    customPresets: [{ id: "p_custom", name: "包里笔刷", curve: "poly", spacing: 30, snapPx: 20 }],
    skeletons: [
      { id: "sk_1", name: "包里的同名骨架", presetId: "p_custom", fromId: "p1", toId: "p2",
        points: [{ lng: 9, lat: 9 }, { lng: 8, lat: 8 }] },
      { id: "sk_pack", name: "包里新骨架", presetId: "straight", fromId: "p7", toId: "p8",
        points: [{ lng: 6, lat: 6 }, { lng: 7, lat: 7 }] },
    ],
    skins: { sk_1: [{ id: "base", color: "#123456", width: 5, opacity: 1, dash: "solid", on: true }] },
    anims: { sk_1: [{ id: "a9", mode: "travel", from: 1, to: 2 }] },
  };
  const r = mergePackedStudio(local, packed);
  ok(r.added === 2 && r.renamed === 1, "两条都进、其中一条改名");
  ok(r.studio.skeletons.length === 3, "本地原有骨架不丢");
  const renamed = r.studio.skeletons.find((s) => s.id.startsWith("sk_1_p"))!;
  ok(!!renamed && renamed.name === "包里的同名骨架", "冲突骨架换新 id 并保留内容");
  ok(!!r.studio.skins[renamed.id] && r.studio.skins[renamed.id][0].color === "#123456", "皮肤跟到新 id");
  ok(!!r.studio.anims[renamed.id] && r.studio.anims[renamed.id][0].id === "a9", "动画跟到新 id");
  const newPreset = r.studio.customPresets.find((p) => p.name === "包里笔刷")!;
  ok(!!newPreset && newPreset.id !== "p_custom", "同名预设换新 id");
  ok(renamed.presetId === newPreset.id, "骨架引用的预设一起重映射");
  ok(local.skeletons.length === 1, "合并不改入参");
}

// ⑤ 空包 / 坏包：安静返回
{
  const local = studioWith();
  const r = mergePackedStudio(local, undefined);
  ok(r.added === 0 && r.studio.skeletons.length === 1, "没有骨架时什么都不做");
  const r2 = mergePackedStudio(local, { skeletons: [{ id: "x", points: [] }] });
  ok(r2.added === 0, "坏骨架被归一化丢掉");
}

console.log(fail ? `第 122 组：${pass} 项通过，${fail} 项失败` : `第 122 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
