// 第 75 组：图数据字段级校验（2026-11-14 立项 Ⅰ）。
//
//  ① 结构性错误记 error：格式/points/id/note/坐标范围/span 段序；
//  ② 读侧本来就会忽略的可疑值记 warning：未知 crs、未知 shape、weight 非数、members 悬空；
//  ③ inspectEarthText 把「坏 YAML」「有 error」「只有 warning」三种情况分开。
import { validateEarthDoc, summarizeEarthIssues } from "../src/store/earthValidate";
import { inspectEarthText } from "../src/store/earthStore";
import { stringifyEarthDoc } from "../src/store/earthWriter";
import type { EarthDoc } from "../src/store/earthGuard";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function base(): Record<string, unknown> {
  return {
    format: "fangyu-map/1",
    schema: 1,
    map: "earth",
    points: [
      { id: "p1", note: "a.md", at: [113.46, 34.27], span: [190, 196], group: "都邑", where: "中国/陕西", weight: 2, look: { shape: "diamond" } },
      { id: "p2", note: "b.md", at: [115.49, 35.91], span: null },
    ],
    groups: [{ id: "g1", name: "都邑", members: ["p1", "p2"] }],
    shows: [],
  };
}
const clone = () => JSON.parse(JSON.stringify(base())) as Record<string, unknown>;
const errs = (d: unknown) => validateEarthDoc(d).errors;
const warns = (d: unknown) => validateEarthDoc(d).warnings;

{
  const r = validateEarthDoc(base());
  ok(r.ok && r.errors.length === 0 && r.warnings.length === 0, "合法文档零问题", JSON.stringify(r.issues));
}

{
  const d = clone();
  d.format = "fangyu-map/2";
  ok(errs(d).some((e) => e.path === "format"), "format 不对 → error");

  const d2 = clone();
  d2.schema = 2;
  ok(errs(d2).some((e) => e.path === "schema"), "schema 不对 → error");

  const d3 = clone();
  d3.points = [];
  ok(errs(d3).some((e) => e.path === "points"), "points 为空 → error");

  const d4 = clone();
  d4.points = {};
  ok(errs(d4).some((e) => e.path === "points"), "points 不是数组 → error");

  ok(errs(null).length === 1, "顶层不是对象 → error");
}

{
  const d = clone();
  delete (d.points as Array<Record<string, unknown>>)[0].id;
  ok(errs(d).some((e) => e.path === "points[0].id" && e.index === 1), "id 缺失 → error 且序号 1 基");

  const d2 = clone();
  (d2.points as Array<Record<string, unknown>>)[1].id = "p1";
  ok(errs(d2).some((e) => e.message.includes("id 重复")), "id 重复 → error");

  const d3 = clone();
  (d3.points as Array<Record<string, unknown>>)[0].note = "";
  ok(errs(d3).some((e) => e.path === "points[0].note"), "note 为空 → error");

  const d4 = clone();
  (d4.points as Array<Record<string, unknown>>)[1].note = "a.md";
  ok(warns(d4).some((e) => e.message.includes("note 重复")), "note 重复 → warning（不否掉整份图）");
}

{
  const bad = (at: unknown) => {
    const d = clone();
    (d.points as Array<Record<string, unknown>>)[0].at = at;
    return errs(d);
  };
  ok(bad([113.46]).length > 0, "at 只有 1 个元素 → error");
  ok(bad(["113", 34]).length > 0, "at 不是数字 → error");
  ok(bad([200, 34]).length > 0, "经度越界 → error");
  ok(bad([113, 95]).length > 0, "纬度越界 → error");
  ok(bad([113.46, 34.27]).length === 0, "合法 at 不报错");
}

{
  const span = (v: unknown) => {
    const d = clone();
    (d.points as Array<Record<string, unknown>>)[0].span = v;
    return errs(d);
  };
  ok(span([196, 190]).length > 0, "单段倒置 → error");
  ok(span([[190, 196], [220]]).length > 0, "多段里某段长度不对 → error");
  ok(span([[220, 534], [45, 190]]).length === 0, "多段乱序不报错（段表不要求升序）");
  ok(span([null, 190]).length === 0, "开区间（起点 null）不报错");
  ok(span(null).length === 0, "span 为 null 合法");
}

{
  const d = clone();
  (d.points as Array<Record<string, unknown>>)[0].crs = "bd09";
  ok(warns(d).some((e) => e.path === "points[0].crs"), "未知 crs → warning");

  const d2 = clone();
  (d2.points as Array<Record<string, unknown>>)[0].look = { shape: "六边形" };
  ok(warns(d2).some((e) => e.message.includes("未知形状")), "未知 shape → warning");

  const d3 = clone();
  (d3.points as Array<Record<string, unknown>>)[0].weight = "重";
  ok(warns(d3).some((e) => e.path === "points[0].weight"), "weight 非数 → warning");

  const d4 = clone();
  (d4.groups as Array<Record<string, unknown>>)[0].members = ["p1", "p2", "p_ghost"];
  const w = warns(d4);
  ok(w.some((e) => e.message.includes("不存在的点")), "members 悬空 → warning");
  ok(errs(d4).length === 0, "只有悬空成员不否掉整份图");
}

{
  const d = clone();
  const r = validateEarthDoc(d);
  ok(r.issues.length === r.errors.length + r.warnings.length, "issues = errors + warnings");
  ok(r.issues.every((i, k) => (k < r.errors.length ? i.level === "error" : i.level === "warning")), "errors 在前");

  const bad = clone();
  (bad.points as Array<Record<string, unknown>>)[0].at = ["x", 1];
  const text = summarizeEarthIssues(validateEarthDoc(bad).issues);
  ok(text.includes("第 1 个点") && text.includes("at"), "摘要带序号与字段", text);
}

{
  const bad = inspectEarthText("points: [\n");
  ok(bad.doc === null && bad.issues[0].level === "error", "坏 YAML → doc null + error");

  const good = inspectEarthText("# 头注释\n" + stringifyEarthDoc(base() as unknown as EarthDoc));
  ok(good.doc !== null && good.issues.length === 0, "合法 YAML → doc 正常、零问题");

  const d = clone();
  (d.points as Array<Record<string, unknown>>)[0].crs = "bd09";
  const warnOnly = inspectEarthText(stringifyEarthDoc(d as unknown as EarthDoc));
  ok(warnOnly.doc !== null && warnOnly.issues.length === 1, "只有 warning 时仍返回 doc");

  const d2 = clone();
  (d2.points as Array<Record<string, unknown>>)[0].at = [999, 34];
  const withError = inspectEarthText(stringifyEarthDoc(d2 as unknown as EarthDoc));
  ok(withError.doc === null, "有 error 时 doc 为 null（读侧回退）");
}

console.log(`第 75 组：图数据字段级校验（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
