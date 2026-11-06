// 第 65 组：多段生命（`存在: 45..190；220..534`）。
//
//  口径：
//   ① 单段笔记逐字节不变（解析 / presence 轨道都对旧函数做等价断言）；
//   ② 多段：每段两端写全，只有末段可 `起..`；裸年 / 中间段缺端必须报错定位；
//   ③ 片段覆盖 = 片段 ∩ 生命期并集；交集为空 → 不出现、打包不折算；
//   ④ 路线推导仍用包络首段起点 / 站点时刻 min-max，末段终点不参与；
//   ⑤ 空档期 opacity 为 0（不留灰影），聚合 / 图版按「当年在场」计数。
import {
  aliveInSpans,
  formatSpansDisplay,
  formatSpansField,
  inSpans,
  isMultiLife,
  parseExistSpans,
  parseYearRange,
  segmentStartAt,
  spanEnvelope,
  spansOf,
} from "../src/core/geo/year";
import { effectiveSpans } from "../src/show/effectiveRange";
import { presenceTrack, presenceTrackSpans, sampleTrack } from "../src/core/anim/track";
import { TimeMap } from "../src/core/anim/timeMap";
import { resolveRoutes, type Place } from "../src/index/placeIndex";
import { BUBBLE } from "../src/map/markerSpec";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}
const near = (a: number, b: number, tol: number, msg: string) =>
  ok(Math.abs(a - b) <= tol, msg, `实际 ${a} / 期望 ${b}（容差 ${tol}）`);
const spansJson = (v: Array<{ start: number | null; end: number | null }>) =>
  JSON.stringify(v.map((s) => [s.start, s.end]));

// ── ① 单段兼容：与 parseYearRange 完全同值（逐字节口径） ─────────────────
const singleInputs = [
  "208",
  "208..220",
  "208..",
  "约208",
  "约208..约220",
  "208-06..220-03",
  "-120..-80",
  "",
  "abc",
  "208..220；", // 尾部多一个分号：旧输入今天就读不出区间，不能被新语法悄悄改写
];
for (const raw of singleInputs) {
  const old = parseYearRange(raw, true);
  const ex = parseExistSpans(raw, true);
  ok(JSON.stringify(ex.envelope) === JSON.stringify(old), `单段「${raw || "（空）"}」包络与旧解析同值`, `${JSON.stringify(ex.envelope)} vs ${JSON.stringify(old)}`);
  ok(!ex.multi, `单段「${raw || "（空）"}」不标记 multi`);
  ok(ex.issues.length === 0, `单段「${raw || "（空）"}」不产生段错误`);
  ok(spansJson(ex.spans) === spansJson(old.start == null ? [] : [old]), `单段「${raw || "（空）"}」段表 = [旧区间]`);
}

// 单段 presence 轨道：多段入口必须与旧入口输出一致
{
  const map = new TimeMap(0, 600);
  const cases: Array<[number | null, number | null]> = [
    [null, null],
    [45, 190],
    [45, null],
    [208, 208],
  ];
  for (const [a, b] of cases) {
    const old = presenceTrack("p", map, a, b);
    const neu = presenceTrackSpans("p", map, [{ start: a, end: b }]);
    ok(JSON.stringify(neu) === JSON.stringify(old), `单段 presence 轨道 ${a}..${b} 与旧版一致`);
  }
}

// ── ② 两段 / 三段 / 末段开放 ─────────────────────────────────────────────
{
  const two = parseExistSpans("45..190；220..534");
  ok(two.multi && two.spans.length === 2, "两段解析出 2 段");
  ok(spansJson(two.spans) === spansJson([{ start: 45, end: 190 }, { start: 220, end: 534 }]), "两段段表正确", spansJson(two.spans));
  ok(two.envelope.start === 45 && two.envelope.end === 534, "包络 = 首段起点 .. 末段终点");
  ok(two.issues.length === 0, "合法两段无报错");
  ok(isMultiLife({ spans: two.spans }), "两段标记为多段生命");

  const half = parseExistSpans("45..190;220..534");
  ok(spansJson(half.spans) === spansJson(two.spans), "半角分号同样可用");

  const three = parseExistSpans("100..150；200..250；300..400");
  ok(three.spans.length === 3, "三段解析出 3 段");
  ok(three.envelope.start === 100 && three.envelope.end === 400, "三段包络取首段起点与末段终点");

  const open = parseExistSpans("45..190；220..");
  ok(open.spans.length === 2 && open.spans[1].end == null, "末段 `220..` 解析为开放段");
  ok(open.issues.length === 0 && open.envelope.start === 45 && open.envelope.end == null, "末段开放：包络终点为空");
}

// ── ③ 空档边界与并集合并 ─────────────────────────────────────────────────
{
  // 段尾年 = 次段首年：相接按并集，不算空档
  const touch = parseExistSpans("45..190；190..534");
  ok(touch.spans.length === 1 && touch.spans[0].start === 45 && touch.spans[0].end === 534, "段尾 = 次段首 → 合并成一段", spansJson(touch.spans));
  ok(inSpans(touch.spans, 190) && inSpans(touch.spans, 189.5), "相接后边界年仍在场");
  // 真的空档（190 与 220 之间）
  const gap = parseExistSpans("45..190；220..534");
  ok(!inSpans(gap.spans, 191) && !inSpans(gap.spans, 219), "空档年份不在场");
  ok(inSpans(gap.spans, 190) && inSpans(gap.spans, 220), "段尾 / 次段首都在场");
  ok(segmentStartAt({ start: 45, end: 534, spans: gap.spans }, 190) === 45, "空档前一年所在段起点 = 45");
  ok(segmentStartAt({ start: 45, end: 534, spans: gap.spans }, 300) === 220, "第二段内所在段起点 = 220");
  ok(segmentStartAt({ start: 45, end: 534, spans: gap.spans }, 210) === null, "空档年不在任何段");

  // 无序输入也要规范化：先排序再合并
  const unsorted = parseExistSpans("220..534；45..190");
  ok(spansJson(unsorted.spans) === spansJson([{ start: 45, end: 190 }, { start: 220, end: 534 }]), "段按起点排序");
}

// ── ④ 非法段：定位（段号 + 原文 + 原因），其余段照常生效 ─────────────────
{
  const bare = parseExistSpans("190；220..");
  ok(bare.issues.length === 1 && bare.issues[0].index === 1, "首段裸年 → 第 1 段报错", JSON.stringify(bare.issues));
  ok(bare.issues[0].segment === "190", "报错带原文段「190」");
  ok(/每段都要写全/.test(bare.issues[0].reason), "裸年原因指向「每段写全」", bare.issues[0].reason);
  ok(spansJson(bare.spans) === spansJson([{ start: 220, end: null }]), "非法首段被丢弃，末段仍生效");

  const middleBare = parseExistSpans("45..190；220；300..400");
  ok(middleBare.issues.length === 1 && middleBare.issues[0].index === 2, "中间裸年 → 第 2 段报错");
  ok(spansJson(middleBare.spans) === spansJson([{ start: 45, end: 190 }, { start: 300, end: 400 }]), "中间非法段丢弃，两侧段保留");

  const middleOpen = parseExistSpans("45..190；220..；300..400");
  ok(middleOpen.issues.length === 1 && middleOpen.issues[0].index === 2, "中间段缺端 → 第 2 段报错");
  ok(/只有最后一段/.test(middleOpen.issues[0].reason), "中间开放段提示「只有最后一段可以写 起..」", middleOpen.issues[0].reason);

  const reversed = parseExistSpans("45..190；300..220");
  ok(reversed.issues.length === 1 && reversed.issues[0].index === 2, "起止颠倒 → 第 2 段报错");
  ok(/颠倒/.test(reversed.issues[0].reason), "颠倒段原因可读", reversed.issues[0].reason);

  const unreadable = parseExistSpans("45..190；abc..220");
  ok(unreadable.issues.length === 1 && unreadable.issues[0].index === 2, "读不出年份 → 第 2 段报错");
  ok(/读不出/.test(unreadable.issues[0].reason), "不可读段原因可读", unreadable.issues[0].reason);

  // 三处一起错：段号必须各就各位
  const many = parseExistSpans("45..190；220；300..；400..500");
  ok(many.issues.map((i) => i.index).join(",") === "2,3", "多处非法段各自定位", many.issues.map((i) => i.index).join(","));
  ok(spansJson(many.spans) === spansJson([{ start: 45, end: 190 }, { start: 400, end: 500 }]), "合法段仍保留");
}

// ── ⑤ 片段覆盖 ∩ 多段生命 ────────────────────────────────────────────────
{
  const spans = parseExistSpans("45..190；220..534").spans;
  const eff = (a: number | null, b: number | null) => effectiveSpans(spans, { start: a, end: b });
  ok(spansJson(eff(150, 300)) === spansJson([{ start: 150, end: 190 }, { start: 220, end: 300 }]), "片段跨空档 → 两段各自裁边", spansJson(eff(150, 300)));
  ok(eff(200, 215).length === 0, "片段整段落在空档 → 空交集");
  ok(spansJson(eff(100, 250)) === spansJson([{ start: 100, end: 190 }, { start: 220, end: 250 }]), "片段只盖住两段的一部分");
  ok(spansJson(eff(40, 250)) === spansJson([{ start: 45, end: 190 }, { start: 220, end: 250 }]), "片段从生命期之前起 → 首段从 45 起算");
  ok(spansJson(eff(45, 534)) === spansJson([{ start: 45, end: 190 }, { start: 220, end: 534 }]), "片段正好等于包络 → 段表不变");
  ok(effectiveSpans(spans, null).length === 2, "无片段覆盖 → 原段表");

  // 单段仍走旧「片段整段替换」语义
  const one = parseExistSpans("45..190").spans;
  const oneEff = effectiveSpans(one, { start: 100, end: 120 });
  ok(spansJson(oneEff) === spansJson([{ start: 100, end: 120 }]), "单段覆盖 = 整段替换（旧语义）", spansJson(oneEff));

  // 打包字段：始终写 `起..止`；交集为空时上层返回 null（保留原笔记）
  ok(formatSpansField(eff(150, 300)) === "150..190；220..300", "打包字段按规范写法输出", formatSpansField(eff(150, 300)));
  ok(formatSpansField(parseExistSpans("45..190；220..").spans) === "45..190；220..", "开放段写 `起..`");
  ok(eff(200, 215).length === 0, "打包交集为空 → 不折算（调用方保留原笔记）");
}

// ── ⑥ 演出采样：空档期真正为 0，聚合 / 图版不误算 ───────────────────────
{
  const map = new TimeMap(0, 600);
  const spans = parseExistSpans("45..190；220..534").spans;
  const tr = presenceTrackSpans("p", map, spans);
  const at = (y: number) => sampleTrack(tr, y).opacity;
  near(at(45), 1, 1e-6, "首段起点透明度 = 1（淡入已提前跑完）");
  near(at(100), 1, 1e-6, "首段中段透明度 = 1");
  // 空档：上一段消失已结束、下一段淡入尚未开始 → 必须精确为 0（不留灰影）
  ok(at(210) <= 1e-6, "空档年透明度为 0（无灰影）", `实际 ${at(210)}`);
  ok(at(215) <= 1e-6, "空档后段仍为 0", `实际 ${at(215)}`);
  near(at(230), 1, 1e-6, "第二段中段透明度 = 1");
  ok(at(191) > 0 && at(191) < 1, "段尾前 1 年处于淡出中（不是瞬移）", `实际 ${at(191)}`);
  ok(at(560) <= 1e-3, "末段结束后透明度归零");

  // 聚合气泡：按 aliveMin 阈值计存活成员；空档年不应把这点算进去
  const aliveCount = (y: number) => (at(y) > BUBBLE.aliveMin ? 1 : 0) + 0;
  ok(aliveCount(100) === 1, "聚合：首段内计入");
  ok(aliveCount(210) === 0, "聚合：空档年不计入");
  ok(aliveCount(300) === 1, "聚合：第二段内计入");

  // 图版导出：按「当年是否存世」过滤（静态口径），空档年必须不出现
  const p = { start: 45, end: 534, spans };
  ok(aliveInSpans(p, 100) && aliveInSpans(p, 300), "图版：两段内的年份都出现");
  ok(!aliveInSpans(p, 210) && !aliveInSpans(p, 200), "图版：空档年份不出现");
  ok(aliveInSpans(p, 190) && aliveInSpans(p, 220), "图版：段端年份出现");

  // 关键帧不该把最后一帧保持到空档：空档期由渲染层强制 0，这里断言轨道本身仍为 0
  ok(at(200) === 0 || at(200) < 1e-6, "空档期无残留不透明度", `实际 ${at(200)}`);
}

// ── ⑦ 路线推导：站点时刻取 min/max；无日期用笔记存在起点（首段起点） ─────
{
  const mk = (over: Partial<Place>): Place =>
    ({
      id: over.id ?? "p",
      path: over.path ?? over.id + ".md",
      title: over.title ?? "",
      label: over.label ?? "",
      lat: 0,
      lng: 0,
      gLat: 0,
      gLng: 0,
      layer: "",
      hierarchy: "",
      crs: "wgs84",
      start: over.start ?? null,
      end: over.end ?? null,
      spans: over.spans,
      tags: [],
      mtime: 0,
      ctime: 0,
      weight: 1,
      source: { key: "坐标", field: "coord", index: -1 },
    }) as Place;

  const a = parseExistSpans("45..190；220..534");
  const b = parseExistSpans("100..150；600..700");
  const places = [
    mk({ id: "a", path: "甲.md", label: "甲", title: "甲", start: a.envelope.start, end: a.envelope.end, spans: a.spans }),
    mk({ id: "b", path: "乙.md", label: "乙", title: "乙", start: b.envelope.start, end: b.envelope.end, spans: b.spans }),
  ];
  // 两站都没写日期：各自继承「笔记存在起点」（首段起点）
  const r1 = resolveRoutes([{ path: "r1.md", title: "r1", name: "无日期", stops: ["[[甲]]", "[[乙]]"] }], places)[0];
  ok(r1.stops[0].year === 45 && r1.stops[1].year === 100, "站点无日期 → 继承首段起点", `${r1.stops[0].year}/${r1.stops[1].year}`);
  ok(r1.start === 45 && r1.end === 100, "路线起止 = 站点时刻 min/max（末段终点不参与）", `${r1.start}..${r1.end}`);

  // 站上写了日期：日期优先，路线仍取 min/max
  const r2 = resolveRoutes([{ path: "r2.md", title: "r2", name: "有日期", stops: ["[[甲]] | 300", "[[乙]]"] }], places)[0];
  ok(r2.stops[0].year === 300 && r2.stops[1].year === 100, "显式站日期优先于首段起点");
  ok(r2.start === 100 && r2.end === 300, "路线起止取站点时刻 min/max", `${r2.start}..${r2.end}`);

  // 路线自己写了 `存在:`：覆盖推导
  const r3 = resolveRoutes([{ path: "r3.md", title: "r3", name: "显式", stops: ["[[甲]]", "[[乙]]"], start: 200, end: 210 }], places)[0];
  ok(r3.start === 200 && r3.end === 210, "路线显式存在区间优先");
}

// ── ⑧ 展示 / 模型一致性 ───────────────────────────────────────────────────────────
{
  const spans = parseExistSpans("45..190；220..534").spans;
  ok(formatSpansDisplay(spans) === "45–190；220–534", "显示用中文分号与短横", formatSpansDisplay(spans));
  ok(spansJson(spansOf({ start: 45, end: 534, spans })) === spansJson(spans), "spansOf 取段表");
  ok(spansJson(spansOf({ start: 45, end: 100 })) === spansJson([{ start: 45, end: 100 }]), "spansOf 单段兜底");
  const env = spanEnvelope(spans);
  ok(env.start === 45 && env.end === 534, "spanEnvelope = 首段起点 / 末段终点");
}

// ── ⑨ 只写「止」（`..1945`）：起点不详，止照常生效，不再静默变成永远存在 ────
{
  const one = parseYearRange("..1945", true);
  ok(one.start == null && one.end === 1945, "`..1945` = 起点不详、止 1945", `${one.start}..${one.end}`);
  ok(parseYearRange("至1945").end === 1945, "`至1945` 同义");

  const ex = parseExistSpans("..1945", true);
  ok(ex.spans.length === 1, "单段也认止-only（以前被当成读不出）");
  ok(inSpans(ex.spans, 1945) && inSpans(ex.spans, 100), "止之前都在场");
  ok(!inSpans(ex.spans, 1946), "止之后不在场（不再永远存在）");
  ok(!aliveInSpans({ start: null, end: 1945 }, 1946), "单段 presence 同样截断");
  ok(aliveInSpans({ start: null, end: null }, 1946), "起止双空仍是「一直存在」");
  ok(formatSpansField(ex.spans) === "..1945", "写回仍是 `..1945`", formatSpansField(ex.spans));
  ok(formatSpansDisplay(ex.spans) === "截至 1945", "显示为「截至 1945」", formatSpansDisplay(ex.spans));

  const middle = parseExistSpans("100..200；..300");
  ok(middle.issues.length === 1 && middle.issues[0].index === 2, "中间段写止-only → 第 2 段报错");
  ok(/只有第一段/.test(middle.issues[0].reason), "提示只有第一段可写 `..止`", middle.issues[0].reason);
}

console.log(`run65: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
