// 第 63 组：路线绘制的视口裁剪。
//
//  事故形态：城区放大时 50 条路线整条提交给 canvas，大量几何与箭头/流动点在视口外，
//  单帧 58–68ms。这里断言裁剪的判定、弧长起点、以及「裁剪后箭头/采样位置与整条路线逐点一致」。
import {
  bboxIntersectsRect,
  clipPolyline,
  pointInRect,
  polylineBBox,
  rectOf,
  subsOf,
  walkSamples,
} from "../src/map/render/routeClip";
import { buildRouteGeometry, buildRouteScreenPoints } from "../src/map/render/routes";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}
function near(a: number, b: number, tol: number, msg: string) {
  ok(Math.abs(a - b) <= tol, msg, `实际 ${a} / 期望 ${b}（容差 ${tol}）`);
}
function eqPts(a: Array<{ x: number; y: number }>, b: Array<{ x: number; y: number }>, msg: string, tol = 1e-9) {
  const good =
    a.length === b.length &&
    a.every((p, i) => Math.abs(p.x - b[i].x) <= tol && Math.abs(p.y - b[i].y) <= tol);
  ok(good, msg, good ? undefined : `长度 ${a.length}/${b.length} 或坐标不一致`);
}

const rect = { l: 0, t: 0, r: 100, b: 100 };

// ── 矩形与包围盒 ─────────────────────────────────────────────────────────
ok(pointInRect({ x: 50, y: 50 }, rect), "视口内部的点 → 命中");
ok(!pointInRect({ x: 150, y: 50 }, rect), "视口右侧的点 → 不命中");
ok(pointInRect({ x: 150, y: 50 }, rect, 96), "右移 50px 但在 96px 余量内 → 命中");
ok(!pointInRect({ x: 250, y: 50 }, rect, 96), "右移 150px 超出余量 → 不命中");
ok(pointInRect({ x: 0, y: 0 }, rect), "落在角上的点 → 命中");

const m512 = rectOf(100, 100, 512);
ok(bboxIntersectsRect({ minX: 10, minY: 10, maxX: 90, maxY: 90 }, m512), "包围盒完全在内 → 相交");
ok(!bboxIntersectsRect({ minX: 700, minY: 10, maxX: 900, maxY: 90 }, m512), "包围盒在右侧 600px → 不相交");
ok(bboxIntersectsRect({ minX: -560, minY: 10, maxX: -500, maxY: 90 }, m512), "包围盒只在余量内 → 相交");
ok(!bboxIntersectsRect({ minX: 10, minY: 10, maxX: 90, maxY: 90 }, { l: 120, t: 0, r: 200, b: 100 }), "包围盒与矩形分离 → 不相交");
ok(polylineBBox([]) === null, "空折线 → 没有包围盒");
ok(
  JSON.stringify(polylineBBox([{ x: 1, y: 5 }, { x: -2, y: 3 }])) ===
    JSON.stringify({ minX: -2, minY: 3, maxX: 1, maxY: 5 }),
  "包围盒取所有点的极值"
);

// ── 折线裁剪 ─────────────────────────────────────────────────────────────
const inside = clipPolyline([{ x: 10, y: 50 }, { x: 90, y: 50 }], rect);
ok(inside.length === 1 && inside[0].pts.length === 2, "完全在内的线段 → 1 条子折线、2 个点");
near(inside[0].start, 0, 1e-9, "完全在内 → 弧长起点 0");
near(inside[0].i0, 0, 1e-9, "完全在内 → 顶点序号 0");

ok(clipPolyline([{ x: 120, y: 50 }, { x: 180, y: 50 }], rect).length === 0, "完全在外的线段 → 0 条");
ok(clipPolyline([{ x: 10, y: 120 }, { x: 90, y: 140 }], rect).length === 0, "完全在下方视口外 → 0 条");

const crossing = clipPolyline([{ x: -50, y: 50 }, { x: 150, y: 50 }], rect);
ok(crossing.length === 1 && crossing[0].pts.length === 2, "横穿视口的线段 → 1 条子折线");
near(crossing[0].pts[0].x, 0, 1e-9, "左端被裁到视口边界 x=0");
near(crossing[0].pts[1].x, 100, 1e-9, "右端被裁到视口边界 x=100");
near(crossing[0].start, 50, 1e-6, "弧长起点 = 被裁掉的 50px");
near(crossing[0].i0, 0.25, 1e-6, "顶点序号按裁剪比例插值");

// 进 → 出 → 再进：应产生 2 条子折线，第二条的弧长起点接着原折线
const zigzag = clipPolyline(
  [{ x: -100, y: 50 }, { x: 40, y: 50 }, { x: -100, y: 50 }, { x: 40, y: 50 }],
  rect
);
ok(zigzag.length === 2, "进-出-再进 → 2 条子折线");
near(zigzag[1].start, 380, 1e-6, "第二条子折线的弧长起点接着原折线（140 + 140 + 100）");
ok(zigzag.every((s) => s.pts.length >= 2), "每条子折线都至少 2 个点");

// 两个相邻段都在视口内、顶点也命中 → 合并，不在接缝处切断
const bent = clipPolyline([{ x: 10, y: 10 }, { x: 50, y: 80 }, { x: 90, y: 10 }], rect);
ok(bent.length === 1 && bent[0].pts.length === 3, "相邻段都在视口内 → 合并成 1 条、保留公共顶点");

// 单点
ok(clipPolyline([{ x: 50, y: 50 }], rect).length === 1, "单个视口内的点 → 1 条");
ok(clipPolyline([{ x: 500, y: 500 }], rect).length === 0, "单个视口外的点 → 0 条");

// ── 箭头/流动采样：裁剪后必须逐点一致 ─────────────────────────────────────
const long: Array<{ x: number; y: number }> = [];
for (let x = 0; x <= 2400; x += 20) long.push({ x, y: 60 + Math.sin(x / 300) * 40 });
const gap = 54;
const fullSamples = walkSamples(subsOf(long), gap);
const narrow = { l: 800, t: 0, r: 1100, b: 200 };
const clippedSamples = walkSamples(clipPolyline(long, narrow), gap);

ok(clippedSamples.length > 0, "裁剪后有采样点（否则测不到一致性）");
ok(clippedSamples.length < fullSamples.length, "裁剪后采样点明显少于整条路线");

let allMatch = true;
for (const s of clippedSamples) {
  const f = fullSamples[s.index];
  if (!f || Math.abs(f.x - s.x) > 1e-6 || Math.abs(f.y - s.y) > 1e-6 || Math.abs(f.angle - s.angle) > 1e-9) {
    allMatch = false;
    break;
  }
}
ok(allMatch, "裁剪后每个箭头/流动点的位置、朝向、序号都与整条路线逐点一致");

const shouldHave = fullSamples.filter((s) => s.x > narrow.l + 1e-6 && s.x < narrow.r - 1e-6).length;
ok(clippedSamples.length === shouldHave, "视口内的采样点一个不多、一个不少", `实际 ${clippedSamples.length} / 应有 ${shouldHave}`);

// 多段裁剪（进-出-再进）的序号同样连续：两段各 100px，各能落 2 个采样点
const twoRuns = walkSamples(clipPolyline(twoRunPath(), rect), gap);
ok(twoRuns.length >= 4, "两段裁剪各有采样点（否则测不到跨段序号）");
ok(
  twoRuns.every((s) => {
    const f = walkSamples(subsOf(twoRunPath()), gap)[s.index];
    return f && Math.abs(f.x - s.x) <= 1e-6 && Math.abs(f.y - s.y) <= 1e-6;
  }),
  "多段裁剪的采样序号仍按整条折线连续"
);

// ── 几何只生成一次：逐段切片必须与逐段重投影完全一致 ──────────────────────
const stops = [
  { gLat: 30.0, gLng: 100.0 },
  { gLat: 30.2, gLng: 100.4 },
  { gLat: 30.6, gLng: 100.9 },
  { gLat: 30.9, gLng: 101.5 },
];
const project = (p: { gLat: number; gLng: number }) => ({ x: p.gLng * 8, y: -p.gLat * 8, visible: true });
const anchors = stops.map((s) => project(s));
const geom = buildRouteGeometry(stops, 0.22, anchors, project);
ok(geom.stopAt.length === stops.length, "每站都有对应的 pts 下标");
ok(geom.stopAt[0] === 0, "首站下标为 0");
ok(geom.stopAt[geom.stopAt.length - 1] === geom.pts.length - 1, "末站下标为折线最后一笔");
for (let i = 0; i + 1 < stops.length; i++) {
  const sliced = geom.pts.slice(geom.stopAt[i], geom.stopAt[i + 1] + 1);
  const direct = buildRouteScreenPoints([stops[i], stops[i + 1]], 0.22, [anchors[i], anchors[i + 1]], project);
  eqPts(sliced, direct, `第 ${i} 段切片与逐段重投影逐点一致`);
}

console.log(`run63: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);

function twoRunPath(): Array<{ x: number; y: number }> {
  // x: -100 → 50（进）→ 500（出）→ -100（再进再出），两段室内各 100px
  return [{ x: -100, y: 50 }, { x: 50, y: 50 }, { x: 500, y: 50 }, { x: -100, y: 50 }];
}
