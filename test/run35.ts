/** 演出模板：第一版文字 / 运镜 / 轨道 / 调度 / 风格；必须是普通故事字段，可直接改。 */
import { buildShowTemplate, pickTemplateMaterials, SHOW_TEMPLATES, templateInfo, type ShowTemplateId } from "../src/show/templates";
import type { FangyuRoute, Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: unknown, label: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.error(`  ✗ ${label}`);
  }
}

function place(id: string, label: string, lng: number, lat: number, start: number | null, end: number | null, layer = "战事"): Place {
  return {
    id,
    path: `地图场景/三国/战事/${id}.md`,
    title: label,
    label,
    lng,
    lat,
    gLng: lng,
    gLat: lat,
    layer,
    hierarchy: "",
    crs: "wgs84",
    start,
    end,
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: 1,
    source: { key: "坐标", field: "coord", index: 0 },
  } as Place;
}

function route(path: string, name: string, lng: number, lat: number, layer = "路线"): FangyuRoute {
  return {
    path,
    name,
    layer,
    start: 190,
    end: 205,
    stops: [
      { gLat: lat, gLng: lng, name: "甲" },
      { gLat: lat + 1, gLng: lng + 1, name: "乙" },
    ],
    style: "实线",
    engagements: [],
    missing: 0,
  } as unknown as FangyuRoute;
}

const P1 = place("p1", "许都", 114, 34, 190, 210);
const P2 = place("p2", "邺城", 114.3, 36.3, 195, 205, "都邑");
const R1 = route("地图场景/三国/路线/官渡.md", "官渡", 114, 35);
const base = { start: 184, end: 280, places: [P1, P2], routes: [R1] };

console.log("模板 · 清单");
ok(SHOW_TEMPLATES.length === 7, "七个模板（空白 + 四类 + 人物行迹 + 事件始末）");
ok(new Set(SHOW_TEMPLATES.map((t) => t.id)).size === 7, "模板 id 不重复");
for (const t of SHOW_TEMPLATES) ok(!!t.name && !!t.body, `${t.id} 有名字和说明`);

console.log("模板 · 战役");
const battle = buildShowTemplate({ ...base, id: "battle" });
ok(battle.texts.length === 4, "战役铺 4 条文字");
ok(battle.cameras.length === 1, "战役铺 1 段运镜");
ok(battle.look === "inkFire" && battle.sound === "fire", "墨火 / 火");
ok(battle.texts.every((t) => t.from >= 184 && t.to <= 280 && t.to > t.from), "文字都在故事区间内且时长为正");
ok(battle.texts.every((t, i, a) => i === 0 || t.from >= a[i - 1].from), "文字按开始年有序");
ok(battle.texts.some((t) => t.text.includes("许都")), "第一张卡用第一个标点");
ok(battle.texts.some((t) => t.text.includes("官渡")), "路线名进入卡片");
ok(battle.texts.some((t) => t.text.includes("邺城")), "最后一个标点进入卡片");
const flat = battle.lanes.flat();
ok(flat.includes("t:tp1") && flat.includes("t:tp4"), "文字全部进轨道");
ok(flat.includes("r:地图场景/三国/路线/官渡.md"), "路线进轨道");
ok(flat.includes("p:p1") && flat.includes("p:p2"), "标点进轨道");
ok(flat.includes("c:cam1"), "运镜进轨道");
ok(JSON.stringify(battle.schedule?.layers?.slice().sort()) === JSON.stringify(["战事", "都邑", "路线"].sort()), "上场层去重");
const cam = battle.cameras[0];
ok([cam.start.lat, cam.start.lng, cam.end.lat, cam.end.lng].every(Number.isFinite), "运镜坐标有效");
ok(cam.start.zoom >= 1 && cam.end.zoom <= 18, "运镜缩放夹在范围内");
ok(cam.from === 184 && cam.to === 280, "运镜覆盖整场");
ok(battle.timebase > 2 && battle.timebase < 4, "96 年 / 36 秒 ≈ 2.67 年每秒");

console.log("模板 · 其他类型");
const river = buildShowTemplate({ ...base, id: "river" });
ok(river.texts.length === 4 && river.look === "river" && river.sound === "river", "水战 4 条 / 江河水师 / 河");
ok(river.cameras[0]?.name === "江面横扫", "水战镜头名");
const capital = buildShowTemplate({ ...base, id: "capital" });
ok(capital.texts.length === 3 && capital.look === "goldStone" && capital.sound === "stone", "都邑 3 条 / 金石 / 石");
ok(capital.cameras[0]?.name === "慢镜推进", "都邑镜头名");
const march = buildShowTemplate({ ...base, id: "march" });
ok(march.texts.length === 4 && march.look === "cavalry" && march.sound === "wind", "行军 4 条 / 铁骑尘土 / 风");
ok(march.cameras[0]?.name === "行军跟随", "行军镜头名");

console.log("模板 · 空白与空素材");
const blank = buildShowTemplate({ ...base, id: "blank" });
ok(blank.texts.length === 0 && blank.cameras.length === 0 && blank.lanes.length === 0, "空白不铺素材");
ok(blank.look === "auto" && blank.sound === "auto", "空白不覆盖全局风格");
ok(blank.timebase === 6, "空白沿用 1秒=6年");
const none = buildShowTemplate({ id: "battle", start: 184, end: 280, places: [], routes: [] });
ok(none.texts.length === 4, "没有素材也给通用文字");
ok(none.cameras.length === 0, "没有素材不造运镜");
ok(none.lanes.every((l) => l.every((k) => k.startsWith("t:"))), "没有素材时轨道只放文字");
ok(none.schedule === null, "没有素材不写调度");

console.log("模板 · 默认素材");
const P3 = place("p3", "22-邓艾", 104, 33, 263, 280);
const R2 = { ...route("地图场景/三国/路线/南征.md", "南征", 110, 30), start: 250, end: 260 } as FangyuRoute;
const picked = pickTemplateMaterials([P1, P2, P3], [R1, R2], 184, 220);
ok(picked.places.map((p) => p.id).join(",") === "p1,p2", "只默认勾与年段相交的标点，不塞 263 年的事");
ok(picked.routes.map((r) => r.path).join(",") === R1.path, "只默认勾相交的路线");
const broad = place("broad", "邓艾", 104, 33, -151, 398);
const pickedBroad = pickTemplateMaterials([broad, P1, P2], [], 184, 220);
ok(pickedBroad.places.map((p) => p.id).join(",") === "p1,p2,broad", "横跨几百年的地点排在同段事件后面");
const many = Array.from({ length: 8 }, (_, i) => place(`m${i}`, `点${i}`, 110 + i, 30, 190, 210));
const pickedMany = pickTemplateMaterials(many, [R1, R2, route("r3", "三", 0, 0), route("r4", "四", 0, 0)], 184, 220);
ok(pickedMany.places.length === 6 && pickedMany.routes.length === 3, "默认最多 6 标点 / 3 路线");
const numbered = buildShowTemplate({ id: "battle", start: 184, end: 280, places: [P3], routes: [] });
ok(numbered.texts[0].text.startsWith("邓艾"), "编号从字幕里去掉");
ok(!numbered.texts.some((t) => /^\d+-/.test(t.text)), "字幕不以 02- 这种编号开头");

console.log("模板 · 时基夹取");
const tiny = buildShowTemplate({ id: "battle", start: 184, end: 185, places: [], routes: [] });
ok(tiny.timebase >= 0.1, "极短故事时基不低于 0.1");
ok(tiny.texts.every((t) => t.to > t.from), "极短故事文字仍有正时长");
const huge = buildShowTemplate({ id: "battle", start: -2000, end: 2000, places: [], routes: [] });
ok(huge.timebase <= 40, "极长故事时基不超过 40");
for (const id of ["battle", "river", "capital", "march"] as ShowTemplateId[]) {
  const out = buildShowTemplate({ ...base, id });
  const ids = [...out.texts.map((t) => t.id), ...out.cameras.map((c) => c.id)];
  ok(new Set(ids).size === ids.length, `${id} 的 id 不重复`);
  ok(templateInfo(id).name.length > 0, `${id} 有界面标题`);
}

console.log(`\n${fail ? "失败" : "通过"}：${pass} 项`);
if (fail) process.exit(1);
