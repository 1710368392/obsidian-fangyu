// 第 133 组：图层展开区「一条栈」排版（2026-12-03 用户选 B）。
// 标点/路线/骨架共用 z 秩序；类型不分组，只有连续骨架前面挂 `线 · n`。
import { planStackRows } from "../src/ui/stackPlan";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

type It = { kind: 0 | 1 | 2; z: number; name: string };
const it = (kind: 0 | 1 | 2, z: number, name: string): It => ({ kind, z, name });

// ① 纯标点/路线：z 降序，一个标题都没有
{
  const rows = planStackRows([it(1, 3, "a"), it(1, 1, "b"), it(0, 2, "c")]);
  ok(rows.map((r) => r.item.name).join("") === "acb", "按 z 降序", rows.map((r) => r.item.name).join(""));
  ok(rows.every((r) => r.header === null), "没有骨架就没有标题");
}

// ② 连续骨架：只在首行挂一个标题，n = 这一段长度
{
  const rows = planStackRows([it(1, 5, "p"), it(2, 4, "s1"), it(2, 3, "s2"), it(1, 2, "q")]);
  ok(rows[0].header === null && rows[3].header === null, "标点行不挂标题");
  ok(rows[1].header === "线 · 2", "段首标题写段长", String(rows[1].header));
  ok(rows[2].header === null, "段内不重复挂标题");
}

// ③ 骨架被拖到标点中间：它就待在中间（不再被抽到组尾）
{
  const rows = planStackRows([it(2, 5, "s"), it(1, 4, "p"), it(1, 3, "q")]);
  ok(rows.map((r) => r.item.name).join("") === "spq", "骨架留在落点位置");
  ok(rows[0].header === "线 · 1", "单行骨架也标注");
}

// ④ 两段骨架（中间被标点隔开）：各挂各的标题
{
  const rows = planStackRows([it(2, 5, "s1"), it(1, 4, "p"), it(2, 3, "s2"), it(2, 2, "s3")]);
  const heads = rows.map((r) => r.header).filter(Boolean);
  ok(heads.length === 2 && heads[0] === "线 · 1" && heads[1] === "线 · 2", "两段各挂各的", JSON.stringify(heads));
}

// ⑤ 全部是骨架：只有一个标题，n = 总数
{
  const rows = planStackRows([it(2, 3, "s1"), it(2, 2, "s2"), it(2, 1, "s3")]);
  ok(rows.filter((r) => r.header).length === 1, "只有段首一个标题");
  ok(rows[0].header === "线 · 3", "段长 = 3", String(rows[0].header));
}

// ⑥ 空列表安全
{
  ok(planStackRows([]).length === 0, "空列表返回空");
}

// ⑦ 不就地改动入参（渲染前可能还要用原数组）
{
  const src = [it(1, 1, "a"), it(1, 9, "b")];
  planStackRows(src);
  ok(src[0].name === "a" && src[1].name === "b", "入参顺序未变");
}

console.log(`\nrun133: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
