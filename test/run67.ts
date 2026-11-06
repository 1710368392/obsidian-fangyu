// 第 67 组：路线分叉的结构留位（`RouteBranchV1`，只留位、不消费）。
//
//  口径：
//   ① 含 `routeBranches` 的 v1 演出可解析，形状 =「第 fromStopIndex 站分出去，接 branchKey」；
//   ② 该字段未被消费：渲染几何 / 演出采样结果与不含该字段时逐值相同；
//   ③ 旧数据（无该字段）完全不受影响，归一为 `[]`；
//   ④ 非法字段报错口径、未知字段忽略口径；
//   ⑤ 路线数据的 `FangyuRoute.routeBranches` 只是同形声明，索引不解析。
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseShowV1, toUnifiedShow } from "../src/core/schema/v1";
import { presenceTrackSpans, sampleTrack } from "../src/core/anim/track";
import { TimeMap } from "../src/core/anim/timeMap";
import { buildRouteGeometry, type RoutesScreenPoint } from "../src/map/render/routes";
import { resolveRoutes, type FangyuRoute, type Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

const root = process.cwd();
const fixture = (name: string): any =>
  JSON.parse(readFileSync(path.join(root, "test/fixtures/schema-v1", name), "utf8"));
const withBranches = fixture("show-v1.json");
const withoutBranches = JSON.parse(JSON.stringify(withBranches));
delete withoutBranches.routeBranches;

// ── ① 形状与解析 ─────────────────────────────────────────────────────────
{
  const show = parseShowV1(withBranches);
  const b = show.routeBranches?.[0];
  ok(!!b, "含分叉字段的演出可解析");
  ok(b?.id === "branch-1", "分支 id 保留", b?.id);
  ok(b?.routeKey === "r:路线/丝路", "routeKey = 主线路线引用", b?.routeKey);
  ok(b?.fromStopIndex === 1, "fromStopIndex = 从第几站分出去（0 基）", String(b?.fromStopIndex));
  ok(b?.branchKey === "b:支线/陇右", "branchKey = 支线路线引用", b?.branchKey);

  const unified = toUnifiedShow(show, 0);
  ok(unified.routeBranches.length === 1, "归一时原样带进 UnifiedShow", String(unified.routeBranches.length));
}

// ── ② 未被消费：与不含该字段时，模型 / 渲染几何 / 采样逐值相同 ─────────────
{
  const a = toUnifiedShow(parseShowV1(withBranches), 0);
  const b = toUnifiedShow(parseShowV1(withoutBranches), 0);
  const shape = (s: typeof a) => ({
    schemaVersion: s.schemaVersion,
    sourceFormat: s.sourceFormat,
    id: s.id,
    storyPath: s.storyPath,
    name: s.name,
    order: s.order,
    timebase: s.timebase,
    range: s.range,
    lanes: s.lanes,
    chapters: s.chapters,
    faces: s.faces,
    ai: s.ai,
    extensions: s.extensions,
  });
  ok(JSON.stringify(shape(a)) === JSON.stringify(shape(b)), "除 routeBranches 外，统一模型逐值相同");
  ok(a.routeBranches.length === 1 && b.routeBranches.length === 0, "差异只在 routeBranches 数组本身");

  // 演出采样：按轨里片段的区间生成 presence 轨道，采样结果必须一致。
  const map = new TimeMap(-200, 100);
  const samples = (s: typeof a) => {
    const out: string[] = [];
    for (const lane of s.lanes) {
      for (const clip of lane.clips) {
        const tr = presenceTrackSpans(clip.id, map, [
          { start: clip.range?.start ?? s.range?.start ?? null, end: clip.range?.end ?? s.range?.end ?? null },
        ]);
        out.push(clip.id + ":" + JSON.stringify([0, 0.25, 0.5, 0.75, 1].map((t) => sampleTrack(tr, t).opacity)));
      }
    }
    return out.join("|");
  };
  ok(samples(a) === samples(b), "含分叉字段与不含时，演出采样结果一致");
}

// ── ③ 旧数据不受影响 ─────────────────────────────────────────────────────
{
  const show = parseShowV1(withoutBranches);
  ok(show.routeBranches === undefined, "不含分叉字段 → 解析结果不凭空造字段");
  ok(toUnifiedShow(show, 0).routeBranches.length === 0, "不含分叉字段 → 归一为 []（旧数据行为不变）");
}

// ── ④ 非法 / 未知字段口径 ───────────────────────────────────────────────
{
  ok(throws(() => parseShowV1({ ...withBranches, routeBranches: {} })), "routeBranches 非数组 → 报错");
  ok(throws(() => parseShowV1({ ...withBranches, routeBranches: [null] })), "分支不是对象 → 报错");
  ok(
    throws(() => parseShowV1({ ...withBranches, routeBranches: [{ routeKey: "r:x", fromStopIndex: 0, branchKey: "b:y" }] })),
    "缺 id → 报错"
  );
  ok(
    throws(() =>
      parseShowV1({
        ...withBranches,
        routeBranches: [{ id: "x", routeKey: "r:x", fromStopIndex: 0 }],
      })
    ),
    "缺 branchKey → 报错"
  );
  for (const bad of [-1, 1.5, "1"]) {
    ok(
      throws(() =>
        parseShowV1({
          ...withBranches,
          routeBranches: [{ id: "x", routeKey: "r:x", fromStopIndex: bad, branchKey: "b:y" }],
        })
      ),
      `fromStopIndex = ${JSON.stringify(bad)} → 报错`
    );
  }

  const parsed = parseShowV1({
    ...withBranches,
    routeBranches: [
      {
        id: "x",
        routeKey: "r:x",
        fromStopIndex: 2,
        branchKey: "b:y",
        label: "支线",
        unknownField: 1,
        extensions: { foo: "bar" },
      },
    ],
  });
  const b = parsed.routeBranches?.[0] as any;
  ok(b?.label === "支线", "可选 label 保留");
  ok(b?.unknownField === undefined, "分支对象上的未知字段忽略，不复制进结果");
  ok(b?.extensions?.foo === "bar", "未知实验字段放 extensions 时原样保留");

  // 顶层未知字段仍然忽略（旧规则不变）。
  const extraTop = parseShowV1({ ...withBranches, routeBranchz: [{ id: "x" }] });
  ok((extraTop as any).routeBranchz === undefined, "顶层未知字段忽略");
}

// ── ⑤ 路线数据：只声明形状，索引不解析、渲染几何不受影响 ───────────────────
{
  const mk = (over: Partial<Place>): Place =>
    ({
      id: over.id ?? "p",
      path: over.path ?? over.id + ".md",
      title: over.title ?? "",
      label: over.label ?? "",
      lat: 0,
      lng: 0,
      gLat: over.gLat ?? 0,
      gLng: over.gLng ?? 0,
      layer: "",
      hierarchy: "",
      crs: "wgs84",
      start: over.start ?? null,
      end: over.end ?? null,
      tags: [],
      mtime: 0,
      ctime: 0,
      weight: 1,
      source: { key: "坐标", field: "coord", index: -1 },
    }) as Place;

  const places = [
    mk({ id: "a", path: "甲.md", label: "甲", title: "甲", gLat: 30, gLng: 100 }),
    mk({ id: "b", path: "乙.md", label: "乙", title: "乙", gLat: 35, gLng: 110 }),
    mk({ id: "c", path: "丙.md", label: "丙", title: "丙", gLat: 40, gLng: 120 }),
  ];
  const route = resolveRoutes(
    [{ path: "r1.md", title: "r1", name: "主线", stops: ["[[甲]]", "[[乙]]", "[[丙]]"] }],
    places
  )[0];
  ok(route.routeBranches === undefined, "索引不解析路线分叉：字段为空（frontmatter 无写法）");

  // 类型层面确认字段存在（缺字段会在 tsc 阶段报错）。
  const branch = {
    id: "br1",
    routeKey: "r:主线" as const,
    fromStopIndex: 1,
    branchKey: "b:支线" as const,
  };
  const withField: FangyuRoute = { ...route, routeBranches: [branch] };
  ok(withField.routeBranches?.length === 1, "FangyuRoute 可承载 routeBranches（只留位）");

  const project = (p: { gLng: number; gLat: number }): RoutesScreenPoint => ({ x: p.gLng, y: p.gLat });
  const anchors = route.stops.map((s) => project({ gLng: s.gLng, gLat: s.gLat }));
  const geom = (r: FangyuRoute) => JSON.stringify(buildRouteGeometry(r.stops, r.curve, anchors, project));
  ok(geom(route) === geom(withField), "含分叉字段与不含时，路线几何逐值相同");
  ok(
    JSON.stringify(route.stops.map((s) => [s.name, s.year])) ===
      JSON.stringify(withField.stops.map((s) => [s.name, s.year])),
    "站点顺序 / 时刻不变（不新增第二套站点模型）"
  );
}

console.log(`run67: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
