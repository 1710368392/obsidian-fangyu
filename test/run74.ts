// 第 74 组：批量表 → 图数据（P0-1 最后一段）。
//
//  ① 存在 → span（单段 / 多段 / 清空）；
//  ② 样式六项 → look，逐点合并，不整块覆盖；
//  ③ 换层 / 改类型在图数据里没有位置，必须报成 unsupported；
//  ④ 整批一次写入，写前原文留作整批撤销。
import { buildEarthChanges, applyBatchToEarth, LOOK_KEYS } from "../src/batch/earthBatch";
import { parseEarthBody, stringifyEarthDoc } from "../src/store/earthWriter";
import { EARTH_PATH } from "../src/store/earthStore";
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
      {
        id: "p_changan",
        note: "地图场景/三国/都邑/02-长安.md",
        at: [113.46, 34.27],
        span: [190, 196],
        look: { color: "#b0563f", icon: "sword" },
      },
      { id: "p_yecheng", note: "地图场景/三国/都邑/03-邺城.md", at: [115.49, 35.91], span: [184, 280] },
      { id: "p_xuchang", note: "地图场景/三国/都邑/04-许都.md", at: [114.02, 33.99] },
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

const ROWS = [
  { path: "地图场景/三国/都邑/02-长安.md" },
  { path: "地图场景/三国/都邑/03-邺城.md" },
  { path: "地图场景/三国/都邑/不存在.md" },
];

{
  ok(LOOK_KEYS.length === 6, "样式字段六个");

  const r = buildEarthChanges(doc(), ROWS, { exists: { mode: "set", value: "200..210" } });
  ok(Object.keys(r.changes).length === 2, "两个点命中，不存在的点跳过");
  ok(r.skipped.length === 1 && r.skipped[0].includes("不存在"), "跳过项报告出来");
  ok(JSON.stringify(r.changes.p_changan.span) === "[200,210]", "单段写 [起, 止]");
  ok(JSON.stringify(r.changes.p_yecheng.span) === "[200,210]", "第二点同样写入");

  const multi = buildEarthChanges(doc(), [ROWS[0]], { exists: { mode: "set", value: "45..190；220..534" } });
  ok(JSON.stringify(multi.changes.p_changan.span) === "[[45,190],[220,534]]", "多段写 [[a,b],[c,d]]");

  const cleared = buildEarthChanges(doc(), [ROWS[0]], { exists: { mode: "clear" } });
  ok(cleared.changes.p_changan.span === null, "清空存在写 null");

  const bad = buildEarthChanges(doc(), [ROWS[0]], { exists: { mode: "set", value: "不是年份" } });
  ok(bad.error !== undefined, "非法存在值报错");
  ok(Object.keys(bad.changes).length === 0, "非法值不产生任何写入");
}

{
  const r = buildEarthChanges(doc(), [ROWS[0]], { color: { mode: "set", value: "#00ff00" } });
  const look = r.changes.p_changan.look as Record<string, unknown>;
  ok(look.color === "#00ff00", "改颜色生效");
  ok(look.icon === "sword", "没动的图标保留（不整块覆盖）");

  const cleared = buildEarthChanges(doc(), [ROWS[0]], { icon: { mode: "clear" } });
  const look2 = cleared.changes.p_changan.look as Record<string, unknown>;
  ok(look2.icon === undefined && look2.color === "#b0563f", "清图标不动颜色");

  const none = buildEarthChanges(doc(), [{ path: "地图场景/三国/都邑/04-许都.md" }], {
    color: { mode: "set", value: "#111111" },
  });
  const look3 = none.changes.p_xuchang.look as Record<string, unknown>;
  ok(look3.color === "#111111", "原本没有 look 的点也能新建");
}

{
  const r = buildEarthChanges(doc(), [ROWS[0]], { layer: { value: "战役" } });
  ok(r.unsupported.includes("layer") && r.unsupported.includes("type") === false, "换层报 unsupported");
  ok(Object.keys(r.changes).length === 0, "只有换层时不产生图数据写入");

  const both = buildEarthChanges(doc(), [ROWS[0]], { type: { value: "事件" }, color: { mode: "set", value: "#222222" } });
  ok(both.unsupported.includes("type"), "改类型报 unsupported");
  ok(Object.keys(both.changes).length === 1, "同时有样式改动时仍写样式");
}

{
  const files = new Map<string, string>();
  const beforeText = "# 方舆 · 地球图数据\n" + stringifyEarthDoc(doc());
  files.set(EARTH_PATH, beforeText);
  const app = fakeApp(files);

  const r = await applyBatchToEarth(app, [ROWS[0], ROWS[1]], { exists: { mode: "set", value: "300..310" } });
  ok(r.ok && r.written === 2, "整批写入两个点", String(r.written));
  ok(r.beforeText === beforeText, "返回写前原文供整批撤销");
  ok(r.afterSnapshot !== null, "返回写后快照");
  const after = parseEarthBody(files.get(EARTH_PATH)!);
  ok(JSON.stringify((after.points[0] as unknown as { span: number[] }).span) === "[300,310]", "第一点已写");
  ok(JSON.stringify((after.points[1] as unknown as { span: number[] }).span) === "[300,310]", "第二点已写");
  ok(files.get(EARTH_PATH)!.startsWith("# 方舆 · 地球图数据"), "头部注释保留");

  const none = await applyBatchToEarth(app, [ROWS[2]], { layer: { value: "战役" } });
  ok(!none.ok && (none.reason ?? "").includes("没有可写"), "只有换层时不写图数据");
}

console.log(`第 74 组：批量表 → 图数据（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
