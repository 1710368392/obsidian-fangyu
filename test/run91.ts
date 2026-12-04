// 第 91 组：图数据扶正（点位单一真源）。
//
//  ① 默认开关与一次性迁移标记；
//  ② 点 id 确定性、撞车后缀；
//  ③ 一篇笔记多个点不覆盖、只报告；
//  ④ 追加新点：id/note 冲突不重复建，头部注释保留；
//  ⑤ Place / 新点 / WGS 坐标三种建点方式。
import {
  mergeEarthDoc,
  prepareEarthWrite,
  snapshotOf,
  type EarthBackupEntry,
  type EarthDoc,
  type EarthFile,
  type EarthIO,
} from "../src/store/earthGuard";
import {
  applyEarthPoints,
  earthIdForNote,
  earthPointForNewPlace,
  earthPointForNote,
  earthPointFromPlace,
  nextEarthId,
  EARTH_PATH,
} from "../src/store/earthStore";
import { ensureEarthPointForNote, parseEarthBody } from "../src/store/earthWriter";
import { gcj02ToWgs84 } from "../src/geo/gcj02";
import { DEFAULT_SETTINGS } from "../src/settings";
import type { Place } from "../src/index/placeIndex";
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

function place(path: string): Place {
  return {
    id: `${path}#0`,
    path,
    title: path.split("/").pop()!.replace(/\.md$/, ""),
    label: path.split("/").pop()!.replace(/\.md$/, ""),
    lat: 34.27,
    lng: 113.46,
    gLat: 34.27,
    gLng: 113.46,
    layer: "都邑",
    hierarchy: "中国/陕西/西安",
    crs: "wgs84",
    start: 190,
    end: 196,
    spans: [{ start: 190, end: 196 }],
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: 2,
    manualWeight: 2,
    source: { key: "坐标", field: "coord", index: 0 },
  } as unknown as Place;
}

function doc(): EarthDoc {
  return {
    format: "fangyu-map/1",
    schema: 1,
    points: [{ id: "p_changan", note: "地图场景/三国/都邑/02-长安.md", at: [113.46241, 34.27334], span: [190, 196] }],
  } as unknown as EarthDoc;
}

function fakeIO(files: Map<string, string>): EarthIO {
  return {
    async read(path: string): Promise<EarthFile | null> {
      return files.has(path) ? { text: files.get(path)!, mtime: 1000 } : null;
    },
    async write(path: string, text: string) {
      files.set(path, text);
    },
    async list(dir: string): Promise<EarthBackupEntry[]> {
      return [...files.keys()]
        .filter((f) => f.startsWith(dir + "/"))
        .map((f) => ({ path: f, mtime: 1000 }));
    },
    async appendLog() {},
    now: () => new Date("2026-11-22T00:00:00Z"),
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
  ok(DEFAULT_SETTINGS.useEarthData === true, "默认开启图数据");
  ok(DEFAULT_SETTINGS.earthPrimaryMigrated === undefined, "一次性迁移标记默认未写");
}

{
  const a = earthIdForNote("地图场景/三国/都邑/02-长安.md");
  const b = earthIdForNote("地图场景\\三国\\都邑\\02-长安.md");
  ok(a === b, "反斜杠归一后 id 一致");
  ok(/^p[0-9a-z]{6}$/.test(a), "id 形态与迁移脚本一致", a);
  const base = earthIdForNote("a.md");
  ok(nextEarthId("a.md", []) === base, "不撞车时直接用基码");
  ok(nextEarthId("a.md", [base]).startsWith("p"), "撞车时仍有稳定前缀");
  ok(nextEarthId("a.md", [base, `${base}-2`]) === `${base}-3`, "撞车追加 -2/-3");
}

{
  // 一篇笔记多个点：不覆盖，只报告
  const p1 = place("多地点.md");
  const p2 = { ...place("多地点.md"), id: "多地点.md#1", label: "第二点", lat: 30, lng: 120 } as Place;
  const r = applyEarthPoints([p1, p2], [
    { id: "p_dup", note: "多地点.md", at: [113, 34], name: "覆盖名" } as never,
  ]);
  ok(r.places[0].label === p1.label && r.places[1].label === p2.label, "多地点笔记不覆盖显示名");
  ok(r.multiPointNotes.length === 1 && r.multiPointNotes[0] === "多地点.md", "多地点路径被报告");
  ok(r.matched === 1, "仍然算匹配到 note");
}

{
  const merged = mergeEarthDoc(doc(), {}, [
    { id: "p_new", note: "新点.md", at: [110, 30] } as never,
  ]);
  ok(merged.doc.points.length === 2, "追加新点");
  ok(merged.addedIds.length === 1 && merged.addedIds[0] === "p_new", "返回新增 id");
  ok(merged.issues.length === 0, "无冲突");

  const dupNote = mergeEarthDoc(doc(), {}, [{ id: "p_new2", note: "地图场景/三国/都邑/02-长安.md", at: [1, 2] } as never]);
  ok(dupNote.doc.points.length === 1, "同一 note 不重复建点");
  ok(dupNote.issues.some((x) => x.includes("已有图数据点")), "重复 note 有提示");

  const dupId = mergeEarthDoc(doc(), {}, [{ id: "p_changan", note: "另一篇.md", at: [1, 2] } as never]);
  ok(dupId.doc.points.length === 1, "同一 id 不重复建点");
  ok(dupId.issues.some((x) => x.includes("已存在")), "重复 id 有提示");
}

{
  const files = new Map<string, string>();
  files.set("方舆/earth.yaml", HEADER + JSON.stringify(doc()));
  const before = snapshotOf({ text: files.get("方舆/earth.yaml")!, mtime: 1000 });
  const res = await prepareEarthWrite({
    dataPath: "方舆/earth.yaml",
    backupDir: ".fangyu-data/备份",
    before,
    changes: {},
    add: [{ id: "p_new", note: "新点.md", at: [110, 30], group: "都邑" } as never],
    parse: (t) => JSON.parse(t) as EarthDoc,
    stringify: (d) => JSON.stringify(d),
    io: fakeIO(files),
  });
  ok(res.wrote && res.addedIds.length === 1, "写侧追加新点成功", String(res.issues.join("；")));
  ok(files.get("方舆/earth.yaml")!.startsWith(HEADER), "追加时保留头部注释");
  const back = JSON.parse(files.get("方舆/earth.yaml")!.slice(HEADER.length)) as EarthDoc;
  ok(back.points.length === 2, "落盘后是两个点");
  ok((back.points[1] as unknown as { group: string }).group === "都邑", "新点字段落盘");
}

{
  const files = new Map<string, string>();
  files.set(EARTH_PATH, HEADER + JSON.stringify(doc()));
  const app = fakeApp(files);

  const first = await ensureEarthPointForNote(app, {
    note: "新点.md",
    point: { id: "p_new", note: "新点.md", at: [110, 30], group: "都邑" } as never,
  });
  ok(first.created && first.snapshot !== null, "ensure：缺点位时新建");
  ok(parseEarthBody(files.get(EARTH_PATH)!).points.length === 2, "ensure：落盘后两个点");

  const again = await ensureEarthPointForNote(
    app,
    {
      note: "新点.md",
      point: { id: "p_new", note: "新点.md", at: [110, 30] } as never,
      fields: { at: [111, 31], group: "战役" },
    },
    first.snapshot
  );
  ok(!again.created && again.snapshot !== null, "ensure：已有点不重复建");
  const back = parseEarthBody(files.get(EARTH_PATH)!);
  ok(back.points.length === 2, "ensure：点数不变");
  const hit = back.points.find((p) => (p as unknown as { note: string }).note === "新点.md")!;
  ok(JSON.stringify((hit as unknown as { at: number[] }).at) === "[111,31]", "ensure：已有点更新字段");
  ok((hit as unknown as { group: string }).group === "战役", "ensure：图层字段更新");
}

{
  const p = earthPointFromPlace(place("地图场景/三国/都邑/02-长安.md"));
  ok(JSON.stringify(p.at) === "[113.46,34.27]", "Place → at 是 [经度, 纬度]");
  ok(p.group === "都邑" && p.where === "中国/陕西/西安", "图层 / 层级映射");
  ok(JSON.stringify(p.span) === "[190,196]", "年代映射");
  ok(p.weight == null, "C2：手写权重不再写进图数据点");
  ok(p.crs === "wgs84", "坐标系默认 wgs84");

  const newPoint = earthPointForNewPlace({ path: "新点.md", lat: 34.27, lng: 113.46, layer: "都邑", exists: "190..196" });
  const [lng, lat] = gcj02ToWgs84(113.46, 34.27);
  ok(JSON.stringify(newPoint.at) === JSON.stringify([lng, lat]), "新建点从 GCJ 转 WGS");
  ok(JSON.stringify(newPoint.span) === "[190,196]", "新建点年代映射");

  const wgs = earthPointForNote({ path: "批量.md", lat: 30, lng: 110 });
  ok(JSON.stringify(wgs.at) === "[110,30]", "批量坐标化不做二次转换");
}

console.log(`第 91 组：图数据扶正（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
