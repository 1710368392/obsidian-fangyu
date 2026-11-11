// 第 73 组：拖点改坐标的写侧分流（P0-1 第三批）。
//
//  ① 按笔记路径找点位 id（含反斜杠归一、缺失容错）；
//  ② 坐标补丁是 [经度, 纬度] 的 WGS-84；
//  ③ 图数据模式下拖点只改 earth.yaml 的 at，其它点位与笔记都不动。
import {
  findEarthPointId,
  coordChangesFor,
  writePlaceCoord,
  writePlaceFields,
  writePlaceLook,
  readEarthLook,
  lookFromOp,
} from "../src/write/placeCoordWrite";
import { parseEarthBody, stringifyEarthDoc } from "../src/store/earthWriter";
import { EARTH_PATH, earthPointPatch, applyEarthPoints } from "../src/store/earthStore";
import type { Place } from "../src/index/placeIndex";
import type { EarthDoc } from "../src/store/earthGuard";
import type { App } from "obsidian";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function doc(): EarthDoc {
  return {
    format: "fangyu-map/1",
    points: [
      { id: "p_changan", note: "地图场景/三国/都邑/02-长安.md", at: [113.46241, 34.27334], span: [190, 196] },
      { id: "p_yecheng", note: "地图场景/三国/都邑/03-邺城.md", at: [115.4922, 35.90821], span: [184, 280] },
    ] as unknown as EarthDoc["points"],
    groups: [],
    shows: [],
  };
}

function fakeApp(files: Map<string, string>): App {
  const ad = {
    stat: async (p: string) => (files.has(p) ? { mtime: 1000 } : null),
    read: async (p: string) => {
      if (!files.has(p)) throw new Error("missing: " + p);
      return files.get(p)!;
    },
    write: async (p: string, t: string) => {
      files.set(p, t);
    },
    list: async (dir: string) => ({
      files: [...files.keys()].filter((f) => f.startsWith(dir + "/")),
      folders: [],
    }),
  };
  return { vault: { adapter: ad } } as unknown as App;
}

const HEADER = "# 方舆 · 地球图数据\n";

{
  const d = doc();
  ok(findEarthPointId(d, "地图场景/三国/都邑/02-长安.md") === "p_changan", "按路径找到点位 id");
  ok(findEarthPointId(d, "地图场景\\三国\\都邑\\02-长安.md") === "p_changan", "反斜杠路径归一");
  ok(findEarthPointId(d, "不存在的.md") === null, "找不到返回 null");
  ok(findEarthPointId(null, "地图场景/三国/都邑/02-长安.md") === null, "doc 为空返回 null");
  ok(findEarthPointId(d, "") === null, "空路径返回 null");

  const c = coordChangesFor("p_changan", 34.5, 113.6);
  ok(JSON.stringify(c.p_changan.at) === "[113.6,34.5]", "补丁是 [经度, 纬度]");
  ok(Object.keys(c).length === 1, "一次只改一个点");
}

{
  const files = new Map<string, string>();
  files.set(EARTH_PATH, HEADER + stringifyEarthDoc(doc()));
  const app = fakeApp(files);

  const okWrite = await writePlaceCoord(app, "地图场景/三国/都邑/02-长安.md", 34.5, 113.6);
  ok(okWrite !== null, "拖点写入成功");
  const after = parseEarthBody(files.get(EARTH_PATH)!);
  ok(JSON.stringify((after.points[0] as unknown as { at: number[] }).at) === "[113.6,34.5]", "目标点 at 已更新");
  ok(JSON.stringify((after.points[1] as unknown as { at: number[] }).at) === "[115.4922,35.90821]", "其它点坐标不变");
  ok(JSON.stringify((after.points[0] as unknown as { span: number[] }).span) === "[190,196]", "年代字段不被坐标写入冲掉");
  ok(files.get(EARTH_PATH)!.startsWith(HEADER), "头部注释仍在");

  const missing = await writePlaceCoord(app, "不存在的.md", 1, 2);
  ok(!missing, "点位不存在时不写");
  ok(parseEarthBody(files.get(EARTH_PATH)!).points.length === 2, "失败时点数不变");

  // 撤销 / 连写：把上一次返回的快照带进去，不该被自己刚写的文件误判成外部改动
  const firstSnap = await writePlaceCoord(app, "地图场景/三国/都邑/02-长安.md", 34.6, 113.7, undefined);
  ok(firstSnap !== null, "写入后返回新快照");
  const second = await writePlaceCoord(app, "地图场景/三国/都邑/02-长安.md", 34.7, 113.8, firstSnap);
  ok(second !== null, "带上新快照可继续写（撤销链）");
  ok(![...files.keys()].some((k) => k.includes("earth-conflict-")), "连续写入不产生冲突快照");
  const twice = parseEarthBody(files.get(EARTH_PATH)!);
  ok(JSON.stringify((twice.points[0] as unknown as { at: number[] }).at) === "[113.8,34.7]", "第二次坐标生效");
}

{
  const files = new Map<string, string>();
  const d = doc();
  (d.points[0] as unknown as { where?: string | null }).where = "中国/陕西/西安";
  files.set(EARTH_PATH, HEADER + stringifyEarthDoc(d));
  const app = fakeApp(files);

  const s1 = await writePlaceFields(app, "地图场景/三国/都邑/02-长安.md", { where: "中国/陕西" });
  ok(s1 !== null, "写层级成功");
  const d1 = parseEarthBody(files.get(EARTH_PATH)!);
  ok((d1.points[0] as unknown as { where: string }).where === "中国/陕西", "where 已更新");

  const s2 = await writePlaceFields(app, "地图场景/三国/都邑/02-长安.md", { weight: 3 }, s1);
  ok(s2 !== null, "写权重成功");
  const d2 = parseEarthBody(files.get(EARTH_PATH)!);
  ok(String((d2.points[0] as unknown as { weight: number }).weight) === "3", "weight 已更新");

  const s3 = await writePlaceFields(app, "地图场景/三国/都邑/02-长安.md", { where: null }, s2);
  ok(s3 !== null, "清空层级成功");
  const d3 = parseEarthBody(files.get(EARTH_PATH)!);
  ok((d3.points[0] as unknown as { where: null }).where === null, "where 写成 null");
  ok(earthPointPatch({ id: "x", note: "n.md", at: [113, 34], where: null }).hierarchy === "", "读侧 null → 空层级");
  ok(![...files.keys()].some((k) => k.includes("earth-conflict-")), "逐次写不产生冲突快照");
}

{
  // 多段生命：span 支持 [[a,b],[c,d]]，包络取首尾
  const single = earthPointPatch({ id: "x", note: "n.md", at: [113, 34], span: [190, 196] });
  ok(JSON.stringify(single.spans) === '[{"start":190,"end":196}]', "单段解析");
  const multi = earthPointPatch({ id: "x", note: "n.md", at: [113, 34], span: [[45, 190], [220, 534]] });
  ok(multi.spans?.length === 2, "多段解析成 2 段");
  ok(multi.start === 45 && multi.end === 534, "多段包络取首段起点 / 末段终点");
  ok(multi.spans?.[1].start === 220 && multi.spans?.[1].end === 534, "第二段起止正确");

  const files = new Map<string, string>();
  files.set(EARTH_PATH, HEADER + stringifyEarthDoc(doc()));
  const app = fakeApp(files);
  const s1 = await writePlaceFields(app, "地图场景/三国/都邑/02-长安.md", { span: [[45, 190], [220, 534]] });
  ok(s1 !== null, "写多段成功");
  const back = parseEarthBody(files.get(EARTH_PATH)!);
  const seg = (back.points[0] as unknown as { span: number[][] }).span;
  ok(Array.isArray(seg[0]) && seg.length === 2, "YAML 里是多段数组", JSON.stringify(seg));
  const reread = earthPointPatch({ id: "x", note: "n.md", at: [113, 34], span: seg as Array<[number | null, number | null]> });
  ok(reread.spans?.length === 2 && reread.start === 45 && reread.end === 534, "写后读回多段一致");
}

{
  // 样式：look 是整块，patch 只改自己那几项，不能把别的冲掉
  const base = { color: "#b0563f", shape: "diamond", size: 13, icon: "sword" };
  const patched = lookFromOp(base, { kind: "patch", patch: { color: "#123456" } });
  ok(patched?.color === "#123456", "patch 改颜色");
  ok(patched?.shape === "diamond" && patched?.icon === "sword", "其它样式项保留");
  const cleared = lookFromOp(base, { kind: "patch", patch: { icon: null } });
  ok(cleared?.icon === undefined && cleared?.color === "#b0563f", "patch 传 null 删掉该项");
  ok(lookFromOp(base, { kind: "icon", icon: "castle" })?.icon === "castle", "icon 操作只动图标");
  ok(lookFromOp(base, { kind: "replace", style: null }) === null, "replace null 清空整块");

  const files = new Map<string, string>();
  const d = doc();
  (d.points[0] as unknown as { look?: unknown }).look = base;
  files.set(EARTH_PATH, HEADER + stringifyEarthDoc(d));
  const app = fakeApp(files);
  const beforeLook = await readEarthLook(app, "地图场景/三国/都邑/02-长安.md");
  ok(beforeLook?.color === "#b0563f", "读得出当前 look");
  const s1 = await writePlaceLook(app, "地图场景/三国/都邑/02-长安.md", { ...base, color: "#00ff00" }, undefined);
  ok(s1 !== null, "写样式成功");
  const back = parseEarthBody(files.get(EARTH_PATH)!);
  const look = (back.points[0] as unknown as { look: Record<string, unknown> }).look;
  ok(look.color === "#00ff00" && look.icon === "sword", "样式写回且其它项未丢");
  ok(await readEarthLook(app, "不存在的.md") === undefined, "找不到点返回 undefined");
}

{
  // 名称：YAML 的 name 覆盖显示名；清空回落文件名
  const withName = earthPointPatch({ id: "x", note: "n.md", at: [113, 34], name: "长安城" });
  ok(withName.name === "长安城", "读侧映射 name");
  const cleared = earthPointPatch({ id: "x", note: "n.md", at: [113, 34], name: null });
  ok(cleared.name === "", "name 为 null 时读成空串");

  const p1 = {
    id: "x#0",
    path: "地图场景/三国/都邑/02-长安.md",
    title: "02-长安",
    label: "02-长安",
    lat: 1,
    lng: 2,
    gLat: 1,
    gLng: 2,
    layer: "",
    hierarchy: "",
    crs: "wgs84",
    start: null,
    end: null,
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: 1,
    source: { key: "坐标", field: "coord", index: 0 },
  } as unknown as Place;
  const r1 = applyEarthPoints([p1], [
    { id: "p_changan", note: "地图场景/三国/都邑/02-长安.md", at: [113.46, 34.27], name: "长安城" } as never,
  ]);
  ok(r1.places[0].name === "长安城" && r1.places[0].label === "长安城", "显示名跟着 name 走");
  const r2 = applyEarthPoints([p1], [
    { id: "p_changan", note: "地图场景/三国/都邑/02-长安.md", at: [113.46, 34.27], name: null } as never,
  ]);
  ok(r2.places[0].label === "02-长安", "清空后显示名回落文件名");

  const files = new Map<string, string>();
  files.set(EARTH_PATH, HEADER + stringifyEarthDoc(doc()));
  const app = fakeApp(files);
  const s1 = await writePlaceFields(app, "地图场景/三国/都邑/02-长安.md", { name: "长安城" });
  ok(s1 !== null, "写名称成功");
  const back = parseEarthBody(files.get(EARTH_PATH)!);
  ok((back.points[0] as unknown as { name: string }).name === "长安城", "name 落盘");
  const s2 = await writePlaceFields(app, "地图场景/三国/都邑/02-长安.md", { name: null }, s1);
  ok(s2 !== null, "清空名称成功");
  const back2 = parseEarthBody(files.get(EARTH_PATH)!);
  ok((back2.points[0] as unknown as { name: null }).name === null, "name 写成 null");
}

console.log(`第 73 组：拖点改坐标写侧分流（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
